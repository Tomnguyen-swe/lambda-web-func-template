locals {
  auth_domain = "auth.${var.domain}"
}

# The app revision is upstream of the site records, so expose the configured name.
output "auth_domain" {
  value = local.auth_domain
}

resource "aws_acm_certificate" "auth" {
  provider          = aws.edge
  domain_name       = local.auth_domain
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "cloudflare_dns_record" "auth_validation" {
  zone_id = data.cloudflare_zone.site.id
  name    = trimsuffix(one(aws_acm_certificate.auth.domain_validation_options).resource_record_name, ".")
  type    = "CNAME"
  content = trimsuffix(one(aws_acm_certificate.auth.domain_validation_options).resource_record_value, ".")
  ttl     = 300
  proxied = false
}

resource "aws_acm_certificate_validation" "auth" {
  provider                = aws.edge
  certificate_arn         = aws_acm_certificate.auth.arn
  validation_record_fqdns = [cloudflare_dns_record.auth_validation.name]
}

# Cognito checks that the parent domain resolves on first deployment.
output "auth_certificate_arn" {
  value      = aws_acm_certificate_validation.auth.certificate_arn
  depends_on = [cloudflare_dns_record.site]
}

resource "cloudflare_dns_record" "auth" {
  zone_id = data.cloudflare_zone.site.id
  name    = local.auth_domain
  type    = "CNAME"
  content = var.auth_distribution
  ttl     = 300
  proxied = false
}
