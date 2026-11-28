# https://<id>.execute-api.<região>.amazonaws.com (o ApiUrl da stack).
output "api_url" {
  value = aws_apigatewayv2_api.this.api_endpoint
}
