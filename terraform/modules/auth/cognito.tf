resource "aws_cognito_user_pool" "app" {
  name                     = "sample-app"
  user_pool_tier           = "ESSENTIALS"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  dynamic "lambda_config" {
    # Iterating the whole module would depend on permissions that need this pool.
    for_each = local.google_enabled ? [1] : []
    content {
      pre_sign_up = module.link_google[0].arn
    }
  }

  username_configuration {
    case_sensitive = false
  }

  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  password_policy {
    minimum_length                   = 12
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 7
  }

  verification_message_template {
    default_email_option = "CONFIRM_WITH_CODE"
  }

  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }
}

locals {
  origins = [var.app_origin, "http://localhost:3000"]
  auth_environment = {
    COGNITO_DOMAIN         = "https://${var.auth_domain}"
    COGNITO_ISSUER         = "https://${aws_cognito_user_pool.app.endpoint}"
    COGNITO_CLIENT_ID      = aws_cognito_user_pool_client.web.id
    COGNITO_PROFILE_SCOPE  = "true"
    COGNITO_GOOGLE_ENABLED = tostring(local.google_enabled)
  }
}

resource "aws_cognito_user_pool_domain" "login" {
  domain                = "sample-app-${substr(sha256(aws_cognito_user_pool.app.id), 0, 16)}"
  user_pool_id          = aws_cognito_user_pool.app.id
  managed_login_version = 2
}

resource "aws_cognito_user_pool_client" "web" {
  name                                 = "sample-app-web"
  user_pool_id                         = aws_cognito_user_pool.app.id
  generate_secret                      = false
  explicit_auth_flows                  = ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH", "ALLOW_CUSTOM_AUTH"]
  supported_identity_providers         = concat(["COGNITO"], aws_cognito_identity_provider.google[*].provider_name)
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  callback_urls                        = [for origin in local.origins : "${origin}/api/v1/auth/callback"]
  logout_urls                          = [for origin in local.origins : "${origin}/"]
  prevent_user_existence_errors        = "ENABLED"
}

resource "aws_cognito_managed_login_branding" "web" {
  user_pool_id = aws_cognito_user_pool.app.id
  client_id    = aws_cognito_user_pool_client.web.id

  asset {
    category   = "PAGE_HEADER_LOGO"
    color_mode = "LIGHT"
    extension  = "PNG"
    bytes      = filebase64("${path.module}/branding/catgpt.png")
  }

  asset {
    category   = "PAGE_HEADER_LOGO"
    color_mode = "DARK"
    extension  = "PNG"
    bytes      = filebase64("${path.module}/branding/catgpt-dark.png")
  }

  asset {
    category   = "FAVICON_SVG"
    color_mode = "DYNAMIC"
    extension  = "SVG"
    bytes      = filebase64("${path.module}/branding/favicon.svg")
  }

  dynamic "asset" {
    for_each = local.login_backgrounds
    content {
      category   = "PAGE_BACKGROUND"
      color_mode = asset.key == "lightMode" ? "LIGHT" : "DARK"
      extension  = "SVG"
      bytes      = asset.value
    }
  }

  settings = jsonencode(local.login_settings)

  depends_on = [aws_cognito_user_pool_domain.login]
}

resource "aws_cognito_user_pool_domain" "auth" {
  domain                = var.auth_domain
  user_pool_id          = aws_cognito_user_pool.app.id
  certificate_arn       = var.auth_certificate_arn
  managed_login_version = 2
}
