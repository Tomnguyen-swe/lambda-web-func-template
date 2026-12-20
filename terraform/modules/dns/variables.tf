variable "domain" {
  type    = string
  default = "catgpt.stream"
}

variable "function_name" {
  type = string
}

variable "function_arn" {
  type = string
}

variable "endpoint_arn" {
  type = string
}

variable "endpoint_domain_name" {
  type = string
}

variable "user_pool_id" {
  type = string
}
