<#
  Ledger - envia o site para a AWS, no Windows / PowerShell.
  Faz o mesmo que o deploy.sh (que o GitHub Actions corre em cada push, depois do terraform apply).

  .\deploy.ps1

  Precisa de: AWS CLI v2 instalada e "aws configure" feito.

  A infraestrutura (DynamoDB, Cognito, API, Lambdas, CloudFront...) é do Terraform (pasta terraform\), e o deploy
  dela é o git push para main (o GitHub Actions faz o plan e o apply). Este script só trata do site.
  Atenção: o normal é publicar com git push. Se usares este script sem fazer push,
  o próximo deploy do GitHub Actions publica a versão do GitHub por cima da tua.
#>

param(
    [string]$Region = "eu-west-1"
)

# Qualquer erro do PowerShell pára o script; trabalha sempre a partir da pasta do projeto
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# Found DESCRIÇÃO VALOR -> o valor, se for exatamente um (nem vazio, nem vários); senão, pára com erro.
# Os comandos externos (aws) não param o script sozinhos quando falham: um valor vazio também apanha isso.
function Found($what, $value) {
    # @($value).Count: com várias páginas de resultados, a AWS CLI devolve várias linhas (um array)
    if ($LASTEXITCODE -ne 0 -or @($value).Count -ne 1 -or -not $value -or $value -eq "None" -or $value -match "\s") {
        throw "Could not find exactly one $what"
    }
    return $value
}
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" } }

# 1) Encontra os recursos pelo nome (os do terraform\: a user pool "ledger-users", o app client "ledger-web", a API
#    "ledger" e a distribuição com o comentário "Ledger frontend"; o bucket é o de onde ela lê)
Write-Host "`n[1/3] Finding the resources..." -ForegroundColor Cyan
$distId = Found "CloudFront distribution" (aws cloudfront list-distributions `
    --query "DistributionList.Items[?Comment=='Ledger frontend'].Id" --output text)
$siteDomain = Found "website address" (aws cloudfront get-distribution --id $distId `
    --query Distribution.DomainName --output text)
# O bucket é a origem da distribuição: <bucket>.s3.<região>.amazonaws.com
$origin = aws cloudfront get-distribution --id $distId `
    --query "Distribution.DistributionConfig.Origins.Items[0].DomainName" --output text
$bucket = Found "website bucket" ($origin -replace "\.s3\..*$", "")
$apiUrl = Found "API" (aws apigatewayv2 get-apis --region $Region `
    --query "Items[?Name=='ledger'].ApiEndpoint" --output text)
$poolId = Found "user pool" (aws cognito-idp list-user-pools --max-results 60 --region $Region `
    --query "UserPools[?Name=='ledger-users'].Id" --output text)
$clientId = Found "app client" (aws cognito-idp list-user-pool-clients --user-pool-id $poolId --region $Region `
    --query "UserPoolClients[?ClientName=='ledger-web'].ClientId" --output text)

# 2) Gera o config.js (onde está a API e qual é o cliente Cognito) e envia o site para o S3.
#    sync envia só o que mudou; --delete apaga do bucket o que já não existe em frontend\
Write-Host "`n[2/3] Uploading website..." -ForegroundColor Cyan
$config = "window.LEDGER_CONFIG = { apiUrl: '$apiUrl', region: '$Region', clientId: '$clientId' };"
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot "frontend\config.js"), $config)
# --cache-control no-cache: o browser confirma sempre se há uma versão nova do site
aws s3 sync frontend "s3://$bucket" --delete --region $Region --cache-control "no-cache"
Check "s3 sync"

# 3) Invalidação: obriga o CloudFront a ir buscar os ficheiros novos em vez de servir os da cache
Write-Host "`n[3/3] Refreshing CloudFront cache..." -ForegroundColor Cyan
aws cloudfront create-invalidation --distribution-id $distId --paths "/*" --output text | Out-Null
Check "cloudfront invalidation"

Write-Host "`nDone!" -ForegroundColor Green
Write-Host "Website: https://$siteDomain"
Write-Host "No user yet? Run:  .\create-user.ps1 -Email tu@exemplo.com"
