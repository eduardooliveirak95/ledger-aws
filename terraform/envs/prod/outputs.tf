# Os mesmos valores que os outputs da antiga stack, para consulta (terraform output -raw <nome>, no CloudShell). O deploy
# do site e os scripts não os usam: encontram os recursos pelo nome, com a AWS CLI, sem precisar do Terraform nem do state.
# Todos sensitive: os logs do GitHub Actions são públicos e o apply mostra os outputs no fim.

output "website_url" {
  value     = module.site.site_url
  sensitive = true
}

output "api_url" {
  value     = module.api.api_url
  sensitive = true
}

output "user_pool_id" {
  value     = module.auth.user_pool_id
  sensitive = true
}

output "user_pool_client_id" {
  value     = module.auth.client_id
  sensitive = true
}

output "frontend_bucket_name" {
  value     = module.site.bucket_name
  sensitive = true
}

output "distribution_id" {
  value     = module.site.distribution_id
  sensitive = true
}

output "table_name" {
  value     = module.data.table_name
  sensitive = true
}
