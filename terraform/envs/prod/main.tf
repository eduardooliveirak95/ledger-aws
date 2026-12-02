# Ledger de produção: toda a infraestrutura AWS da app (a que era a stack "ledger" do CloudFormation, feita com o SAM, e
# foi importada para o Terraform). Mudar alguma coisa na infraestrutura = mudar aqui e fazer push: o GitHub Actions faz o
# plan e o apply. Mudanças feitas à mão na consola são desfeitas no deploy seguinte.

provider "aws" {
  region = "eu-west-1"
  # Proteção contra a conta errada: com outras credenciais, o Terraform recusa-se a correr.
  allowed_account_ids = [var.account_id]

  # Tags em todos os recursos que as aceitam: na consola, dizem de que projeto é cada recurso e de onde é gerido (não se
  # muda à mão); na faturação, separam os custos do Ledger, se a tag Project for ativada nas "cost allocation tags".
  default_tags {
    tags = {
      Project   = "ledger"
      ManagedBy = "terraform/envs/prod"
    }
  }
}

locals {
  ids = var.physical_ids
  # O id físico de uma permissão pode vir com a função à frente ("<função>|<statement>"): aqui só interessa o statement.
  statement_ids = { for k, v in var.physical_ids : k => reverse(split("|", v))[0] }

  # Rota da API → a permissão do CloudFormation que deixa o API Gateway chamar a função dela.
  route_permissions = {
    "GET /data"                        = "ApiFunctionGetDataPermission"
    "POST /items"                      = "ApiFunctionSaveItemsPermission"
    "DELETE /items/{id}"               = "ApiFunctionDeleteItemPermission"
    "GET /settings"                    = "ApiFunctionGetSettingsPermission"
    "POST /settings"                   = "ApiFunctionSaveSettingsPermission"
    "GET /admin/users"                 = "AdminFunctionGetUsersPermission"
    "POST /admin/users/create"         = "AdminFunctionCreateUserPermission"
    "POST /admin/users/resend-invite"  = "AdminFunctionResendInvitePermission"
    "POST /admin/users/disable"        = "AdminFunctionDisableUserPermission"
    "POST /admin/users/enable"         = "AdminFunctionEnableUserPermission"
    "POST /admin/users/reset-password" = "AdminFunctionResetPasswordPermission"
    "POST /admin/users/delete"         = "AdminFunctionDeleteUserPermission"
  }
}

# O código das 5 funções: um zip só com o backend/app.py (a Lambda não tem dependências). O modo fixo dos ficheiros faz o
# zip (e o hash) igual no CloudShell e no GitHub Actions.
data "archive_file" "backend" {
  type             = "zip"
  source_file      = "${path.module}/../../../backend/app.py"
  output_path      = "${path.module}/build/backend.zip"
  output_file_mode = "0644"
}

locals {
  code = {
    path = data.archive_file.backend.output_path
    hash = data.archive_file.backend.output_base64sha256
  }
}

# ── BASE DE DADOS ──────────────────────────────────────────────────────────
module "data" {
  source = "../../modules/data"

  table_name = local.ids["EntriesTable"]
  capacity   = var.table_capacity
}

# ── SITE (bucket S3 privado, servido pelo CloudFront com HTTPS) ────────────
module "site" {
  source = "../../modules/site"

  bucket_name = local.ids["FrontendBucket"]
}

# ── LOGIN (Cognito, o registo dos logins e o texto do convite) ─────────────
module "auth" {
  source = "../../modules/auth"

  names = {
    post_login_function     = local.ids["PostLoginFunction"]
    post_login_role         = local.ids["PostLoginFunctionRole"]
    custom_message_function = local.ids["CustomMessageFunction"]
    custom_message_role     = local.ids["CustomMessageFunctionRole"]
  }
  statement_ids = {
    post_login     = local.statement_ids["PostLoginPermission"]
    custom_message = local.statement_ids["CustomMessagePermission"]
  }
  table_name = module.data.table_name
  table_arn  = module.data.table_arn
  site_url   = module.site.site_url
  code       = local.code
}

# ── API (HTTP API, a função da API e a do separador Utilizadores) ──────────
module "api" {
  source = "../../modules/api"

  names = {
    api_function   = local.ids["ApiFunction"]
    api_role       = local.ids["ApiFunctionRole"]
    admin_function = local.ids["AdminFunction"]
    admin_role     = local.ids["AdminFunctionRole"]
  }
  statement_ids      = { for route, logical in local.route_permissions : route => local.statement_ids[logical] }
  table_name         = module.data.table_name
  table_arn          = module.data.table_arn
  user_pool_id       = module.auth.user_pool_id
  user_pool_arn      = module.auth.user_pool_arn
  user_pool_endpoint = module.auth.user_pool_endpoint
  client_id          = module.auth.client_id
  site_url           = module.site.site_url
  alert_email        = var.alert_email
  code               = local.code
}

# ── BACKUP DIÁRIO POR EMAIL (a função, o schedule e o remetente no SES) ────
module "backup" {
  source = "../../modules/backup"

  names = {
    function      = local.ids["DailyBackupFunction"]
    role          = local.ids["DailyBackupFunctionRole"]
    schedule      = local.ids["DailyBackupFunctionMidnight"]
    schedule_role = local.ids["DailyBackupFunctionMidnightRole"]
  }
  table_name    = module.data.table_name
  table_arn     = module.data.table_arn
  user_pool_id  = module.auth.user_pool_id
  user_pool_arn = module.auth.user_pool_arn
  alert_email   = var.alert_email
  code          = local.code
}

# ── ALERTA DE CUSTOS ───────────────────────────────────────────────────────
module "budget" {
  source = "../../modules/budget"

  alert_email        = var.alert_email
  monthly_budget_usd = var.monthly_budget_usd
}
