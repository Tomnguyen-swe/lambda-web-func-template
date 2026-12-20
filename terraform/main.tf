variable "region" {
  type    = string
  default = "us-west-2"
}

variable "function_name" {
  type = string
}

variable "ai_worker_enabled" {
  description = "Enable SQS polling for the meow worker."
  type        = bool
  default     = true
}

locals {
  worker_environment = {
    UPSTASH_REDIS_REST_URL   = var.upstash_redis_rest_url
    UPSTASH_REDIS_REST_TOKEN = var.upstash_redis_rest_token
    CLOUDFLARE_API_TOKEN     = var.cloudflare_api_token
    CLOUDFLARE_ID            = var.cloudflare_id
    CLOUDFLARE_D1_DB_ID      = var.cloudflare_d1_db_id
  }
  package = "${path.module}/../prod.zip"
}

resource "aws_lambdaweb_function" "web" {
  depends_on = [aws_cloudwatch_log_group.app]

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
    environment_variables = merge(local.auth_environment, local.worker_environment, {
      AWS_LAMBDA_NODEJS_ENTRYPOINT = "src/index.js"
      METRICS_FUNCTION_NAME        = var.function_name
      AI_QUEUE_URL                 = module.ai_worker.queue_url
      APP_ORIGIN                   = var.app_origin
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
  auth_type            = "ApplicationManaged"
  auto_deployment_mode = "LatestRevision"

  depends_on = [aws_lambdaweb_function_revision.app]

  lifecycle {
    create_before_destroy = true
  }
}

# AI request queue and worker
module "ai_worker" {
  depends_on = [aws_cloudwatch_log_group.app]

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
  value = "https://${aws_lambdaweb_function_endpoint.dev.domain_name}"
}


check "login_origin" {
  assert {
    condition     = var.app_origin == "https://${aws_lambdaweb_function_endpoint.dev.domain_name}"
    error_message = "Set app_origin in terraform.tfvars to the new endpoint_url and apply again to update Cognito and the Lambda callback."
  }
}
