# A ligação do GitHub Actions à AWS sem chaves guardadas no GitHub (OIDC); até 29/11/2026 era uma stack do CloudFormation,
# importada para aqui sem recriar nada. Como funciona:
#   1. Em cada run, o GitHub emite um token assinado que diz "sou o repositório X, ramo Y".
#   2. A AWS confia nesse emissor (o provider OIDC abaixo) e verifica o token.
#   3. Se o repositório e o ramo baterem com a trust policy da role, a AWS devolve credenciais temporárias dessa role.
# Fica aqui, aplicado à mão no CloudShell, e não no envs/prod: o deploy usa esta role, e um deploy não deve mexer na role que
# o deixa entrar (um erro trancava o próprio deploy). O ARN da role está no secret AWS_ROLE_ARN e o id no AWS_ROLE_ID (os
# mesmos de antes do import). Recriar a role mudava o id (o ARN ficava igual), por isso a role e o provider têm prevent_destroy.

# O GitHub como emissor de tokens de confiança (só pode haver um por conta).
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"] # a "audiência" que os tokens do GitHub têm de trazer
  # As impressões digitais dos certificados do GitHub, as que o provider já tinha antes do import (mudá-las não faz falta:
  # para o GitHub, a AWS confia nos certificados pela lista de autoridades dela).
  thumbprint_list = [
    "6938fd4d98bab03faadb97b34396831e3780aea1",
    "1c58a3a8518e8759bf075b76b750d4f2df264fcd",
  ]

  lifecycle {
    prevent_destroy = true
  }
}

# A role que o GitHub Actions assume no "Test & deploy" e no "Test daily backup".
resource "aws_iam_role" "github_deploy" {
  name                 = "ledger-aws-github-deploy"
  description          = "Assumed by GitHub Actions to deploy the Ledger app"
  max_session_duration = 3600 # as credenciais duram no máximo 1 hora

  # Quem pode assumir a role: só tokens do GitHub com a audiência da AWS, deste repositório e do ramo main. O GitHub envia o
  # repositório como "dono/repo" ou, no formato novo, com ids imutáveis ("dono@123/repo@456"): aceitam-se os dois.
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = { "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com" }
        StringLike = {
          "token.actions.githubusercontent.com:sub" = [
            "repo:${var.github_owner}/ledger-aws:ref:refs/heads/main",
            "repo:${var.github_owner}@*/ledger-aws@*:ref:refs/heads/main",
          ]
        }
      }
    }]
  })

  lifecycle {
    prevent_destroy = true
  }
}

# O deploy do Terraform cria e muda roles IAM, Lambdas, a API, o Cognito, a tabela, o S3, o CloudFront e o budget, e quem pode
# criar roles IAM já pode quase tudo: numa conta pessoal de aprendizagem, o AdministratorAccess simplifica. O que protege a
# sério é a trust policy acima e as ações dos workflows presas a commits. Numa empresa, esta role teria só o necessário.
resource "aws_iam_role_policy_attachment" "github_deploy_admin" {
  role       = aws_iam_role.github_deploy.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}
