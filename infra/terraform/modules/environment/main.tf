# A complete AuthaaS environment (staging or production). See docs/deployment.md.

terraform {
  required_version = ">= 1.9.0"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.80" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
}

data "aws_caller_identity" "current" {}

locals {
  name       = "authaas-${var.environment}"
  account_id = data.aws_caller_identity.current.account_id
  issuer     = "https://${var.auth_domain}/oidc"
}

module "network" {
  source               = "../network"
  name                 = local.name
  cidr                 = var.vpc_cidr
  az_count             = var.az_count
  single_nat_gateway   = var.single_nat_gateway
  enable_vpc_endpoints = var.enable_vpc_endpoints
}

# ─── KMS ─────────────────────────────────────────────────────────────────────

data "aws_iam_policy_document" "data_key" {
  statement {
    sid       = "AccountAdmin"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${local.account_id}:root"]
    }
  }
  statement {
    sid       = "CloudWatchAlarmsToEncryptedSns"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
  }
  statement {
    sid       = "CloudWatchLogs"
    actions   = ["kms:Encrypt*", "kms:Decrypt*", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:Describe*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["logs.${var.region}.amazonaws.com"]
    }
    condition {
      test     = "ArnLike"
      variable = "kms:EncryptionContext:aws:logs:arn"
      values = [
        "arn:aws:logs:${var.region}:${local.account_id}:log-group:/authaas/${var.environment}/*",
        "arn:aws:logs:${var.region}:${local.account_id}:log-group:aws-waf-logs-${local.name}*",
      ]
    }
  }
}

# Encrypts data at rest: RDS, ElastiCache, Secrets Manager, CloudWatch Logs.
resource "aws_kms_key" "data" {
  description         = "${local.name} data at rest"
  enable_key_rotation = true
  policy              = data.aws_iam_policy_document.data_key.json
}

resource "aws_kms_alias" "data" {
  name          = "alias/${local.name}-data"
  target_key_id = aws_kms_key.data.key_id
}

# Wraps the OIDC token-signing private keys. Only the API task role may use it.
resource "aws_kms_key" "signing" {
  description         = "${local.name} token-signing key envelope"
  enable_key_rotation = true
}

resource "aws_kms_alias" "signing" {
  name          = "alias/${local.name}-signing"
  target_key_id = aws_kms_key.signing.key_id
}

# ─── Security groups ─────────────────────────────────────────────────────────

