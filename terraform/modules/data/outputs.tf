output "table_name" {
  value = aws_dynamodb_table.entries.name
}

output "table_arn" {
  value = aws_dynamodb_table.entries.arn
}
