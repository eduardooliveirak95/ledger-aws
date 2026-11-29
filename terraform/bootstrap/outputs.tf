output "state_bucket" {
  description = "Nome do bucket do state (vai para o backend.hcl de cada ambiente, fora do git)."
  value       = aws_s3_bucket.state.bucket
}

# Os valores dos secrets AWS_ROLE_ARN e AWS_ROLE_ID do GitHub (sensitive: os dois dão o número da conta). O id muda se a role
# for recriada; o ARN, só se ela mudar de nome. Para os ver: terraform output -raw github_deploy_role_arn (e github_deploy_role_id).
output "github_deploy_role_arn" {
  description = "ARN da role do deploy do GitHub (o secret AWS_ROLE_ARN)."
  value       = aws_iam_role.github_deploy.arn
  sensitive   = true
}

output "github_deploy_role_id" {
  description = "Id único da role do deploy (o secret AWS_ROLE_ID, que o esconde nos logs do Actions)."
  value       = aws_iam_role.github_deploy.unique_id
  sensitive   = true
}
