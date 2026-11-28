# ════════════════════════════════════════════════════════════════════════════
# Migração do SAM para o Terraform: os imports. Nada aqui cria recursos; cada bloco "import" diz ao Terraform que um recurso
# que já existe na AWS (criado pela stack ledger) passa a ser dele. Os ids vêm do prod.auto.tfvars.json (o import-ids.sh).
# O plan com estes blocos só lê da AWS: pode correr-se as vezes que for preciso. Depois do apply do import (Fase 4.4),
# este ficheiro e o import-ids.sh saem no commit da 4.6.
# ════════════════════════════════════════════════════════════════════════════

# Ids que só o import usa: o autorizador, as rotas e as integrações da API, que o API Gateway criou a partir do documento
# OpenAPI do SAM (por isso não estão na stack).
variable "api_import_ids" {
  description = "Os ids do autorizador e, por rota (ex.: \"GET /data\"), da rota e da integração da API."
  type = object({
    authorizer = string
    routes = map(object({
      route       = string
      integration = string
    }))
  })
}

locals {
  basic_policy = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"

  # As 5 funções: nome lógico no CloudFormation → o módulo onde ficou e as políticas inline da role dela.
  functions = {
    ApiFunction           = { module = "module.api.module.api_function", policies = ["ApiFunctionRolePolicy0", "ApiFunctionRolePolicy1"] }
    AdminFunction         = { module = "module.api.module.admin_function", policies = ["AdminFunctionRolePolicy0"] }
    DailyBackupFunction   = { module = "module.backup.module.function", policies = ["DailyBackupFunctionRolePolicy0", "DailyBackupFunctionRolePolicy1"] }
    PostLoginFunction     = { module = "module.auth.module.post_login", policies = ["PostLoginFunctionRolePolicy0"] }
    CustomMessageFunction = { module = "module.auth.module.custom_message", policies = [] }
  }

  # A tabela de correspondência: cada um dos 45 recursos da stack → o(s) recurso(s) do Terraform onde ficou. O output
  # "correspondence" (abaixo) recusa o plan se faltar algum; depois do apply, cada endereço tem de estar no state.
  correspondence = merge(
    { for f, v in local.functions : f => ["${v.module}.aws_lambda_function.this"] },
    { for f, v in local.functions : "${f}Logs" => ["${v.module}.aws_cloudwatch_log_group.this"] },
    { for f, v in local.functions : "${f}Role" => concat(
      ["${v.module}.aws_iam_role.this", "${v.module}.aws_iam_role_policy_attachment.logs"],
      [for p in v.policies : "${v.module}.aws_iam_role_policy.this[\"${p}\"]"]
    ) },
    { for route, logical in local.route_permissions : logical => ["module.api.aws_lambda_permission.routes[\"${route}\"]"] },
    {
      EntriesTable                         = ["module.data.aws_dynamodb_table.entries"]
      UserPool                             = ["module.auth.aws_cognito_user_pool.this"]
      UserPoolClient                       = ["module.auth.aws_cognito_user_pool_client.web"]
      AdminGroup                           = ["module.auth.aws_cognito_user_group.admin"]
      PostLoginPermission                  = ["module.auth.aws_lambda_permission.post_login"]
      CustomMessagePermission              = ["module.auth.aws_lambda_permission.custom_message"]
      ApiApiGatewayDefaultStage            = ["module.api.aws_apigatewayv2_stage.default"]
      DailyBackupFunctionEventInvokeConfig = ["module.backup.aws_lambda_function_event_invoke_config.function"]
      DailyBackupFunctionMidnight          = ["module.backup.aws_scheduler_schedule.midnight"]
      DailyBackupFunctionMidnightRole      = ["module.backup.aws_iam_role.schedule", "module.backup.aws_iam_role_policy.schedule"]
      BackupSender                         = ["module.backup.aws_sesv2_email_identity.sender"]
      FrontendBucket                       = ["module.site.aws_s3_bucket.frontend", "module.site.aws_s3_bucket_public_access_block.frontend"]
      FrontendBucketPolicy                 = ["module.site.aws_s3_bucket_policy.frontend"]
      FrontendOAC                          = ["module.site.aws_cloudfront_origin_access_control.frontend"]
      SecurityHeaders                      = ["module.site.aws_cloudfront_response_headers_policy.security"]
      Distribution                         = ["module.site.aws_cloudfront_distribution.frontend"]
      CostBudget                           = ["module.budget.aws_budgets_budget.monthly"]
      # O documento OpenAPI do SAM era um recurso só; aqui são a API, o autorizador e, por rota, a integração e a rota.
      Api = concat(
        ["module.api.aws_apigatewayv2_api.this", "module.api.aws_apigatewayv2_authorizer.cognito"],
        [for route in keys(local.route_permissions) : "module.api.aws_apigatewayv2_integration.this[\"${route}\"]"],
        [for route in keys(local.route_permissions) : "module.api.aws_apigatewayv2_route.this[\"${route}\"]"]
      )
    }
  )
}

