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

# The revision needs this origin before the endpoint can route to it.
variable "app_origin" {
  type = string
}

locals {
  origins = [var.app_origin, "http://localhost:3000"]
  auth_environment = {
    COGNITO_DOMAIN        = "https://${aws_cognito_user_pool_domain.login.domain}.auth.${var.region}.amazoncognito.com"
    COGNITO_ISSUER        = "https://${aws_cognito_user_pool.app.endpoint}"
    COGNITO_CLIENT_ID     = aws_cognito_user_pool_client.web.id
    COGNITO_PROFILE_SCOPE = "true"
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
  supported_identity_providers         = concat(["COGNITO"], aws_cognito_identity_provider.google[*].provider_name)
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  callback_urls                        = [for origin in local.origins : "${origin}/api/v1/auth/callback"]
  logout_urls                          = [for origin in local.origins : "${origin}/"]
  prevent_user_existence_errors        = "ENABLED"
}

locals {
  form_radius = 12
}

resource "aws_cognito_managed_login_branding" "web" {
  user_pool_id = aws_cognito_user_pool.app.id
  client_id    = aws_cognito_user_pool_client.web.id

  asset {
    category   = "FORM_LOGO"
    color_mode = "LIGHT"
    extension  = "PNG"
    bytes      = filebase64("${path.module}/branding/catgpt.png")
  }

  asset {
    category   = "FAVICON_SVG"
    color_mode = "DYNAMIC"
    extension  = "SVG"
    bytes      = filebase64("${path.module}/branding/favicon.svg")
  }

  # Cognito colors use eight hexadecimal digits (RGBA).
  settings = jsonencode({
    categories = {
      auth = {
        authMethodOrder = [[
          { display = "INPUT", type = "USERNAME_PASSWORD" },
          { display = "BUTTON", type = "FEDERATED" }
        ]]
      }
      global = { colorSchemeMode = "LIGHT" }
    }
    componentClasses = {
      buttons  = { borderRadius = local.form_radius }
      dropDown = { borderRadius = local.form_radius }
      input    = { borderRadius = local.form_radius }
      link = {
        lightMode = {
          defaults = { textColor = "ae481eff" }
          hover    = { textColor = "833311ff" }
        }
      }
    }
    components = {
      alert   = { borderRadius = local.form_radius }
      favicon = { enabledTypes = ["SVG"] }
      pageBackground = {
        image     = { enabled = false }
        lightMode = { color = "fffcf7ff" }
      }
      form = {
        borderRadius = local.form_radius
        lightMode    = { backgroundColor = "ffffffff", borderColor = "e6d9c9ff" }
        logo = {
          enabled       = true
          formInclusion = "IN"
          location      = "CENTER"
          position      = "TOP"
        }
      }
      primaryButton = {
        lightMode = {
          defaults = { backgroundColor = "ae481eff", textColor = "ffffffff" }
          hover    = { backgroundColor = "933b18ff", textColor = "ffffffff" }
          active   = { backgroundColor = "793013ff", textColor = "ffffffff" }
        }
      }
    }
  })

  depends_on = [aws_cognito_user_pool_domain.login]
}

output "managed_login_url" {
  description = "Start managed login through the app to initialize PKCE."
  value       = "${var.app_origin}/"
}

output "auth_environment" {
  value = local.auth_environment
}
