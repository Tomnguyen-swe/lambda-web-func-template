locals {
  hosts = toset([var.domain, "www.${var.domain}"])
}

data "cloudflare_zone" "site" {
  filter = { name = var.domain }
}

resource "aws_acm_certificate" "site" {
  provider                  = aws.edge
  domain_name               = var.domain
  subject_alternative_names = ["www.${var.domain}"]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "cloudflare_dns_record" "validation" {
  for_each = {
    for option in aws_acm_certificate.site.domain_validation_options : option.domain_name => option
  }
  zone_id = data.cloudflare_zone.site.id
  name    = trimsuffix(each.value.resource_record_name, ".")
  type    = "CNAME"
  content = trimsuffix(each.value.resource_record_value, ".")
  ttl     = 300
  proxied = false
}

resource "aws_acm_certificate_validation" "site" {
  provider                = aws.edge
  certificate_arn         = aws_acm_certificate.site.arn
  validation_record_fqdns = [for record in cloudflare_dns_record.validation : record.name]
}

resource "cloudflare_dns_record" "site" {
  for_each = local.hosts
  zone_id  = data.cloudflare_zone.site.id
  name     = each.value
  type     = "CNAME"
  content  = aws_cloudfront_distribution.site.domain_name
  ttl      = 300
  proxied  = false

  depends_on = [aws_lambdaweb_resource_policy.edge, aws_pricingplanmanager_subscription.site]
}

output "domain" {
  value = var.domain
}
