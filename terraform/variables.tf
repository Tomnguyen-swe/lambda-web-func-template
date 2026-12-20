variable "upstash_redis_rest_url" {
  type = string
}

variable "upstash_redis_rest_token" {
  type      = string
  sensitive = true
}

variable "cloudflare_api_token" {
  type      = string
  sensitive = true
}

variable "cloudflare_id" {
  type = string
}

variable "cloudflare_d1_db_id" {
  type = string
}

variable "cloudflare_terraform_token" {
  description = "Cloudflare Zone Read and DNS Edit for catgpt.stream only."
  type        = string
  sensitive   = true
  ephemeral   = true
}
