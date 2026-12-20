output "auth_environment" {
  value = local.auth_environment
}

output "auth_distribution" {
  value = aws_cognito_user_pool_domain.auth.cloudfront_distribution
}

output "google_enabled" {
  value = local.google_enabled
}

output "google_name" {
  value = one(module.link_google[*].function_name)
}
