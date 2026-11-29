#!/usr/bin/env bash
# Migração do SAM para o Terraform: escreve o prod.auto.tfvars.json (fora do git: tem o email e os ids) a partir da stack
# ledger - o número da conta, os parâmetros da stack (o email dos alertas, a capacidade da tabela e o limite dos custos), o
# id físico de cada recurso e os ids da API que o import precisa. Só lê da AWS; não mostra nenhum id.
#
#   bash import-ids.sh          (no CloudShell da conta do Ledger, nesta pasta)
#
# Sai no commit da 4.6, com o imports.tf: depois de apagar a stack, já não há onde ler.
set -euo pipefail
cd "$(dirname "$0")"
STACK_NAME="${STACK_NAME:-ledger}"
REGION=eu-west-1
OUT=prod.auto.tfvars.json
TMP=prod.tmp.tfvars.json   # também fora do git (*.tfvars.json), e o Terraform não o lê sozinho (não tem .auto.)

if [ -e "$OUT" ]; then echo "O $OUT já existe: apaga-o primeiro para o escrever de novo."; exit 1; fi
umask 077   # o ficheiro só se lê com a tua conta do CloudShell
trap 'rm -f "$TMP"' EXIT   # se algo falhar a meio, não fica o ficheiro com o email e os ids

account=$(aws sts get-caller-identity --query Account --output text)
params=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
  --query 'Stacks[0].Parameters' --output json)
resources=$(aws cloudformation describe-stack-resources --stack-name "$STACK_NAME" --region "$REGION" \
  --query 'StackResources[].{k: LogicalResourceId, v: PhysicalResourceId}' --output json)
api_id=$(jq -r '.[] | select(.k == "Api") | .v' <<<"$resources")
routes=$(aws apigatewayv2 get-routes --api-id "$api_id" --region "$REGION" --output json)
authorizers=$(aws apigatewayv2 get-authorizers --api-id "$api_id" --region "$REGION" --output json)

jq -n --arg account "$account" --argjson params "$params" --argjson resources "$resources" \
  --argjson routes "$routes" --argjson authorizers "$authorizers" '
  ($params | map({(.ParameterKey): .ParameterValue}) | add) as $p
  | {
      account_id: $account,
      alert_email: $p.AlertEmail,
      table_capacity: ($p.TableCapacity | tonumber),
      monthly_budget_usd: ($p.MonthlyBudgetUSD | tonumber),
      physical_ids: ($resources | map({(.k): .v}) | add),
      api_import_ids: {
        authorizer: ([$authorizers.Items[] | select(.Name == "CognitoJwt") | .AuthorizerId] | first),
        routes: ($routes.Items | map({(.RouteKey): {route: .RouteId, integration: (.Target | ltrimstr("integrations/"))}}) | add)
      }
    }' > "$TMP"
mv "$TMP" "$OUT"

echo "Escrito o $OUT: $(jq '.physical_ids | length' "$OUT") recursos da stack (são 45), $(jq '.api_import_ids.routes | length' "$OUT") rotas da API (são 12)" \
  "e $(jq '[.api_import_ids.routes[].integration] | unique | length' "$OUT") integrações diferentes (são 12, uma por rota)."
