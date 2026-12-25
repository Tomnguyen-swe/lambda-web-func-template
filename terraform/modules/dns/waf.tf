resource "aws_wafv2_web_acl" "site" {
  provider = aws.edge
  name     = "${var.function_name}-edge"
  scope    = "CLOUDFRONT"

  lifecycle {
    postcondition {
      condition     = length(self.rule) <= 5
      error_message = "The CloudFront Free plan allows at most five WAF rule entries."
    }
  }

  default_action {
    allow {}
  }

  rule {
    name     = "limit-all"
    priority = 0

    action {
      block {}
    }

    statement {
      rate_based_statement {
        aggregate_key_type    = "IP"
        evaluation_window_sec = 300
        limit                 = 2000
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.function_name}-limit-all"
      sampled_requests_enabled   = false
    }
  }

  # Message generation costs more than a read. Exclude GET prefetches.
  dynamic "rule" {
    for_each = contains(var.optional_waf_rules, "limit-message-posts") ? [1] : []
    content {
      name     = "limit-message-posts"
      priority = 1

      action {
        block {}
      }

      statement {
        rate_based_statement {
          aggregate_key_type    = "IP"
          evaluation_window_sec = 300
          limit                 = 100

          scope_down_statement {
            and_statement {
              statement {
                byte_match_statement {
                  field_to_match {
                    method {}
                  }
                  positional_constraint = "EXACTLY"
                  search_string         = "POST"
                  text_transformation {
                    priority = 0
                    type     = "NONE"
                  }
                }
              }
              statement {
                byte_match_statement {
                  field_to_match {
                    uri_path {}
                  }
                  positional_constraint = "STARTS_WITH"
                  search_string         = "/api/v1/messages"
                  text_transformation {
                    priority = 0
                    type     = "NORMALIZE_PATH"
                  }
                  text_transformation {
                    priority = 1
                    type     = "LOWERCASE"
                  }
                }
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${var.function_name}-limit-message-posts"
        sampled_requests_enabled   = false
      }
    }
  }

  # Observe matches before enabling enforcement on user-generated chat content.
  dynamic "rule" {
    for_each = { for name, priority in {
      AWSManagedRulesCommonRuleSet          = 2
      AWSManagedRulesKnownBadInputsRuleSet  = 3
      AWSManagedRulesAmazonIpReputationList = 4
    } : name => priority if contains(var.optional_waf_rules, name) }
    content {
      name     = rule.key
      priority = rule.value

      override_action {
        count {}
      }

      statement {
        managed_rule_group_statement {
          name        = rule.key
          vendor_name = "AWS"
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${var.function_name}-${rule.key}"
        sampled_requests_enabled   = false
      }
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${var.function_name}-edge"
    sampled_requests_enabled   = false
  }
}
