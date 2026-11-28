variable "names" {
  description = "Os nomes que o CloudFormation deu às duas funções e às roles delas."
  type = object({
    api_function   = string
    api_role       = string
    admin_function = string
    admin_role     = string
  })
}

variable "statement_ids" {
  description = "Rota (ex.: \"GET /data\") → id da permissão que deixa o API Gateway chamar a função (os do CloudFormation)."
  type        = map(string)
}

variable "table_name" {
  description = "Nome da tabela."
  type        = string
}

variable "table_arn" {
  description = "ARN da tabela."
  type        = string
}

variable "user_pool_id" {
  description = "Id da user pool."
  type        = string
}

variable "user_pool_arn" {
  description = "ARN da user pool."
  type        = string
}

variable "user_pool_endpoint" {
  description = "Endpoint da user pool (cognito-idp.<região>.amazonaws.com/<id>)."
  type        = string
}

variable "client_id" {
  description = "Id do app client do site."
  type        = string
}

variable "site_url" {
  description = "Endereço do site (https://…), a única origem que o CORS deixa chamar a API."
  type        = string
}

variable "alert_email" {
  description = "Email remetente dos backups (a função do separador Utilizadores nunca o pode apagar do SES)."
  type        = string
  sensitive   = true
}

variable "code" {
  description = "O zip com o código do backend."
  type = object({
    path = string
    hash = string
  })
}
