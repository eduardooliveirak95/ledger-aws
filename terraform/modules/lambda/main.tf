# Uma função Lambda como o SAM a fazia (AWS::Serverless::Function): a função, a role dela (com a política gerida
# AWSLambdaBasicExecutionRole, que só deixa escrever os logs, e as políticas inline de cada função) e o grupo de logs.
# Os nomes vêm de fora: são os que o CloudFormation deu, e mudar o nome recriava a função e a role.

locals {
  # A tag que o SAM punha nas funções e nas roles. Fica por agora porque tirá-la era uma alteração no import (Fase 6).
  sam_tags = { "lambda:createdBy" = "SAM" }
}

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
  tags = local.sam_tags
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.this.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# As permissões de cada função, com os nomes que o SAM lhes deu (<Função>RolePolicy0, 1...).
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

  tags = local.sam_tags

  lifecycle {
    # Só durante a migração: o zip do Terraform nunca é igual byte a byte ao do SAM, e sem isto o import enviava o código
    # (o mesmo app.py) às 5 funções. Sai no commit da 4.6: o 1.º deploy pelo Terraform envia-o.
    ignore_changes = [filename, source_code_hash]
  }
}

# Grupo de logs da função no CloudWatch, com retenção: apaga os logs com mais de 14 dias (armazenamento mínimo).
resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${var.function_name}"
  retention_in_days = 14
}
