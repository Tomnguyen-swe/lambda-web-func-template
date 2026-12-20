variable "google_client_id" {
  type    = string
  default = ""
}

variable "google_client_secret" {
  type      = string
  sensitive = true
  default   = ""
}

variable "function_name" {
  type = string
}

variable "package_path" {
  type = string
}

variable "assume_role_policy" {
  type = string
}

variable "app_origin" {
  type = string
}

variable "auth_domain" {
  type = string
}

variable "auth_certificate_arn" {
  type = string
}

variable "log_group_names" {
  type = map(string)
}
