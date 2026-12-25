variable "function_name" {
  type = string
}

variable "package_path" {
  type = string
}

variable "assume_role_policy" {
  type = string
}

variable "environment" {
  type      = map(string)
  sensitive = true
}

resource "aws_iam_role" "worker" {
  name_prefix        = "messages-cleanup-"
  assume_role_policy = var.assume_role_policy
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.worker.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_lambda_function" "worker" {
  depends_on = [aws_iam_role_policy_attachment.logs]

  function_name    = "${var.function_name}-messages-cleanup"
  role             = aws_iam_role.worker.arn
  runtime          = "nodejs24.x"
  handler          = "triggers/messages-cleanup.handler"
  filename         = var.package_path
  source_code_hash = filebase64sha256(var.package_path)
  timeout          = 60

  environment {
    variables = var.environment
  }
}

resource "aws_cloudwatch_event_rule" "midnight" {
  name                = aws_lambda_function.worker.function_name
  description         = "Copy deleted chat timestamps to messages daily at midnight UTC"
  schedule_expression = "cron(0 0 * * ? *)"
}

resource "aws_lambda_permission" "midnight" {
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.worker.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.midnight.arn
}

resource "aws_cloudwatch_event_target" "worker" {
  depends_on = [aws_lambda_permission.midnight]

  rule = aws_cloudwatch_event_rule.midnight.name
  arn  = aws_lambda_function.worker.arn
}
