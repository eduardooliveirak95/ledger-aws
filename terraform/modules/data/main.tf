# Uma só tabela: partition key user_id (o "sub" do Cognito) + sort key sk ("TX_...", "ACC_"...).
resource "aws_dynamodb_table" "entries" {
  name = var.table_name

  # Capacidade fixa (grátis até 25/25 em todas as tabelas juntas); a alternativa é PAY_PER_REQUEST.
  billing_mode   = "PROVISIONED"
  read_capacity  = var.capacity
  write_capacity = var.capacity

  hash_key  = "user_id" # partition key
  range_key = "sk"      # sort key

  # Só se declaram os atributos que fazem parte da chave (S = texto).
  attribute {
    name = "user_id"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  # Sem server_side_encryption: fica encriptada em repouso com a chave gratuita da AWS (como no SAM, SSEEnabled: false).

  # TTL: o DynamoDB apaga sozinho (e de graça) os itens cujo "expires" (segundos desde 1970) já passou.
  # Só os registos de login têm este atributo (duram 90 dias); os dados das contas nunca o têm.
  ttl {
    attribute_name = "expires"
    enabled        = true
  }

  # Proteção contra apagar (grátis): nem na consola nem pela AWS CLI a tabela se apaga sem a desligar primeiro.
  deletion_protection_enabled = true

  lifecycle {
    # Um plan que apagasse ou substituísse a tabela falha logo: os dados de todas as contas estão aqui.
    prevent_destroy = true
  }
}
