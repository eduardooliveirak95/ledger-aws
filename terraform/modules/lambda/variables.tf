variable "function_name" {
  description = "Nome da função (o que o CloudFormation lhe deu)."
  type        = string
}

variable "role_name" {
  description = "Nome da role da função (o que o CloudFormation lhe deu)."
  type        = string
}

variable "handler" {
  description = "Ficheiro e função do backend que a Lambda corre (ex.: app.handler)."
  type        = string
}

variable "timeout" {
  description = "Segundos até a função desistir."
  type        = number
  # O API Gateway desiste ao fim de 30 s, mas uma importação de CSV longa continua a correr até acabar.
  default = 120
}

variable "environment" {
  description = "Variáveis de ambiente lidas pelo código."
  type        = map(string)
}

variable "policies" {
  description = "Políticas inline da role: nome → documento JSON."
  type        = map(string)
  default     = {}
}

variable "code" {
  description = "O zip com o código (o caminho e o hash em base64 do SHA256)."
  type = object({
    path = string
    hash = string
  })
}
