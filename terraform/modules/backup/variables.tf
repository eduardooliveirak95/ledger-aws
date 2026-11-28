variable "names" {
  description = "Os nomes que o CloudFormation deu à função, à role dela, ao schedule e à role do schedule."
  type = object({
    function      = string
    role          = string
    schedule      = string
    schedule_role = string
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

variable "user_pool_id" {
  description = "Id da user pool."
  type        = string
}

variable "user_pool_arn" {
  description = "ARN da user pool."
  type        = string
}

variable "alert_email" {
  description = "Email remetente dos backups (verificado no SES)."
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
