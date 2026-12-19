variable "name" {
  type    = string
  default = "{{name}}"
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "aws_profile" {
  description = "AWS CLI profile to deploy with (null uses the default credential chain)."
  type        = string
  default     = null
}

variable "auth_provider" {
  description = "api-key or oidc. 'none' is deliberately not allowed on a public Function URL."
  type        = string
  default     = "oidc"
  validation {
    condition     = contains(["api-key", "oidc"], var.auth_provider)
    error_message = "auth_provider must be api-key or oidc."
  }
}

variable "api_keys" {
  description = "Comma-separated keys when auth_provider = api-key."
  type        = string
  default     = ""
  sensitive   = true
}

variable "api_keys_json" {
  description = "JSON array of {key, subject?, scopes?} when auth_provider = api-key; one identity per key."
  type        = string
  default     = ""
  sensitive   = true
}

variable "oidc_issuer" {
  type    = string
  default = ""
}

variable "oidc_audience" {
  type    = string
  default = ""
}

variable "oidc_jwks_uri" {
  type    = string
  default = ""
}

variable "allowed_origins" {
  description = "Comma-separated browser origins allowed to call the server."
  type        = string
  default     = ""
}

variable "audit_policy" {
  description = "What to do with an egress tool call after a sensitive read in the same session: flag, deny or off."
  type        = string
  default     = "flag"
  validation {
    condition     = contains(["flag", "deny", "off"], var.audit_policy)
    error_message = "audit_policy must be flag, deny or off."
  }
}

variable "log_retention_days" {
  type    = number
  default = 7
}

variable "monthly_budget_usd" {
  description = "Budget alarm threshold. Set budget_email to enable."
  type        = number
  default     = 5
}

variable "budget_email" {
  type    = string
  default = ""
}

variable "create_cognito" {
  description = "Create a Cognito pool for testing the OIDC path (costs money while it exists)."
  type        = bool
  default     = false
}
