variable "environment" {
  description = "staging | production"
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production (development runs locally)."
  }
}

variable "region" { type = string }

# ─── DNS ─────────────────────────────────────────────────────────────────────

variable "hosted_zone_name" {
  description = "Existing Route 53 public hosted zone, e.g. example.com."
  type        = string
}

variable "auth_domain" {
  description = "Hosted login + OIDC issuer, e.g. auth.example.com. Also the WebAuthn RP ID: changing it invalidates every registered passkey."
  type        = string
}

variable "portal_domain" {
  description = "Developer portal, e.g. portal.example.com."
  type        = string
}

variable "web_domain" {
  description = "Public website + docs, e.g. example.com or www.example.com. Independent of auth_domain: it has its own certificate and may live in another hosted zone."
  type        = string
}

variable "web_hosted_zone_name" {
  description = "Route 53 public hosted zone of web_domain. Defaults to hosted_zone_name."
  type        = string
  default     = null
}

# ─── Images ──────────────────────────────────────────────────────────────────

variable "ecr_repository_urls" {
  description = "From the bootstrap stack output: { api, login, portal, web }."
  type        = map(string)
}

variable "initial_image_tag" {
  description = "Image tag for the first apply. Later rollouts are done by CI."
  type        = string
}

# ─── Sizing and protection ──────────────────────────────────────────────────

variable "vpc_cidr" { type = string }
variable "az_count" { type = number }
variable "single_nat_gateway" { type = bool }
variable "enable_vpc_endpoints" {
  description = "Provision private AWS interface/gateway endpoints (recommended in production)."
  type        = bool
  default     = false
}

variable "db_instance_class" { type = string }
variable "db_allocated_storage_gb" { type = number }
variable "db_multi_az" { type = bool }
variable "db_backup_retention_days" { type = number }
variable "db_deletion_protection" { type = bool }

variable "redis_node_type" { type = string }
variable "redis_replicas" {
  description = "Read replicas in addition to the primary. >= 1 enables automatic failover."
  type        = number
}

variable "services" {
  description = "Per-service task size and scaling bounds."
  type = map(object({
    cpu     = number
    memory  = number
    desired = number
    min     = number
    max     = number
  }))
}

variable "log_retention_days" { type = number }

variable "alarm_email" {
  description = "Receives CloudWatch alarm notifications (confirm the SNS subscription email)."
  type        = string
}

# ─── Application settings ───────────────────────────────────────────────────

variable "mail_from" {
  description = "Verified SES sender, e.g. AuthaaS <no-reply@example.com>."
  type        = string
}

variable "sms_provider" {
  description = "sns (requires an SNS SMS origination identity) or disabled."
  type        = string
  default     = "disabled"
}
