moved {
  from = aws_acm_certificate.site
  to   = module.dns.aws_acm_certificate.site
}

moved {
  from = cloudflare_dns_record.validation
  to   = module.dns.cloudflare_dns_record.validation
}

moved {
  from = aws_acm_certificate_validation.site
  to   = module.dns.aws_acm_certificate_validation.site
}

moved {
  from = cloudflare_dns_record.site
  to   = module.dns.cloudflare_dns_record.site
}

moved {
  from = aws_cloudfront_origin_access_control.web
  to   = module.dns.aws_cloudfront_origin_access_control.web
}

moved {
  from = aws_cloudfront_function.canonical
  to   = module.dns.aws_cloudfront_function.canonical
}

moved {
  from = aws_cloudfront_distribution.site
  to   = module.dns.aws_cloudfront_distribution.site
}

moved {
  from = aws_lambdaweb_resource_policy.edge
  to   = module.dns.aws_lambdaweb_resource_policy.edge
}

moved {
  from = aws_pricingplanmanager_subscription.site
  to   = module.dns.aws_pricingplanmanager_subscription.site
}

moved {
  from = aws_wafv2_web_acl.site
  to   = module.dns.aws_wafv2_web_acl.site
}