locals {
  # Recursos que só estão de um dos lados (na stack sem correspondência, ou na tabela sem estarem na stack).
  correspondence_gaps = sort(setunion(
    setsubtract(keys(var.physical_ids), keys(local.correspondence)),
    setsubtract(keys(local.correspondence), keys(var.physical_ids))
  ))
}

output "correspondence" {
  description = "Recurso da stack (nome lógico) → recursos do Terraform onde ficou."
  value       = local.correspondence

  precondition {
    condition     = length(local.correspondence_gaps) == 0
    error_message = "A stack e a tabela de correspondência não têm os mesmos recursos: ${join(", ", local.correspondence_gaps)}."
  }
}

# ── BASE DE DADOS ──────────────────────────────────────────────────────────
import {
  to = module.data.aws_dynamodb_table.entries
  id = local.ids["EntriesTable"]
}

# ── LOGIN ──────────────────────────────────────────────────────────────────
import {
  to = module.auth.aws_cognito_user_pool.this
  id = local.ids["UserPool"]
}

import {
  to = module.auth.aws_cognito_user_pool_client.web
  id = "${local.ids["UserPool"]}/${local.ids["UserPoolClient"]}"
}

import {
  to = module.auth.aws_cognito_user_group.admin
  id = "${local.ids["UserPool"]}/admin"
}

import {
  to = module.auth.aws_lambda_permission.post_login
  id = "${local.ids["PostLoginFunction"]}/${local.statement_ids["PostLoginPermission"]}"
}

import {
  to = module.auth.aws_lambda_permission.custom_message
  id = "${local.ids["CustomMessageFunction"]}/${local.statement_ids["CustomMessagePermission"]}"
}

# A função dos logins: a função, a role (com a política gerida e a inline) e o grupo de logs.
import {
  to = module.auth.module.post_login.aws_lambda_function.this
  id = local.ids["PostLoginFunction"]
}

import {
  to = module.auth.module.post_login.aws_iam_role.this
  id = local.ids["PostLoginFunctionRole"]
}

import {
  to = module.auth.module.post_login.aws_iam_role_policy_attachment.logs
  id = "${local.ids["PostLoginFunctionRole"]}/${local.basic_policy}"
}

import {
  for_each = toset(local.functions.PostLoginFunction.policies)
  to       = module.auth.module.post_login.aws_iam_role_policy.this[each.key]
  id       = "${local.ids["PostLoginFunctionRole"]}:${each.key}"
}

import {
  to = module.auth.module.post_login.aws_cloudwatch_log_group.this
  id = local.ids["PostLoginFunctionLogs"]
}

# A função do convite (a role não tem políticas inline).
import {
  to = module.auth.module.custom_message.aws_lambda_function.this
  id = local.ids["CustomMessageFunction"]
}

import {
  to = module.auth.module.custom_message.aws_iam_role.this
  id = local.ids["CustomMessageFunctionRole"]
}

import {
  to = module.auth.module.custom_message.aws_iam_role_policy_attachment.logs
  id = "${local.ids["CustomMessageFunctionRole"]}/${local.basic_policy}"
}

import {
  to = module.auth.module.custom_message.aws_cloudwatch_log_group.this
  id = local.ids["CustomMessageFunctionLogs"]
}

# ── API ────────────────────────────────────────────────────────────────────
import {
  to = module.api.aws_apigatewayv2_api.this
  id = local.ids["Api"]
}

import {
  to = module.api.aws_apigatewayv2_authorizer.cognito
  id = "${local.ids["Api"]}/${var.api_import_ids.authorizer}"
}

import {
  for_each = var.api_import_ids.routes
  to       = module.api.aws_apigatewayv2_integration.this[each.key]
  id       = "${local.ids["Api"]}/${each.value.integration}"
}

import {
  for_each = var.api_import_ids.routes
  to       = module.api.aws_apigatewayv2_route.this[each.key]
  id       = "${local.ids["Api"]}/${each.value.route}"
}

import {
  to = module.api.aws_apigatewayv2_stage.default
  id = "${local.ids["Api"]}/$default"
}

