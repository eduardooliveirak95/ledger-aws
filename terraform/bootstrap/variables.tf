variable "account_id" {
  description = "Número da conta AWS onde se pode aplicar (vem do terraform.tfvars, fora do git)."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "O account_id tem de ter 12 algarismos."
  }
}

variable "github_owner" {
  description = "O utilizador do GitHub dono do repositório ledger-aws, na trust policy da role do deploy (vem do terraform.tfvars, fora do git)."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9-]{0,38}$", var.github_owner))
    error_message = "O github_owner tem de ser um utilizador do GitHub (letras, algarismos e hífenes, até 39)."
  }
}
