locals {
  log_groups = merge({
    web       = "/aws/lambda/web/${var.function_name}"
    web_local = "/aws/lambda/web/${var.function_name}.local"
    ai        = "/aws/lambda/${var.function_name}-ai"
    }, local.google_enabled ? {
    google = "/aws/lambda/${var.function_name}-link-google"
  } : {})
}

# Adopt only exact matches already created by Lambda on earlier deployments.
data "aws_cloudwatch_log_groups" "app" {
  for_each              = local.log_groups
  log_group_name_prefix = each.value
}

import {
  for_each = {
    for key, name in local.log_groups : key => name
    if contains(data.aws_cloudwatch_log_groups.app[key].log_group_names, name)
  }
  to = aws_cloudwatch_log_group.app[each.key]
  id = each.value
}

resource "aws_cloudwatch_log_group" "app" {
  for_each          = local.log_groups
  name              = each.value
  retention_in_days = 30
  skip_destroy      = true
}

resource "aws_budgets_budget" "cloudwatch" {
  name         = "${var.function_name}-cloudwatch-monthly"
  budget_type  = "COST"
  limit_amount = "1"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "Service"
    values = ["AmazonCloudWatch"]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [aws_sns_topic_subscription.keith.endpoint]
  }
}
