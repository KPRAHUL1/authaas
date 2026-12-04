# Production environment. Usage (from this directory):
#   terraform init -backend-config="bucket=<state bucket from bootstrap>"
#   terraform plan -var-file=production.tfvars -out=tfplan
#   terraform apply tfplan
# Nothing here is applied automatically; see docs/deployment.md.

terraform {
  required_version = ">= 1.9.0"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.80" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
  backend "s3" {
    key          = "authaas/production/terraform.tfstate"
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
    tags = { Project = "authaas", Environment = "production", ManagedBy = "terraform" }
  }
}

module "environment" {
  source      = "../../modules/environment"
  environment = "production"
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

  vpc_cidr             = "10.30.0.0/16"
  az_count             = 3
  single_nat_gateway   = false
  enable_vpc_endpoints = true

  db_instance_class        = "db.r6g.large"
  db_allocated_storage_gb  = 100
  db_multi_az              = true
  db_backup_retention_days = 30
  db_deletion_protection   = true

  redis_node_type = "cache.r6g.large"
  redis_replicas  = 1

  services = {
    api    = { cpu = 1024, memory = 2048, desired = 3, min = 3, max = 12 }
    login  = { cpu = 512, memory = 1024, desired = 2, min = 2, max = 6 }
    portal = { cpu = 512, memory = 1024, desired = 2, min = 2, max = 6 }
    web    = { cpu = 256, memory = 512, desired = 2, min = 2, max = 4 }
  }
  log_retention_days = 365
}

output "deploy" {
  description = "Copy into the GitHub 'production' environment variables (see docs/deployment.md)."
  value = {
    ECS_CLUSTER            = module.environment.cluster_name
    PRIVATE_SUBNET_IDS     = join(",", module.environment.private_subnet_ids)
    TASK_SECURITY_GROUP_ID = module.environment.task_security_group_id
    AUTH_URL               = module.environment.auth_url
    PORTAL_URL             = module.environment.portal_url
    WEB_URL                = module.environment.web_url
  }
}
