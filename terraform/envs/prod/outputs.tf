# Os mesmos valores que os outputs da stack. Depois da migração, o deploy do site e os scripts leem-nos com
# terraform output -raw <nome>; até lá, continuam a ler os da stack.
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
