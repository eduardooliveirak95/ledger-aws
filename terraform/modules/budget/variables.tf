variable "alert_email" {
  description = "Email que recebe os alertas de custos."
  type        = string
  sensitive   = true
}

variable "monthly_budget_usd" {
  description = "Limite mensal do alerta de custos, em dólares."
  type        = number
}
