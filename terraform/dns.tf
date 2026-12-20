locals {
  domain = "catgpt.stream"
}

module "dns" {
  source = "./modules/dns"

  providers = {
    aws        = aws
    aws.edge   = aws.edge
    cloudflare = cloudflare
  }

  domain               = local.domain
  user_pool_id         = aws_cognito_user_pool.app.id
  function_name        = var.function_name
  function_arn         = aws_lambdaweb_function.web.arn
  endpoint_arn         = aws_lambdaweb_function_endpoint.dev.arn
  endpoint_domain_name = aws_lambdaweb_function_endpoint.dev.domain_name
}

output "cloudfront_domain" {
  value = module.dns.cloudfront_domain
}
