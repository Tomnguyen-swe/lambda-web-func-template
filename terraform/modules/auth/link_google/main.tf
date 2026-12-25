variable "function_name" {
  type = string
}

variable "package_path" {
  type = string
}

variable "assume_role_policy" {
  type = string
}

variable "user_pool_arn" {
  type = string
}

resource "aws_iam_role" "link" {
  name_prefix        = "google-link-"
  assume_role_policy = var.assume_role_policy
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.link.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_lambda_function" "link" {
  depends_on = [aws_iam_role_policy_attachment.logs]

  function_name    = "${var.function_name}-link-google"
  role             = aws_iam_role.link.arn
  runtime          = "nodejs24.x"
  handler          = "triggers/link-google.handler"
  filename         = var.package_path
  source_code_hash = filebase64sha256(var.package_path)
  timeout          = 10
}

resource "aws_iam_role_policy" "link" {
  role = aws_iam_role.link.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["cognito-idp:AdminGetUser", "cognito-idp:AdminLinkProviderForUser"]
      Resource = var.user_pool_arn
    }]
  })
}

resource "aws_lambda_permission" "link" {
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.link.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = var.user_pool_arn
}

# Keep this output independent of permissions that require the user pool ARN.
output "arn" {
  value = aws_lambda_function.link.arn
}

output "function_name" {
  value = aws_lambda_function.link.function_name
}
