variable "region" {
  type    = string
  default = "us-west-2"
}

variable "function_name" {
  type    = string
  default = "catgpt-app"
}

variable "ai_worker_enabled" {
  description = "Enable SQS polling for the meow worker."
  type        = bool
  default     = true
}

locals {
  app_origin = "https://${module.dns.domain}"
  d1_environment = {
    CLOUDFLARE_API_TOKEN = var.cloudflare_api_token
    CLOUDFLARE_ID        = var.cloudflare_id
    CLOUDFLARE_D1_DB_ID  = var.cloudflare_d1_db_id
  }
  worker_environment = merge(local.d1_environment, {
    UPSTASH_REDIS_REST_URL   = var.upstash_redis_rest_url
    UPSTASH_REDIS_REST_TOKEN = var.upstash_redis_rest_token
  })
  package = "${path.module}/../prod.zip"
}

resource "aws_lambdaweb_function" "web" {
  depends_on = [module.monitoring.log_group_names]

  function_name = var.function_name
}

resource "aws_s3_bucket" "artifacts" {
  bucket_prefix = "express-web-"
}

resource "aws_s3_bucket_versioning" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_object" "package" {
  bucket      = aws_s3_bucket_versioning.artifacts.bucket
  key         = "prod.zip"
  source      = local.package
  source_hash = fileexists(local.package) ? filesha256(local.package) : null

  lifecycle {
    precondition {
      condition     = fileexists(local.package)
      error_message = "Run npm run build from the project root before planning."
    }
  }
}

resource "aws_iam_role" "web" {
  name_prefix = "express-web-"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.web.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_s3_bucket_policy" "lambda_read" {
  bucket = aws_s3_bucket.artifacts.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "AllowWebFunctionRevisionRead"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = ["s3:GetObject", "s3:GetObjectVersion"]
      Resource  = "${aws_s3_bucket.artifacts.arn}/prod.zip"
      Condition = {
        ArnLike = {
          "aws:SourceArn" = "${aws_lambdaweb_function.web.arn}/revision/*"
        }
      }
    }]
  })
}

resource "aws_lambdaweb_function_revision" "app" {
  function_name = aws_lambdaweb_function.web.function_name

  build_config {
    runtime_config {
      runtime = "nodejs24.x"
    }
    code_config {
      s3_object {
        bucket     = aws_s3_object.package.bucket
        key        = aws_s3_object.package.key
        version_id = aws_s3_object.package.version_id
      }
    }
  }

  service_config {
    execution_role_arn = aws_iam_role.web.arn
    environment_variables = merge(module.auth.auth_environment, local.worker_environment, {
      AWS_LAMBDA_NODEJS_ENTRYPOINT = "src/index.js"
      METRICS_FUNCTION_NAME        = var.function_name
      AI_QUEUE_URL                 = module.ai_worker.queue_url
      APP_ORIGIN                   = local.app_origin
      NODE_ENV                     = "production"
    })
  }

  depends_on = [aws_iam_role_policy_attachment.logs, aws_s3_bucket_policy.lambda_read]

  lifecycle {
    create_before_destroy = true
    replace_triggered_by  = [aws_s3_object.package.source_hash]
  }
}

resource "aws_lambdaweb_function_endpoint" "dev" {
  function_name        = aws_lambdaweb_function.web.function_name
  endpoint_name        = "${var.function_name}-dev"
  endpoint_type        = "HomeRegion"
  auth_type            = "IamAuth"
  auto_deployment_mode = "LatestRevision"

  depends_on = [aws_lambdaweb_function_revision.app]

  lifecycle {
    create_before_destroy = true
  }
}

# AI request queue and worker
module "messages_cleanup" {
  depends_on = [module.monitoring.log_group_names]

  source             = "./modules/messages_cleanup"
  function_name      = var.function_name
  package_path       = "${path.module}/../messages-cleanup.zip"
  assume_role_policy = aws_iam_role.web.assume_role_policy
  environment        = local.d1_environment
}

module "ai_worker" {
  depends_on = [module.monitoring.log_group_names]

  source             = "./modules/ai_worker"
  function_name      = var.function_name
  package_path       = "${path.module}/../ai.zip"
  assume_role_policy = aws_iam_role.web.assume_role_policy
  web_role_id        = aws_iam_role.web.id
  ai_worker_enabled  = var.ai_worker_enabled
  environment        = local.worker_environment
}

output "ai_queue_url" {
  value = module.ai_worker.queue_url
}

output "sqs_environment" {
  description = "Local environment variables for sending AI requests through SQS."
  value = {
    AI_QUEUE_URL = module.ai_worker.queue_url
    AWS_REGION   = var.region
  }
}

output "function_name" {
  value = aws_lambdaweb_function.web.function_name
}

output "endpoint_url" {
  description = "Public application URL and Cognito origin."
  value       = local.app_origin
}

output "origin_url" {
  description = "IAM-protected Lambda origin for CloudFront."
  value       = "https://${aws_lambdaweb_function_endpoint.dev.domain_name}"
}

module "dns" {
  source = "./modules/dns"

  providers = {
    aws        = aws
    aws.edge   = aws.edge
    cloudflare = cloudflare
  }

  optional_waf_rules   = var.optional_waf_rules
  auth_distribution    = module.auth.auth_distribution
  function_name        = var.function_name
  function_arn         = aws_lambdaweb_function.web.arn
  endpoint_arn         = aws_lambdaweb_function_endpoint.dev.arn
  endpoint_domain_name = aws_lambdaweb_function_endpoint.dev.domain_name
}

output "cloudfront_domain" {
  value = module.dns.cloudfront_domain
}

module "monitoring" {
  source = "./modules/monitoring"

  function_name  = var.function_name
  endpoint_name  = aws_lambdaweb_function_endpoint.dev.endpoint_name
  ai_name        = module.ai_worker.function_name
  ai_dlq_name    = module.ai_worker.dead_letter_queue_name
  google_enabled = module.auth.google_enabled
  google_name    = module.auth.google_name
}

# Adopt log groups that Lambda created before Terraform managed them.
import {
  for_each = module.monitoring.existing_log_groups
  to       = module.monitoring.aws_cloudwatch_log_group.app[each.key]
  id       = each.value
}

module "auth" {
  source = "./modules/auth"

  function_name        = var.function_name
  package_path         = "${path.module}/../link-google.zip"
  assume_role_policy   = aws_iam_role.web.assume_role_policy
  app_origin           = local.app_origin
  auth_domain          = module.dns.auth_domain
  auth_certificate_arn = module.dns.auth_certificate_arn
  log_group_names      = module.monitoring.log_group_names
  google_client_id     = var.google_client_id
  google_client_secret = var.google_client_secret
}

output "managed_login_url" {
  description = "Start managed login through the app to initialize PKCE."
  value       = "${local.app_origin}/api/v1/auth/login"
}

output "auth_environment" {
  value = module.auth.auth_environment
}
