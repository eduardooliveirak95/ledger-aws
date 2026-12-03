# Login: a user pool do Cognito (guarda os utilizadores e as passwords e emite os tokens JWT), o app client do site, o grupo
# "admin" e as duas funções que o Cognito chama (o registo dos logins e o texto do convite), com as permissões delas.

resource "aws_cognito_user_pool" "this" {
  name                = "ledger-users"
  user_pool_tier      = "LITE"    # tier mais simples, grátis até 10 000 utilizadores ativos/mês
  deletion_protection = "ACTIVE"  # tal como a tabela: não se apaga sem desligar a proteção primeiro (grátis)
  username_attributes = ["email"] # o login é o email

  admin_create_user_config {
    allow_admin_create_user_only = true # ninguém se regista sozinho
  }

  password_policy {
    minimum_length    = 10
    require_lowercase = true
    require_uppercase = true
    require_numbers   = true
    require_symbols   = false
  }

  # Sem "esqueci-me da password" por email: só o admin repõe.
  account_recovery_setting {
    recovery_mechanism {
      name     = "admin_only"
      priority = 1
    }
  }

  # Depois de cada login com sucesso, o Cognito chama a função dos logins, que o regista. Antes de enviar o convite de uma
  # conta criada no separador Utilizadores, chama a função do convite, que escreve o texto em português, com o endereço do site.
  lambda_config {
    post_authentication = module.post_login.arn
    custom_message      = module.custom_message.arn
  }

  lifecycle {
    # Recriar a user pool perdia todas as contas e as passwords.
    prevent_destroy = true
  }
}

# Grupo "admin": quem está nele vê o separador Utilizadores (todas as contas e os logins). O Cognito põe os grupos no ID token
# (claim "cognito:groups"). Ninguém se põe no grupo sozinho: só com credenciais AWS (make-admin).
resource "aws_cognito_user_group" "admin" {
  name         = "admin"
  user_pool_id = aws_cognito_user_pool.this.id
  description  = "Ledger administrators (see all users and their logins)"
}

# App client: a "aplicação" (o site) que pode pedir tokens a esta user pool.
resource "aws_cognito_user_pool_client" "web" {
  name         = "ledger-web"
  user_pool_id = aws_cognito_user_pool.this.id
  # Sem segredo: um site no browser não consegue guardar segredos. Fica sem generate_secret (por omissão não há segredo):
  # o import não o lê da AWS, e generate_secret = false fazia o plan substituir o client (o client id mudava).

  explicit_auth_flows = [
    "ALLOW_USER_PASSWORD_AUTH", # login com email + password (usado no auth.js)
    "ALLOW_REFRESH_TOKEN_AUTH", # renovar tokens sem voltar a pedir a password
  ]
  prevent_user_existence_errors = "ENABLED" # o erro não revela se um email existe ou não

  # Atributos que cada pessoa pode mudar na própria conta, com o access token, diretamente no Cognito. Sem esta lista podia
  # mudar o email (e deixava de receber o backup). A app não muda nenhum: fica só um inofensivo, porque uma lista vazia pode
  # valer como "todos". Os administradores não dependem disto.
  write_attributes = ["locale"]

  id_token_validity      = 60
  access_token_validity  = 60
  refresh_token_validity = 30
  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "days"
  }
}

# Regista cada login (app.post_login): grava quem entrou e quando nas partições LOGIN (90 dias) e LAST_LOGIN (último login e
# quantos). Se esta função der erro, o login falha: por isso o código nunca lança erros e o tempo é curto.
module "post_login" {
  source = "../lambda"

  function_name = var.names.post_login_function
  role_name     = var.names.post_login_role
  handler       = "app.post_login"
  timeout       = 5 # o Cognito só espera 5 s pela resposta
  environment   = { TABLE_NAME = var.table_name }
  code          = var.code

  policies = {
    # Só gravar, e só nas partições dos logins (nunca nos dados de um utilizador).
    PostLoginFunctionRolePolicy0 = jsonencode({
      Version = "2012-10-17"
      Statement = [{
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = var.table_arn
        Condition = {
          "ForAllValues:StringEquals" = { "dynamodb:LeadingKeys" = ["LOGIN", "LAST_LOGIN"] }
        }
      }]
    })
  }
}

# Texto do email de convite (app.custom_message): só muda o convite das contas criadas no separador Utilizadores; os outros
# emails do Cognito ficam iguais. Não tem permissões (só escreve o texto); se der erro, o Cognito usa o convite por omissão.
module "custom_message" {
  source = "../lambda"

  function_name = var.names.custom_message_function
  role_name     = var.names.custom_message_role
  handler       = "app.custom_message"
  timeout       = 5 # o Cognito só espera 5 s pela resposta
  environment   = { SITE_URL = var.site_url }
  code          = var.code
}

# Autoriza o Cognito (só esta user pool) a chamar as duas funções.
resource "aws_lambda_permission" "post_login" {
  statement_id  = var.statement_ids.post_login
  action        = "lambda:InvokeFunction"
  function_name = module.post_login.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.this.arn
}

resource "aws_lambda_permission" "custom_message" {
  statement_id  = var.statement_ids.custom_message
  action        = "lambda:InvokeFunction"
  function_name = module.custom_message.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.this.arn
}
