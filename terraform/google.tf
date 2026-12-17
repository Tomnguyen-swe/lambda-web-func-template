variable "google_client_id" {
  type    = string
  default = ""
}

variable "google_client_secret" {
  type      = string
  sensitive = true
  default   = ""
}

locals {
  google_enabled = var.google_client_id != ""
  link_package   = "${path.module}/../link-google.zip"
}

resource "aws_iam_role" "link" {
  count              = local.google_enabled ? 1 : 0
  name_prefix        = "google-link-"
  assume_role_policy = aws_iam_role.web.assume_role_policy
}

resource "aws_lambda_function" "link" {
  count            = local.google_enabled ? 1 : 0
  function_name    = "${var.function_name}-link-google"
  role             = aws_iam_role.link[0].arn
  runtime          = "nodejs24.x"
  handler          = "link-google.handler"
  filename         = local.link_package
  source_code_hash = filebase64sha256(local.link_package)
  timeout          = 5
}

resource "aws_iam_role_policy" "link" {
  count = local.google_enabled ? 1 : 0
  role  = aws_iam_role.link[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["cognito-idp:AdminGetUser", "cognito-idp:AdminLinkProviderForUser"]
      Resource = aws_cognito_user_pool.app.arn
    }]
  })
}

resource "aws_lambda_permission" "link" {
  count         = local.google_enabled ? 1 : 0
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.link[0].function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.app.arn
}

resource "aws_cognito_identity_provider" "google" {
  count         = local.google_enabled ? 1 : 0
  user_pool_id  = aws_cognito_user_pool.app.id
  provider_name = "Google"
  provider_type = "Google"
  provider_details = {
    client_id        = var.google_client_id
    client_secret    = var.google_client_secret
    authorize_scopes = "openid email profile"
  }
  attribute_mapping = {
    email          = "email"
    email_verified = "email_verified"
    username       = "sub"
  }
  lifecycle {
    precondition {
      condition     = var.google_client_secret != ""
      error_message = "Set google_client_secret when enabling Google."
    }
  }
  depends_on = [aws_lambda_permission.link, aws_iam_role_policy.link]
}
