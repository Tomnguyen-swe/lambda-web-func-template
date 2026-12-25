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

variable "auth_distribution" {
  type = string
}

variable "optional_waf_rules" {
  type    = set(string)
  default = []
}