# As permissões das rotas: <função>/<statement>, a função pelo início do nome lógico (ApiFunction… ou AdminFunction…).
import {
  for_each = local.route_permissions
  to       = module.api.aws_lambda_permission.routes[each.key]
  id       = "${local.ids[regex("^(ApiFunction|AdminFunction)", each.value)[0]]}/${local.statement_ids[each.value]}"
}

# A função da API.
import {
  to = module.api.module.api_function.aws_lambda_function.this
  id = local.ids["ApiFunction"]
}

import {
  to = module.api.module.api_function.aws_iam_role.this
  id = local.ids["ApiFunctionRole"]
}

import {
  to = module.api.module.api_function.aws_iam_role_policy_attachment.logs
  id = "${local.ids["ApiFunctionRole"]}/${local.basic_policy}"
}

import {
  for_each = toset(local.functions.ApiFunction.policies)
  to       = module.api.module.api_function.aws_iam_role_policy.this[each.key]
  id       = "${local.ids["ApiFunctionRole"]}:${each.key}"
}

import {
  to = module.api.module.api_function.aws_cloudwatch_log_group.this
  id = local.ids["ApiFunctionLogs"]
}

# A função do separador Utilizadores.
import {
  to = module.api.module.admin_function.aws_lambda_function.this
  id = local.ids["AdminFunction"]
}

import {
  to = module.api.module.admin_function.aws_iam_role.this
  id = local.ids["AdminFunctionRole"]
}

import {
  to = module.api.module.admin_function.aws_iam_role_policy_attachment.logs
  id = "${local.ids["AdminFunctionRole"]}/${local.basic_policy}"
}

import {
  for_each = toset(local.functions.AdminFunction.policies)
  to       = module.api.module.admin_function.aws_iam_role_policy.this[each.key]
  id       = "${local.ids["AdminFunctionRole"]}:${each.key}"
}

import {
  to = module.api.module.admin_function.aws_cloudwatch_log_group.this
  id = local.ids["AdminFunctionLogs"]
}

# ── BACKUP DIÁRIO ──────────────────────────────────────────────────────────
import {
  to = module.backup.module.function.aws_lambda_function.this
  id = local.ids["DailyBackupFunction"]
}

import {
  to = module.backup.module.function.aws_iam_role.this
  id = local.ids["DailyBackupFunctionRole"]
}

import {
  to = module.backup.module.function.aws_iam_role_policy_attachment.logs
  id = "${local.ids["DailyBackupFunctionRole"]}/${local.basic_policy}"
}

import {
  for_each = toset(local.functions.DailyBackupFunction.policies)
  to       = module.backup.module.function.aws_iam_role_policy.this[each.key]
  id       = "${local.ids["DailyBackupFunctionRole"]}:${each.key}"
}

import {
  to = module.backup.module.function.aws_cloudwatch_log_group.this
  id = local.ids["DailyBackupFunctionLogs"]
}

import {
  to = module.backup.aws_lambda_function_event_invoke_config.function
  id = "${local.ids["DailyBackupFunction"]}:$LATEST"
}

import {
  to = module.backup.aws_scheduler_schedule.midnight
  id = "default/${local.ids["DailyBackupFunctionMidnight"]}"
}

import {
  to = module.backup.aws_iam_role.schedule
  id = local.ids["DailyBackupFunctionMidnightRole"]
}

import {
  to = module.backup.aws_iam_role_policy.schedule
  id = "${local.ids["DailyBackupFunctionMidnightRole"]}:DailyBackupFunctionMidnightLambdaPolicy"
}

import {
  to = module.backup.aws_sesv2_email_identity.sender
  id = var.alert_email
}

# ── SITE ───────────────────────────────────────────────────────────────────
import {
  to = module.site.aws_s3_bucket.frontend
  id = local.ids["FrontendBucket"]
}

import {
  to = module.site.aws_s3_bucket_public_access_block.frontend
  id = local.ids["FrontendBucket"]
}

import {
  to = module.site.aws_s3_bucket_policy.frontend
  id = local.ids["FrontendBucket"]
}

import {
  to = module.site.aws_cloudfront_origin_access_control.frontend
  id = local.ids["FrontendOAC"]
}

import {
  to = module.site.aws_cloudfront_response_headers_policy.security
  id = local.ids["SecurityHeaders"]
}

import {
  to = module.site.aws_cloudfront_distribution.frontend
  id = local.ids["Distribution"]
}

# ── ALERTA DE CUSTOS ───────────────────────────────────────────────────────
import {
  to = module.budget.aws_budgets_budget.monthly
  id = "${var.account_id}:ledger-monthly-cost"
}
