variable "names" {
  description = "Os nomes que o CloudFormation deu às duas funções e às roles delas."
  type = object({
    post_login_function     = string
    post_login_role         = string
    custom_message_function = string
    custom_message_role     = string
  })
}

variable "statement_ids" {
  description = "Os ids das permissões que deixam o Cognito chamar as funções (os do CloudFormation)."
  type = object({
    post_login     = string
    custom_message = string
  })
}

variable "table_name" {
  description = "Nome da tabela."
  type        = string
}

variable "table_arn" {
  description = "ARN da tabela."
  type        = string
}

variable "site_url" {
  description = "Endereço do site (https://…), para o texto do convite."
  type        = string
}

variable "code" {
  description = "O zip com o código do backend."
  type = object({
    path = string
    hash = string
  })
}
