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

variable "google_client_id" {
  type    = string
  default = ""
}

variable "google_client_secret" {
  type      = string
  sensitive = true
  default   = ""
}

variable "optional_waf_rules" {
  description = "Extra WAF rules to enable only after confirming CloudFront plan support."
  type        = set(string)
  default     = []
  validation {
    condition = length(setsubtract(var.optional_waf_rules, [
      "limit-message-posts",
      "AWSManagedRulesCommonRuleSet",
      "AWSManagedRulesKnownBadInputsRuleSet",
      "AWSManagedRulesAmazonIpReputationList",
    ])) == 0
    error_message = "Choose supported optional rule names from docs/operations.md."
  }
}
