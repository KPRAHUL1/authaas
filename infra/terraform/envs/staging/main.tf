# Staging environment. Usage (from this directory):
#   terraform init -backend-config="bucket=<state bucket from bootstrap>"
#   terraform plan -var-file=staging.tfvars -out=tfplan
#   terraform apply tfplan
# Nothing here is applied automatically; see docs/deployment.md.

terraform {
  required_version = ">= 1.9.0"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.80" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
  backend "s3" {
    key          = "authaas/staging/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

variable "region" { type = string }
variable "hosted_zone_name" { type = string }
variable "auth_domain" { type = string }
variable "portal_domain" { type = string }
variable "web_domain" { type = string }
variable "web_hosted_zone_name" {
  type    = string
  default = null
}
variable "ecr_repository_urls" { type = map(string) }
variable "initial_image_tag" { type = string }
variable "alarm_email" { type = string }
variable "mail_from" { type = string }
variable "sms_provider" {
  type    = string
  default = "disabled"
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "authaas", Environment = "staging", ManagedBy = "terraform" }
  }
}

module "environment" {
  source      = "../../modules/environment"
  environment = "staging"
  region      = var.region

  hosted_zone_name     = var.hosted_zone_name
  auth_domain          = var.auth_domain
  portal_domain        = var.portal_domain
  web_domain           = var.web_domain
  web_hosted_zone_name = var.web_hosted_zone_name
  ecr_repository_urls  = var.ecr_repository_urls
  initial_image_tag    = var.initial_image_tag
  alarm_email          = var.alarm_email
  mail_from            = var.mail_from
  sms_provider         = var.sms_provider

  vpc_cidr           = "10.20.0.0/16"
  az_count           = 2
  single_nat_gateway = true

  db_instance_class        = "db.t4g.small"
  db_allocated_storage_gb  = 20
  db_multi_az              = false
  db_backup_retention_days = 7
  db_deletion_protection   = false

  redis_node_type = "cache.t4g.micro"
  redis_replicas  = 0

  services = {
    api    = { cpu = 512, memory = 1024, desired = 1, min = 1, max = 3 }
    login  = { cpu = 256, memory = 512, desired = 1, min = 1, max = 2 }
    portal = { cpu = 256, memory = 512, desired = 1, min = 1, max = 2 }
    web    = { cpu = 256, memory = 512, desired = 1, min = 1, max = 2 }
  }
  log_retention_days = 30
}

output "deploy" {
  description = "Copy into the GitHub 'staging' environment variables (see docs/deployment.md)."
  value = {
    ECS_CLUSTER            = module.environment.cluster_name
    PRIVATE_SUBNET_IDS     = join(",", module.environment.private_subnet_ids)
    TASK_SECURITY_GROUP_ID = module.environment.task_security_group_id
    AUTH_URL               = module.environment.auth_url
    PORTAL_URL             = module.environment.portal_url
    WEB_URL                = module.environment.web_url
  }
}
