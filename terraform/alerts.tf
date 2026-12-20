resource "aws_sns_topic" "cloudwatch_alerts" {
  name = "${var.function_name}-cloudwatch-alerts"
}

resource "aws_sns_topic_subscription" "keith" {
  topic_arn = aws_sns_topic.cloudwatch_alerts.arn
  protocol  = "email"
  endpoint  = "keith.chen.dev@gmail.com"
}

locals {
  alarm_targets = merge({
    web = {
      namespace   = "AWS/Lambda/Web"
      metric_name = "HTTPResponseStatusClass5XX"
      dimensions = {
        FunctionName = aws_lambdaweb_function.web.function_name
        EndpointName = aws_lambdaweb_function_endpoint.dev.endpoint_name
      }
    }
    ai = {
      namespace   = "AWS/Lambda"
      metric_name = "Errors"
      dimensions  = { FunctionName = module.ai_worker.function_name }
    }
    }, local.google_enabled ? {
    link-google = {
      namespace   = "AWS/Lambda"
      metric_name = "Errors"
      dimensions  = { FunctionName = module.link_google[0].function_name }
    }
  } : {})
}

resource "aws_cloudwatch_metric_alarm" "errors" {
  for_each = local.alarm_targets

  alarm_name          = "${var.function_name}-${each.key}-errors"
  namespace           = each.value.namespace
  metric_name         = each.value.metric_name
  dimensions          = each.value.dimensions
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.cloudwatch_alerts.arn]
}
