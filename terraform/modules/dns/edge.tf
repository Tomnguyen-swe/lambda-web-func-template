resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "${var.function_name}-web"
  origin_access_control_origin_type = "lambda"
  signing_behavior                  = "always-amz-auth"
  signing_protocol                  = "sigv4"
}

# Keep cookies, CSRF checks and Cognito callbacks on one canonical origin.
resource "aws_cloudfront_function" "canonical" {
  name    = "${var.function_name}-canonical"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    function handler(event) {
      var request = event.request;
      if (request.headers.host.value === "${var.domain}") return request;
      var query = [];
      for (var key in request.querystring) {
        var param = request.querystring[key];
        (param.multiValue || [param]).forEach(function(item) {
          query.push(key + "=" + item.value);
        });
      }
      return {
        statusCode: 308,
        headers: {location: {value: "https://${var.domain}" + request.uri +
          (query.length ? "?" + query.join("&") : "")}}
      };
    }
  JS
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "web" {
  name = "Managed-AllViewerExceptHostHeader"
}

# The Free plan supports managed policies and CloudFront Functions.
data "aws_cloudfront_cache_policy" "public_assets" {
  name = "Managed-CachingOptimized"
}

# CloudFront skips viewer-response functions for origin errors (HTTP >= 400).
resource "aws_cloudfront_function" "sanitize" {
  name    = "${var.function_name}-sanitize"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    function handler(event) {
      var headers = event.response.headers;
      delete headers["lambda-web-logstream"];
      delete headers["lambda-web-request-id"];
      return event.response;
    }
  JS
}

resource "aws_cloudfront_distribution" "site" {
  enabled         = true
  is_ipv6_enabled = true
  aliases         = local.hosts
  web_acl_id      = aws_wafv2_web_acl.site.arn
  comment         = var.domain

  origin {
    origin_id                = "web"
    domain_name              = var.endpoint_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
      origin_read_timeout    = 60
    }
  }

  default_cache_behavior {
    target_origin_id         = "web"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.web.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.canonical.arn
    }

    function_association {
      event_type   = "viewer-response"
      function_arn = aws_cloudfront_function.sanitize.arn
    }
  }

  ordered_cache_behavior {
    path_pattern           = "/public/*"
    target_origin_id       = "web"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.public_assets.id
    compress               = true

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.canonical.arn
    }

    function_association {
      event_type   = "viewer-response"
      function_arn = aws_cloudfront_function.sanitize.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.site.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

resource "aws_lambdaweb_resource_policy" "edge" {
  resource_arn = var.function_arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "lambda:InvokeWebFunctionEndpoint"
      Resource  = var.endpoint_arn
      Condition = {
        StringEquals = { "aws:SourceArn" = aws_cloudfront_distribution.site.arn }
      }
    }]
  })
}

resource "aws_pricingplanmanager_subscription" "site" {
  provider      = aws.edge
  plan_family   = "CloudFront"
  plan_tier     = "FREE"
  approval_mode = "IMMEDIATE"
  resource_arns = [aws_cloudfront_distribution.site.arn, aws_wafv2_web_acl.site.arn]
}

output "cloudfront_domain" {
  value = aws_cloudfront_distribution.site.domain_name
}
