variable "function_name" {
  type = string
}

variable "package_path" {
  type = string
}

variable "assume_role_policy" {
  type = string
}

variable "web_role_id" {
  type = string
}

variable "environment" {
  type      = map(string)
  sensitive = true
}

variable "ai_worker_enabled" {
  type = bool
}

locals {
  ai_timeout = 60
}

resource "aws_sqs_queue" "ai_dead_letter" {
  name                      = "${var.function_name}-ai-dlq"
  message_retention_seconds = 1209600
}

resource "aws_sqs_queue" "ai" {
  name                       = "${var.function_name}-ai"
  visibility_timeout_seconds = 6 * local.ai_timeout
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.ai_dead_letter.arn
    maxReceiveCount     = 5
  })
}

resource "aws_iam_role_policy" "ai_worker" {
  role = var.web_role_id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "sqs:SendMessage"
      Resource = aws_sqs_queue.ai.arn
    }]
  })
}

resource "aws_iam_role" "ai" {
  name_prefix        = "ai-worker-"
  assume_role_policy = var.assume_role_policy
}

resource "aws_iam_role_policy" "ai_consumer" {
  role = aws_iam_role.ai.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
      Resource = aws_sqs_queue.ai.arn
    }]
  })
}

resource "aws_iam_role_policy_attachment" "ai_logs" {
  role       = aws_iam_role.ai.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_lambda_function" "ai" {
  function_name    = "${var.function_name}-ai"
  role             = aws_iam_role.ai.arn
  runtime          = "nodejs24.x"
  handler          = "triggers/ai.handler"
  filename         = var.package_path
  source_code_hash = filebase64sha256(var.package_path)
  timeout          = local.ai_timeout
  environment {
    variables = var.environment
  }
  depends_on = [aws_iam_role_policy_attachment.ai_logs]
}

resource "aws_lambda_event_source_mapping" "ai" {
  event_source_arn = aws_sqs_queue.ai.arn
  function_name    = aws_lambda_function.ai.arn
  enabled          = var.ai_worker_enabled
  batch_size       = 1
  depends_on       = [aws_iam_role_policy.ai_consumer]
}

output "queue_url" {
  value      = aws_sqs_queue.ai.url
  depends_on = [aws_iam_role_policy.ai_worker]
}

output "function_name" {
  value = aws_lambda_function.ai.function_name
}

output "dead_letter_queue_name" {
  value = aws_sqs_queue.ai_dead_letter.name
}
