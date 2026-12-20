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
}

module "link_google" {
  depends_on = [module.monitoring.log_group_names]

  source             = "./modules/link_google"
  count              = local.google_enabled ? 1 : 0
  function_name      = var.function_name
  package_path       = "${path.module}/../link-google.zip"
  assume_role_policy = aws_iam_role.web.assume_role_policy
  user_pool_arn      = aws_cognito_user_pool.app.arn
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
  depends_on = [module.link_google]
}
