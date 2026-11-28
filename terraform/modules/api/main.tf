# A API: a HTTP API do API Gateway (mais simples e barata que a REST API), as duas funções que ela chama (a API normal e a do
# separador Utilizadores) e, para cada rota, a integração com a função e a permissão para a chamar.
# O SAM descrevia as rotas num documento OpenAPI; aqui cada peça é um recurso (o API Gateway criou-as assim no import do
# documento: uma integração por rota).

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  account = data.aws_caller_identity.current.account_id
  region  = data.aws_region.current.region

  # As rotas (os "Events" do template.yaml): rota → a função que a atende.
  routes = {
    "GET /data"                        = "api"
    "POST /items"                      = "api"
    "DELETE /items/{id}"               = "api"
    "GET /settings"                    = "api"
    "POST /settings"                   = "api"
    "GET /admin/users"                 = "admin"
    "POST /admin/users/create"         = "admin"
    "POST /admin/users/resend-invite"  = "admin"
    "POST /admin/users/disable"        = "admin"
    "POST /admin/users/enable"         = "admin"
    "POST /admin/users/reset-password" = "admin"
    "POST /admin/users/delete"         = "admin"
  }
  functions = {
    api   = module.api_function
    admin = module.admin_function
  }
}

resource "aws_apigatewayv2_api" "this" {
  name          = "ledger"
  protocol_type = "HTTP"
  version       = "1.0" # o "info.version" do documento do SAM

  # CORS: só o site no CloudFront pode chamar esta API a partir do browser.
  cors_configuration {
    allow_origins = [var.site_url]
    allow_methods = ["GET", "POST", "DELETE", "OPTIONS"]
    allow_headers = ["authorization", "content-type"]
    max_age       = 3600 # o browser guarda a resposta do CORS durante 1 hora
  }

  # A tag que o SAM punha. Fica por agora porque tirá-la era uma alteração no import (Fase 6).
  tags = { "httpapi:createdBy" = "SAM" }
}

# Todas as rotas exigem um JWT válido do Cognito: pedidos sem token recebem 401 antes de a função sequer correr.
resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.this.id
  name             = "CognitoJwt"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"] # o token vem no cabeçalho Authorization

  jwt_configuration {
    issuer   = "https://${var.user_pool_endpoint}" # quem emitiu o token
    audience = [var.client_id]                     # para que aplicação foi emitido
  }
}

resource "aws_apigatewayv2_integration" "this" {
  for_each = local.routes

  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_method     = "POST"
  integration_uri        = local.functions[each.value].invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "this" {
  for_each = local.routes

  api_id             = aws_apigatewayv2_api.this.id
  route_key          = each.key
  target             = "integrations/${aws_apigatewayv2_integration.this[each.key].id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

# O stage "$default" publica cada mudança sozinho (auto_deploy).
resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = 20 # protege a fatura se alguém martelar o URL
    throttling_rate_limit  = 10 # máximo de 10 pedidos por segundo em média
  }

  tags = { "httpapi:createdBy" = "SAM" }
}

# Autoriza o API Gateway a chamar a função de cada rota: só esta API, em qualquer stage, e só esse método e caminho (um
# parâmetro como {id} passa a *), como o SAM fazia.
resource "aws_lambda_permission" "routes" {
  for_each = local.routes

  statement_id  = var.statement_ids[each.key]
  action        = "lambda:InvokeFunction"
  function_name = local.functions[each.value].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn = format("%s/*/%s%s", aws_apigatewayv2_api.this.execution_arn,
  split(" ", each.key)[0], replace(split(" ", each.key)[1], "/\\{[^}]+\\}/", "*"))
}

# A função com o backend (app.handler).
module "api_function" {
  source = "../lambda"

  function_name = var.names.api_function
  role_name     = var.names.api_role
  handler       = "app.handler"
  environment   = { TABLE_NAME = var.table_name } # nome real da tabela, lido pelo código
  code          = var.code

