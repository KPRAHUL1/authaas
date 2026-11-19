# VPC with three tiers per AZ:
#   public    ALB and NAT gateways
#   private   ECS tasks (egress through NAT)
#   database  RDS and ElastiCache (no internet route)

terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.80" }
  }
}

variable "name" { type = string }
variable "cidr" { type = string }
variable "az_count" {
  type    = number
  default = 2
}
variable "single_nat_gateway" {
  description = "One NAT for all AZs (cheaper, staging) vs one per AZ (resilient, production)."
  type        = bool
}

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  azs = slice(data.aws_availability_zones.available.names, 0, var.az_count)
}

module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 5.16"

  name                         = var.name
  cidr                         = var.cidr
  azs                          = local.azs
  public_subnets               = [for i, _ in local.azs : cidrsubnet(var.cidr, 8, i)]
  private_subnets              = [for i, _ in local.azs : cidrsubnet(var.cidr, 8, i + 10)]
  database_subnets             = [for i, _ in local.azs : cidrsubnet(var.cidr, 8, i + 20)]
  create_database_subnet_group = true
  enable_nat_gateway           = true
  single_nat_gateway           = var.single_nat_gateway
  one_nat_gateway_per_az       = !var.single_nat_gateway
  enable_dns_hostnames         = true

  enable_flow_log                                 = true
  create_flow_log_cloudwatch_log_group            = true
  create_flow_log_cloudwatch_iam_role             = true
  flow_log_cloudwatch_log_group_retention_in_days = 30
}

output "vpc_id" { value = module.vpc.vpc_id }
output "public_subnet_ids" { value = module.vpc.public_subnets }
output "private_subnet_ids" { value = module.vpc.private_subnets }
output "database_subnet_group" { value = module.vpc.database_subnet_group_name }
output "database_subnet_ids" { value = module.vpc.database_subnets }
