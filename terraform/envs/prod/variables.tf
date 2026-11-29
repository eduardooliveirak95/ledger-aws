# Os valores vêm do prod.auto.tfvars.json, fora do git (este repositório é público): no GitHub Actions, o workflow
# escreve-o a partir do secret TF_PROD_TFVARS.

variable "account_id" {
  description = "Número da conta AWS do Ledger: com outras credenciais, o Terraform recusa-se a correr."
  type        = string
  sensitive   = true # os logs do GitHub Actions são públicos

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "O account_id tem de ter 12 algarismos."
  }
}

variable "alert_email" {
  description = "Email que recebe os alertas de custos e envia os backups (o AlertEmail da stack)."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))
    error_message = "O alert_email não parece um email."
  }
}

variable "table_capacity" {
  description = <<-EOT
    Unidades de leitura e de escrita da tabela. O Always Free dá 25 + 25 por região para TODAS as tabelas juntas: baixar
    se houver outras tabelas.
  EOT
  type        = number
  default     = 25

  validation {
    condition     = var.table_capacity >= 1 && var.table_capacity <= 25
    error_message = "A capacidade tem de estar entre 1 e 25 (o escalão grátis)."
  }
}

variable "monthly_budget_usd" {
  description = "Envia um alerta se a fatura mensal da AWS passar este valor (USD)."
  type        = number
  default     = 1
}

variable "physical_ids" {
  description = <<-EOT
    Os nomes e ids que o CloudFormation deu aos recursos da stack ledger: nome lógico (ex.: ApiFunction) → id físico. Os
    nomes ficam (decisão da migração): mudar o nome de uma função, de uma role, da tabela ou do bucket recriava-os.
  EOT
  type        = map(string)
}
