# ECS Fargate cluster, IAM, and the four services. Database migrations run as a one-off
# task (same image as the API) before each rollout; see .github/workflows/deploy.yml.

resource "aws_ecs_cluster" "this" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_service_discovery_http_namespace" "this" {
  name = "${local.name}.internal"
}

# ─── IAM ─────────────────────────────────────────────────────────────────────

data "aws_iam_policy_document" "ecs_tasks_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# Used by ECS itself: pull images, write logs, inject secrets.
resource "aws_iam_role" "execution" {
  name               = "${local.name}-task-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_trust.json
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "execution_secrets" {
  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.app.arn, aws_secretsmanager_secret.smtp.arn]
  }
  statement {
    actions   = ["kms:Decrypt"]
    resources = [aws_kms_key.data.arn]
  }
}

resource "aws_iam_role_policy" "execution_secrets" {
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution_secrets.json
}

# Runtime identity of the API: only it can use the signing-key KMS key.
resource "aws_iam_role" "api" {
  name               = "${local.name}-api"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_trust.json
}

data "aws_iam_policy_document" "api" {
  statement {
    actions   = ["kms:Encrypt", "kms:Decrypt"]
    resources = [aws_kms_key.signing.arn]
  }
  dynamic "statement" {
    for_each = var.sms_provider == "sns" ? [1] : []
    content {
      actions   = ["sns:Publish"]
      resources = ["*"]
    }
  }
}

resource "aws_iam_role_policy" "api" {
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api.json
}

# Login, portal and the public website need no AWS permissions at runtime.
resource "aws_iam_role" "web" {
  name               = "${local.name}-web"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_trust.json
}

# ─── Configuration ──────────────────────────────────────────────────────────

locals {
  secret = { for k in ["DATABASE_URL", "REDIS_URL", "COOKIE_KEYS", "PAIRWISE_SECRET", "PORTAL_CLIENT_SECRET", "PORTAL_SESSION_SECRET"] :
    k => "${aws_secretsmanager_secret.app.arn}:${k}::"
  }
  smtp_secret = "${aws_secretsmanager_secret.smtp.arn}:SMTP_URL::"

  api_environment = {
    NODE_ENV                = var.environment
    LOG_LEVEL               = "info"
    API_PORT                = "4000"
    TRUST_PROXY             = "1"
    AUTH_ORIGIN             = "https://${var.auth_domain}"
    OIDC_ISSUER             = local.issuer
    WEBAUTHN_RP_ID          = var.auth_domain
    WEBAUTHN_RP_NAME        = "Authora"
    MANAGEMENT_API_AUDIENCE = "urn:authaas:management"
    MAIL_FROM               = var.mail_from
    SMS_PROVIDER            = var.sms_provider
    KEY_ENCRYPTION_PROVIDER = "kms"
    KMS_KEY_ID              = aws_kms_key.signing.arn
    PORTAL_ORIGIN           = "https://${var.portal_domain}"
    PORTAL_CLIENT_ID        = "authaas-portal"
  }
  api_secrets = {
    DATABASE_URL    = local.secret.DATABASE_URL
    REDIS_URL       = local.secret.REDIS_URL
    COOKIE_KEYS     = local.secret.COOKIE_KEYS
    PAIRWISE_SECRET = local.secret.PAIRWISE_SECRET
    SMTP_URL        = local.smtp_secret
  }

  common_service = {
    environment               = var.environment
    cluster_arn               = aws_ecs_cluster.this.arn
    cluster_name              = aws_ecs_cluster.this.name
    subnet_ids                = module.network.private_subnet_ids
    security_group_ids        = [aws_security_group.tasks.id]
    execution_role_arn        = aws_iam_role.execution.arn
    service_connect_namespace = aws_service_discovery_http_namespace.this.arn
    log_retention_days        = var.log_retention_days
    log_kms_key_arn           = aws_kms_key.data.arn
  }
}

# ─── Services ────────────────────────────────────────────────────────────────

module "api" {
  source                    = "../ecs-service"
  name                      = "api"
  image                     = "${var.ecr_repository_urls["api"]}:${var.initial_image_tag}"
  container_port            = 4000
  cpu                       = var.services["api"].cpu
  memory                    = var.services["api"].memory
  desired_count             = var.services["api"].desired
  min_count                 = var.services["api"].min
  max_count                 = var.services["api"].max
  task_role_arn             = aws_iam_role.api.arn
  target_group_arn          = aws_lb_target_group.this["api"].arn
  service_connect_server    = true
  health_check_command      = ["CMD-SHELL", "wget -qO- http://127.0.0.1:4000/health/live || exit 1"]
  environment_variables     = local.api_environment
  secrets                   = local.api_secrets
  environment               = local.common_service.environment
  cluster_arn               = local.common_service.cluster_arn
  cluster_name              = local.common_service.cluster_name
  subnet_ids                = local.common_service.subnet_ids
  security_group_ids        = local.common_service.security_group_ids
  execution_role_arn        = local.common_service.execution_role_arn
  service_connect_namespace = local.common_service.service_connect_namespace
  log_retention_days        = local.common_service.log_retention_days
  log_kms_key_arn           = local.common_service.log_kms_key_arn
}

