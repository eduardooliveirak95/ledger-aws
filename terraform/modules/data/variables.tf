variable "table_name" {
  description = "Nome da tabela (o que o CloudFormation lhe deu)."
  type        = string
}

variable "capacity" {
  description = "Unidades de leitura e de escrita da tabela."
  type        = number
}