  policies = {
    # Permissões mínimas: ler/escrever SÓ nesta tabela (a DynamoDBCrudPolicy do SAM).
    ApiFunctionRolePolicy0 = jsonencode({
      Statement = [{
        Action = [
          "dynamodb:GetItem",
          "dynamodb:DeleteItem",
          "dynamodb:PutItem",
          "dynamodb:Scan",
          "dynamodb:Query",
          "dynamodb:UpdateItem",
          "dynamodb:BatchWriteItem",
          "dynamodb:BatchGetItem",
          "dynamodb:DescribeTable",
          "dynamodb:ConditionCheckItem",
        ]
        Effect   = "Allow"
        Resource = [var.table_arn, "${var.table_arn}/index/*"]
      }]
    })
    # Só leitura: ao ligar o "Backup diário", ver se o email da conta já está verificado no SES, para avisar a pessoa (o SES
    # em modo de testes só envia para emails verificados). Não envia emails.
    ApiFunctionRolePolicy1 = jsonencode({
      Statement = [{
        Effect   = "Allow"
        Action   = "ses:GetEmailIdentity"
        Resource = "arn:aws:ses:${local.region}:${local.account}:identity/*"
      }]
    })
  }
}

# Separador Utilizadores (app.admin), só para o grupo "admin": lista as contas e os logins, cria contas normais (com convite
# por email), desativa / reativa contas, repõe passwords e apaga contas desativadas com todos os dados. Função à parte para a
# API normal não ter acesso ao Cognito. Não consegue ler os dados financeiros de ninguém (lê as partições dos logins e, nas
# outras, só as chaves, para apagar) nem mudar o grupo admin (isso só com o make-admin).
module "admin_function" {
  source = "../lambda"

  function_name = var.names.admin_function
  role_name     = var.names.admin_role
  handler       = "app.admin"
  timeout       = 30 # o API Gateway desiste ao fim de 30 s
  code          = var.code
  environment = {
    TABLE_NAME   = var.table_name
    USER_POOL_ID = var.user_pool_id
  }

  policies = {
    AdminFunctionRolePolicy0 = jsonencode({
      Statement = [
        {
          Effect    = "Allow"
          Action    = "dynamodb:Query"
          Resource  = var.table_arn
          Condition = { "ForAllValues:StringEquals" = { "dynamodb:LeadingKeys" = ["LOGIN", "LAST_LOGIN"] } }
        },
        # Apagar uma conta: nas outras partições só lê as chaves (nunca os valores, por isso continua sem ver os dados
        # financeiros de ninguém) e só apaga itens (nunca escreve nem devolve o conteúdo).
        {
          Effect   = "Allow"
          Action   = "dynamodb:Query"
          Resource = var.table_arn
          Condition = {
            "ForAllValues:StringEquals" = { "dynamodb:Attributes" = ["user_id", "sk"] }
            StringEquals                = { "dynamodb:Select" = "SPECIFIC_ATTRIBUTES" }
          }
        },
        {
          Effect    = "Allow"
          Action    = "dynamodb:DeleteItem"
          Resource  = var.table_arn
          Condition = { StringEqualsIfExists = { "dynamodb:ReturnValues" = "NONE" } }
        },
        # Listar os utilizadores e quem está no grupo admin; criar contas (com convite), desativar / reativar, repor a
        # password, terminar as sessões e apagar contas. Nenhuma permissão sobre os grupos.
        {
          Effect = "Allow"
          Action = [
            "cognito-idp:ListUsers",
            "cognito-idp:ListUsersInGroup",
            "cognito-idp:AdminCreateUser",
            "cognito-idp:AdminDisableUser",
            "cognito-idp:AdminEnableUser",
            "cognito-idp:AdminSetUserPassword",
            "cognito-idp:AdminUserGlobalSignOut",
            "cognito-idp:AdminDeleteUser",
          ]
          Resource = var.user_pool_arn
        },
        # Pedir ao SES a verificação do email de uma conta nova (como o create-user), para o backup diário, e retirá-lo
        # quando a conta é apagada. Só identidades de email (têm @), nunca domínios.
        {
          Effect   = "Allow"
          Action   = ["ses:CreateEmailIdentity", "ses:DeleteEmailIdentity"]
          Resource = "arn:aws:ses:${local.region}:${local.account}:identity/*@*"
        },
        # O remetente dos backups nunca pode ser apagado por esta função.
        {
          Effect   = "Deny"
          Action   = "ses:DeleteEmailIdentity"
          Resource = "arn:aws:ses:${local.region}:${local.account}:identity/${var.alert_email}"
        },
      ]
    })
  }
}
