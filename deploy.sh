#!/usr/bin/env bash
# Ledger - envia o site para a AWS a partir de Linux / Mac / AWS CloudShell.
# É também o script que o GitHub Actions corre em cada push para main, depois do terraform apply.
#
#   ./deploy.sh
#
# Opcional: REGION=eu-west-1 ./deploy.sh
#
# A infraestrutura (DynamoDB, Cognito, API, Lambdas, CloudFront...) é do Terraform (terraform/), e o deploy dela é o
# push para main (o GitHub Actions faz o plan e o apply). Este script só trata do site:
# 1) encontrar os recursos pelo nome  2) gerar o config.js e enviar o site para o S3  3) limpar a cache do CloudFront
# Os nomes são os do terraform/: a user pool "ledger-users", o app client "ledger-web", a API "ledger" e a distribuição
# com o comentário "Ledger frontend" (o bucket é o de onde ela lê).

# -e: pára no primeiro erro · -u: erro se usar uma variável que não existe · pipefail: erros em pipes contam
set -euo pipefail
# Trabalha sempre a partir da pasta deste script (a raiz do projeto)
cd "$(dirname "$0")"
REGION="${REGION:-eu-west-1}"

# found VARIÁVEL DESCRIÇÃO VALOR -> guarda o valor na variável, se for exatamente um (nem vazio, nem vários); senão, pára
# com erro. No GitHub Actions os logs são públicos: o valor fica escondido (***) em todos os passos seguintes.
found() {
  if [ -z "$3" ] || [ "$3" = "None" ] || [[ "$3" =~ [[:space:]] ]]; then
    echo "Não encontrei exatamente um(a) $2 (encontrados: $(wc -w <<<"${3/None/}"))." >&2   # sem os valores (logs)
    exit 1
  fi
  if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$3"; fi
  printf -v "$1" '%s' "$3"
}

echo -e "\n[1/3] A encontrar os recursos..."
found DIST_ID "distribuição do CloudFront" "$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Comment=='Ledger frontend'].Id" --output text)"
found SITE_DOMAIN "endereço do site" "$(aws cloudfront get-distribution --id "$DIST_ID" \
  --query Distribution.DomainName --output text)"
# O bucket é a origem da distribuição: <bucket>.s3.<região>.amazonaws.com
ORIGIN=$(aws cloudfront get-distribution --id "$DIST_ID" \
  --query "Distribution.DistributionConfig.Origins.Items[0].DomainName" --output text)
found BUCKET "bucket do site" "${ORIGIN%%.s3.*}"
found API_URL "API" "$(aws apigatewayv2 get-apis --region "$REGION" \
  --query "Items[?Name=='ledger'].ApiEndpoint" --output text)"
found POOL_ID "user pool" "$(aws cognito-idp list-user-pools --max-results 60 --region "$REGION" \
  --query "UserPools[?Name=='ledger-users'].Id" --output text)"
found CLIENT_ID "app client" "$(aws cognito-idp list-user-pool-clients --user-pool-id "$POOL_ID" --region "$REGION" \
  --query "UserPoolClients[?ClientName=='ledger-web'].ClientId" --output text)"

echo -e "\n[2/3] A enviar o site..."
# config.js diz ao site onde está a API e qual é o cliente do Cognito (não vai para o GitHub)
printf "window.LEDGER_CONFIG = { apiUrl: '%s', region: '%s', clientId: '%s' };\n" "$API_URL" "$REGION" "$CLIENT_ID" > frontend/config.js
# sync envia só o que mudou; --delete apaga do bucket o que já não existe em frontend/
# (no GitHub, --only-show-errors não lista os ficheiros, que mostrariam o nome do bucket)
# --cache-control no-cache: o browser confirma sempre se há uma versão nova (resposta curta "304"
# quando não há), em vez de guardar os .js antigos durante dias depois de um deploy
aws s3 sync frontend "s3://$BUCKET" --delete --region "$REGION" --cache-control "no-cache" ${GITHUB_ACTIONS:+--only-show-errors}

echo -e "\n[3/3] A limpar a cache do CloudFront..."
# Invalidação: obriga o CloudFront a ir buscar os ficheiros novos em vez de servir os da cache
aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/*" --output text > /dev/null

echo -e "\nFeito!"
# O endereço do site só aparece no PC: no GitHub os logs são públicos
if [ -z "${GITHUB_ACTIONS:-}" ]; then echo "Site: https://$SITE_DOMAIN"; fi
echo "Ainda sem utilizador? Corre:  ./create-user.sh o-teu-email@exemplo.com"
