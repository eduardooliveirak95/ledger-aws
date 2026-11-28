# Alerta de custos: envia email quando o custo real passa 50% do limite ou quando a previsão do mês passa 100%.
resource "aws_budgets_budget" "monthly" {
  name        = "ledger-monthly-cost"
  budget_type = "COST"
  time_unit   = "MONTHLY"

  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"

  # Gasto real acima de 50% (0,50 USD com o limite de 1).
  notification {
    notification_type          = "ACTUAL"
    comparison_operator        = "GREATER_THAN"
    threshold                  = 50
    threshold_type             = "PERCENTAGE"
    subscriber_email_addresses = [var.alert_email]
  }

  # Previsão para o fim do mês acima do limite.
  notification {
    notification_type          = "FORECASTED"
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    subscriber_email_addresses = [var.alert_email]
  }
}
