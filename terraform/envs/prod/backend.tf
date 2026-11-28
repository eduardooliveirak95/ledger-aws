# O state fica no bucket do terraform/bootstrap. O nome do bucket tem o número da conta, por isso não está aqui: vem de um
# backend.hcl fora do git (terraform init -backend-config=backend.hcl), com a linha bucket = "ledger-tfstate-<conta>".
terraform {
  backend "s3" {
    key          = "prod/terraform.tfstate"
    region       = "eu-west-1"
    encrypt      = true
    use_lockfile = true # lock nativo do S3: sem tabela do DynamoDB
  }
}
