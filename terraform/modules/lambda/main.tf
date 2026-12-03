# Uma função Lambda: a função, a role dela (com a permissão de escrever os logs da função e as políticas inline de cada
# função) e o grupo de logs. Os nomes vêm de fora: são os que o CloudFormation deu, e mudar o nome recriava a função e a role.

resource "aws_iam_role" "this" {
  name = var.role_name
  # Só o serviço Lambda pode usar esta role (o mesmo documento que o SAM escrevia).
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = ["sts:AssumeRole"]
      Effect    = "Allow"
      Principal = { Service = ["lambda.amazonaws.com"] }
    }]
  })
}

# Escrever os logs, só no grupo de logs desta função (a política gerida AWSLambdaBasicExecutionRole, que o SAM usava, deixava
# escrever em qualquer grupo da conta e criar grupos novos). O grupo é do Terraform (abaixo): a função não precisa de o criar.
resource "aws_iam_role_policy" "logs" {
  name = "logs"
  role = aws_iam_role.this.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.this.arn}:*" # as streams do grupo (o arn do Terraform vem sem o :*)
    }]
  })
}

# As permissões de cada função, com os nomes que o SAM lhes deu (<Função>RolePolicy0, 1...). As ações de cada uma batem com
# as chamadas que o backend faz (tests/test_iam.py).
resource "aws_iam_role_policy" "this" {
  for_each = var.policies

  name   = each.key
  role   = aws_iam_role.this.id
  policy = each.value
}

resource "aws_lambda_function" "this" {
  function_name = var.function_name
  role          = aws_iam_role.this.arn
  handler       = var.handler
  runtime       = "python3.13"
  architectures = ["arm64"] # processadores Graviton: ~20% mais baratos que x86
  memory_size   = 256       # MB; na Lambda, mais memória também dá mais CPU
  timeout       = var.timeout

  # O zip do backend/app.py: um código novo muda o hash e o Terraform envia-o.
  filename         = var.code.path
  source_code_hash = var.code.hash

  environment {
    variables = var.environment
  }
}

# Grupo de logs da função no CloudWatch, com retenção: apaga os logs com mais de 14 dias (armazenamento mínimo).
resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${var.function_name}"
  retention_in_days = 14
}