module "login" {
  source                    = "../ecs-service"
  name                      = "login"
  image                     = "${var.ecr_repository_urls["login"]}:${var.initial_image_tag}"
  container_port            = 8080
  cpu                       = var.services["login"].cpu
  memory                    = var.services["login"].memory
  desired_count             = var.services["login"].desired
  min_count                 = var.services["login"].min
  max_count                 = var.services["login"].max
  task_role_arn             = aws_iam_role.web.arn
  target_group_arn          = aws_lb_target_group.this["login"].arn
  health_check_command      = ["CMD-SHELL", "wget -qO- http://127.0.0.1:8080/healthz || exit 1"]
  environment               = local.common_service.environment
  cluster_arn               = local.common_service.cluster_arn
  cluster_name              = local.common_service.cluster_name
  subnet_ids                = local.common_service.subnet_ids
  security_group_ids        = local.common_service.security_group_ids
  execution_role_arn        = local.common_service.execution_role_arn
  service_connect_namespace = local.common_service.service_connect_namespace
  log_retention_days        = local.common_service.log_retention_days
  log_kms_key_arn           = local.common_service.log_kms_key_arn
}

module "portal" {
  source         = "../ecs-service"
  name           = "portal"
  image          = "${var.ecr_repository_urls["portal"]}:${var.initial_image_tag}"
  container_port = 3000
  cpu            = var.services["portal"].cpu
  memory         = var.services["portal"].memory
  desired_count  = var.services["portal"].desired
  min_count      = var.services["portal"].min
  max_count      = var.services["portal"].max
  task_role_arn  = aws_iam_role.web.arn
  # Next.js writes its cache under .next at runtime.
  read_only_root_filesystem = false
  target_group_arn          = aws_lb_target_group.this["portal"].arn
  environment_variables = {
    OIDC_ISSUER      = local.issuer
    PORTAL_ORIGIN    = "https://${var.portal_domain}"
    PORTAL_CLIENT_ID = "authaas-portal"
    API_INTERNAL_URL = "http://api:4000"
    DOCS_URL         = "https://${var.web_domain}/docs"
  }
  secrets = {
    PORTAL_CLIENT_SECRET  = local.secret.PORTAL_CLIENT_SECRET
    PORTAL_SESSION_SECRET = local.secret.PORTAL_SESSION_SECRET
  }
  environment               = local.common_service.environment
  cluster_arn               = local.common_service.cluster_arn
  cluster_name              = local.common_service.cluster_name
  subnet_ids                = local.common_service.subnet_ids
  security_group_ids        = local.common_service.security_group_ids
  execution_role_arn        = local.common_service.execution_role_arn
  service_connect_namespace = local.common_service.service_connect_namespace
  log_retention_days        = local.common_service.log_retention_days
  log_kms_key_arn           = local.common_service.log_kms_key_arn
}

# Public website + docs: static files served by nginx. The image is built per environment
# (URLs are baked in at build time) and tagged <git sha>-<environment>.
module "web" {
  source                    = "../ecs-service"
  name                      = "web"
  image                     = "${var.ecr_repository_urls["web"]}:${var.initial_image_tag}-${var.environment}"
  container_port            = 8080
  cpu                       = var.services["web"].cpu
  memory                    = var.services["web"].memory
  desired_count             = var.services["web"].desired
  min_count                 = var.services["web"].min
  max_count                 = var.services["web"].max
  task_role_arn             = aws_iam_role.web.arn
  target_group_arn          = aws_lb_target_group.this["web"].arn
  health_check_command      = ["CMD-SHELL", "wget -qO- http://127.0.0.1:8080/healthz || exit 1"]
  environment               = local.common_service.environment
  cluster_arn               = local.common_service.cluster_arn
  cluster_name              = local.common_service.cluster_name
  subnet_ids                = local.common_service.subnet_ids
  security_group_ids        = local.common_service.security_group_ids
  execution_role_arn        = local.common_service.execution_role_arn
  service_connect_namespace = local.common_service.service_connect_namespace
  log_retention_days        = local.common_service.log_retention_days
  log_kms_key_arn           = local.common_service.log_kms_key_arn
}

# ─── Migrations (one-off task) ──────────────────────────────────────────────

resource "aws_cloudwatch_log_group" "migrate" {
  name              = "/authaas/${var.environment}/migrate"
  retention_in_days = var.log_retention_days
  kms_key_id        = aws_kms_key.data.arn
}

resource "aws_ecs_task_definition" "migrate" {
  family                   = "${local.name}-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.api.arn
  container_definitions = jsonencode([{
    name      = "migrate"
    image     = "${var.ecr_repository_urls["api"]}:${var.initial_image_tag}"
    essential = true
    command   = ["sh", "-c", "node_modules/.bin/prisma migrate deploy --schema node_modules/@authaas/db/prisma/schema.prisma && node dist/scripts/seed.js"]
    environment = [for k, v in {
      NODE_ENV         = var.environment
      PORTAL_ORIGIN    = "https://${var.portal_domain}"
      PORTAL_CLIENT_ID = "authaas-portal"
    } : { name = k, value = v }]
    secrets = [for k in ["DATABASE_URL", "PORTAL_CLIENT_SECRET"] : { name = k, valueFrom = local.secret[k] }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.migrate.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "migrate"
      }
    }
  }])
}