resource "aws_security_group" "alb" {
  name        = "${local.name}-alb"
  description = "Public HTTPS"
  vpc_id      = module.network.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "alb_https" {
  security_group_id = aws_security_group.alb.id
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "alb_http" {
  description       = "Redirected to HTTPS"
  security_group_id = aws_security_group.alb.id
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 80
  to_port           = 80
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "alb_to_tasks" {
  for_each                     = toset(["3000", "4000", "8080"])
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.tasks.id
  from_port                    = tonumber(each.key)
  to_port                      = tonumber(each.key)
  ip_protocol                  = "tcp"
}

resource "aws_security_group" "tasks" {
  name        = "${local.name}-tasks"
  description = "ECS tasks"
  vpc_id      = module.network.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "tasks_from_alb" {
  for_each                     = toset(["3000", "4000", "8080"])
  security_group_id            = aws_security_group.tasks.id
  referenced_security_group_id = aws_security_group.alb.id
  from_port                    = tonumber(each.key)
  to_port                      = tonumber(each.key)
  ip_protocol                  = "tcp"
}

# Service Connect: portal -> api:4000.
resource "aws_vpc_security_group_ingress_rule" "tasks_from_tasks" {
  security_group_id            = aws_security_group.tasks.id
  referenced_security_group_id = aws_security_group.tasks.id
  from_port                    = 4000
  to_port                      = 4000
  ip_protocol                  = "tcp"
}

# Accepted: tasks reach AWS APIs, ECR, SES and the public issuer through NAT.
# Tighten with VPC interface endpoints + prefix lists if required.
#trivy:ignore:AWS-0104
resource "aws_vpc_security_group_egress_rule" "tasks_all" {
  description       = "AWS APIs, ECR, SES, data stores"
  security_group_id = aws_security_group.tasks.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

resource "aws_security_group" "data" {
  name        = "${local.name}-data"
  description = "RDS and ElastiCache, reachable only from ECS tasks"
  vpc_id      = module.network.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "postgres" {
  security_group_id            = aws_security_group.data.id
  referenced_security_group_id = aws_security_group.tasks.id
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "redis" {
  security_group_id            = aws_security_group.data.id
  referenced_security_group_id = aws_security_group.tasks.id
  from_port                    = 6379
  to_port                      = 6379
  ip_protocol                  = "tcp"
}

# ─── PostgreSQL (RDS) ────────────────────────────────────────────────────────

resource "random_password" "db" {
  length  = 40
  special = false
}

resource "aws_db_parameter_group" "postgres" {
  name   = "${local.name}-pg16"
  family = "postgres16"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "500"
  }
}

resource "aws_db_instance" "postgres" {
  identifier                      = local.name
  engine                          = "postgres"
  engine_version                  = "16.4"
  instance_class                  = var.db_instance_class
  allocated_storage               = var.db_allocated_storage_gb
  max_allocated_storage           = var.db_allocated_storage_gb * 4
  storage_type                    = "gp3"
  storage_encrypted               = true
  kms_key_id                      = aws_kms_key.data.arn
  db_name                         = "authaas"
  username                        = "authaas"
  password                        = random_password.db.result
  db_subnet_group_name            = module.network.database_subnet_group
  vpc_security_group_ids          = [aws_security_group.data.id]
  parameter_group_name            = aws_db_parameter_group.postgres.name
  multi_az                        = var.db_multi_az
  backup_retention_period         = var.db_backup_retention_days
  backup_window                   = "03:00-04:00"
  maintenance_window              = "sun:04:30-sun:05:30"
  copy_tags_to_snapshot           = true
  deletion_protection             = var.db_deletion_protection
  skip_final_snapshot             = false
  final_snapshot_identifier       = "${local.name}-final"
  auto_minor_version_upgrade      = true
  performance_insights_enabled    = true
  performance_insights_kms_key_id = aws_kms_key.data.arn
  enabled_cloudwatch_logs_exports = ["postgresql"]
}

# ─── Redis (ElastiCache) ─────────────────────────────────────────────────────

resource "random_password" "redis" {
  length  = 48
  special = false
}

resource "aws_elasticache_subnet_group" "redis" {
  name       = "${local.name}-redis"
  subnet_ids = module.network.database_subnet_ids
}

resource "aws_elasticache_replication_group" "redis" {
  replication_group_id       = local.name
  description                = "AuthaaS rate limits, challenges and one-time codes"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = var.redis_node_type
  num_cache_clusters         = 1 + var.redis_replicas
  automatic_failover_enabled = var.redis_replicas > 0
  multi_az_enabled           = var.redis_replicas > 0
  port                       = 6379
  subnet_group_name          = aws_elasticache_subnet_group.redis.name
  security_group_ids         = [aws_security_group.data.id]
  at_rest_encryption_enabled = true
  kms_key_id                 = aws_kms_key.data.arn
  transit_encryption_enabled = true
  auth_token                 = random_password.redis.result
  snapshot_retention_limit   = 3
  apply_immediately          = false
}

# ─── Secrets Manager ─────────────────────────────────────────────────────────
# Generated secrets live in Terraform state: keep the state bucket private and encrypted.

resource "random_password" "app" {
  for_each = toset(["cookie_key", "pairwise", "portal_client", "portal_session"])
  length   = 48
  special  = false
}

resource "aws_secretsmanager_secret" "app" {
  name       = "authaas/${var.environment}/app"
  kms_key_id = aws_kms_key.data.arn
}

resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    DATABASE_URL          = "postgresql://authaas:${random_password.db.result}@${aws_db_instance.postgres.address}:5432/authaas?sslmode=require"
    REDIS_URL             = "rediss://:${random_password.redis.result}@${aws_elasticache_replication_group.redis.primary_endpoint_address}:6379"
    COOKIE_KEYS           = random_password.app["cookie_key"].result
    PAIRWISE_SECRET       = random_password.app["pairwise"].result
    PORTAL_CLIENT_SECRET  = random_password.app["portal_client"].result
    PORTAL_SESSION_SECRET = random_password.app["portal_session"].result
  })
  lifecycle {
    # PAIRWISE_SECRET must never change (it would change every tenant's `sub`);
    # rotate the other values deliberately, see docs/runbooks/secret-rotation.md.
    ignore_changes = [secret_string]
  }
}

# SES SMTP credentials are created out-of-band; set the value with the AWS CLI.
resource "aws_secretsmanager_secret" "smtp" {
  name       = "authaas/${var.environment}/smtp"
  kms_key_id = aws_kms_key.data.arn
}

resource "aws_secretsmanager_secret_version" "smtp_placeholder" {
  secret_id     = aws_secretsmanager_secret.smtp.id
  secret_string = jsonencode({ SMTP_URL = "smtp://set-me:set-me@email-smtp.${var.region}.amazonaws.com:587" })
  lifecycle { ignore_changes = [secret_string] }
}
