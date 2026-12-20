moved {
  from = aws_cognito_user_pool.app
  to   = module.auth.aws_cognito_user_pool.app
}

moved {
  from = aws_cognito_user_pool_domain.login
  to   = module.auth.aws_cognito_user_pool_domain.login
}

moved {
  from = aws_cognito_user_pool_client.web
  to   = module.auth.aws_cognito_user_pool_client.web
}

moved {
  from = aws_cognito_managed_login_branding.web
  to   = module.auth.aws_cognito_managed_login_branding.web
}

moved {
  from = aws_cognito_identity_provider.google
  to   = module.auth.aws_cognito_identity_provider.google
}

moved {
  from = module.link_google
  to   = module.auth.module.link_google
}

moved {
  from = module.dns.aws_cognito_user_pool_domain.auth
  to   = module.auth.aws_cognito_user_pool_domain.auth
}
