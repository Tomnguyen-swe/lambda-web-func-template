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
        FunctionName = var.function_name
        EndpointName = var.endpoint_name
      }
    }
    messages-cleanup = {
      namespace   = "AWS/Lambda"
      metric_name = "Errors"
      dimensions  = { FunctionName = "${var.function_name}-messages-cleanup" }
    }
    ai = {
      threshold   = 5
      namespace   = "AWS/Lambda"
      metric_name = "Errors"
      dimensions  = { FunctionName = var.ai_name }
    }
    }, var.google_enabled ? {
    link-google = {
      namespace   = "AWS/Lambda"
      metric_name = "Errors"
      dimensions  = { FunctionName = var.google_name }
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
  threshold           = try(each.value.threshold, 1)
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.cloudwatch_alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "ai_dlq" {
  alarm_name          = "${var.function_name}-ai-dlq-visible"
  alarm_description   = "AI jobs are waiting in ${var.ai_dlq_name}. Inspect the failed jobs and worker logs before redriving."
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = var.ai_dlq_name }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.cloudwatch_alerts.arn]
}
