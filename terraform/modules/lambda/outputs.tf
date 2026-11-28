output "function_name" {
  value = aws_lambda_function.this.function_name
}

output "arn" {
  value = aws_lambda_function.this.arn
}

# O endereço que o API Gateway usa para chamar a função (arn:aws:apigateway:…:lambda:path/…/invocations).
output "invoke_arn" {
  value = aws_lambda_function.this.invoke_arn
}
