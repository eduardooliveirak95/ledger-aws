# Backup diário por email (app.daily_backup): todos os dias à meia-noite, hora de Portugal, envia os CSV a quem ativou o
# "Backup diário" na app. Função separada para a API não ter permissão de enviar emails nem de listar utilizadores.

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  account = data.aws_caller_identity.current.account_id
  region  = data.aws_region.current.region
}

module "function" {
  source = "../lambda"

  function_name = var.names.function
  role_name     = var.names.role
  handler       = "app.daily_backup"
  code          = var.code
  environment = {
    TABLE_NAME   = var.table_name
    SENDER_EMAIL = var.alert_email  # remetente dos emails de backup (verificado no SES)
    USER_POOL_ID = var.user_pool_id # para saber o email atual de cada conta
  }

  policies = {
    # Só ler a tabela, e só com o Query (quem ligou o backup e os dados de cada um, partição a partição): a DynamoDBReadPolicy
    # do SAM dava também o Scan, o GetItem, o BatchGetItem, o DescribeTable e os índices.
    DailyBackupFunctionRolePolicy0 = jsonencode({
      Version = "2012-10-17"
      Statement = [{
        Effect   = "Allow"
        Action   = "dynamodb:Query"
        Resource = var.table_arn
      }]
    })
    DailyBackupFunctionRolePolicy1 = jsonencode({
      Version = "2012-10-17"
      Statement = [
        # Enviar emails pelo SES, só desta conta e região e só com o remetente dos backups: sem a condição, podia enviar
        # em nome de qualquer email verificado no SES (os das contas também). O identity/* fica porque, em modo de testes
        # ("sandbox"), o SES também confere a permissão nos destinatários.
        {
          Effect    = "Allow"
          Action    = ["ses:SendEmail", "ses:SendRawEmail"]
          Resource  = "arn:aws:ses:${local.region}:${local.account}:identity/*"
          Condition = { StringEquals = { "ses:FromAddress" = var.alert_email } }
        },
        # Listar os utilizadores (sub + email) desta user pool.
        {
          Effect   = "Allow"
          Action   = "cognito-idp:ListUsers"
          Resource = var.user_pool_arn
        },
      ]
    })
  }
}

# Se a função falhar, não volta a correr: repetir podia mandar o mesmo email duas vezes.
resource "aws_lambda_function_event_invoke_config" "function" {
  function_name          = module.function.function_name
  qualifier              = "$LATEST"
  maximum_retry_attempts = 0
}

# EventBridge Scheduler: aceita fuso horário, por isso a hora muda sozinha com o horário de verão.
# Grátis até 14 milhões de execuções por mês (aqui são ~30).
resource "aws_scheduler_schedule" "midnight" {
  name       = var.names.schedule
  group_name = "default"

  schedule_expression          = "cron(0 0 * * ? *)"
  schedule_expression_timezone = "Europe/Lisbon"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = module.function.arn
    role_arn = aws_iam_role.schedule.arn

    retry_policy {
      maximum_retry_attempts = 0
    }
  }
}

# A role com que o Scheduler chama a função (só esta função).
resource "aws_iam_role" "schedule" {
  name = var.names.schedule_role
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = ["sts:AssumeRole"]
      Effect    = "Allow"
      Principal = { Service = ["scheduler.amazonaws.com"] }
    }]
  })
}

resource "aws_iam_role_policy" "schedule" {
  name = "DailyBackupFunctionMidnightLambdaPolicy"
  role = aws_iam_role.schedule.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action   = "lambda:InvokeFunction"
      Effect   = "Allow"
      Resource = module.function.arn
    }]
  })
}

# Remetente dos emails de backup no Amazon SES. Ao ser criado, a AWS envia um email de verificação para este endereço: só
# depois de carregar no link é que o SES envia emails. Enquanto a conta SES estiver em modo de testes ("sandbox"), cada
# destinatário também tem de ser verificado (o create-user trata disso). Custo: ~0,10 $ por 1000 emails.
resource "aws_sesv2_email_identity" "sender" {
  email_identity = var.alert_email
}
