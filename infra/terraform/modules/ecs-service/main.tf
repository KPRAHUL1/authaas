# One ECS Fargate service: task definition, log group, optional target group attachment,
# Service Connect, CPU autoscaling and deployment circuit breaker with rollback.
# CI rolls out new images by registering task-definition revisions, so Terraform ignores
# the service's current revision after creation.

terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.80" }
  }
}

variable "name" { type = string }
variable "environment" { type = string }
variable "cluster_arn" { type = string }
variable "cluster_name" { type = string }
variable "image" { type = string }
variable "container_port" { type = number }
variable "cpu" { type = number }
variable "memory" { type = number }
variable "desired_count" { type = number }
variable "min_count" { type = number }
variable "max_count" { type = number }
variable "subnet_ids" { type = list(string) }
variable "security_group_ids" { type = list(string) }
variable "execution_role_arn" { type = string }
variable "task_role_arn" { type = string }
variable "environment_variables" {
  type    = map(string)
  default = {}
}
variable "secrets" {
  description = "Env var name -> Secrets Manager valueFrom (arn:...:json-key::)."
  type        = map(string)
  default     = {}
}
variable "target_group_arn" {
  type    = string
  default = null
}
variable "health_check_command" {
  type    = list(string)
  default = null
}
variable "service_connect_namespace" { type = string }
variable "service_connect_server" {
  description = "Expose this service inside the namespace as <name>:<port>."
  type        = bool
  default     = false
}
variable "log_retention_days" { type = number }
variable "log_kms_key_arn" { type = string }
variable "read_only_root_filesystem" {
  type    = bool
  default = true
}

data "aws_region" "current" {}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/authaas/${var.environment}/${var.name}"
  retention_in_days = var.log_retention_days
  kms_key_id        = var.log_kms_key_arn
}

resource "aws_ecs_task_definition" "this" {
  family                   = "authaas-${var.environment}-${var.name}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = var.task_role_arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name                   = var.name
    image                  = var.image
    essential              = true
    readonlyRootFilesystem = var.read_only_root_filesystem
    portMappings           = [{ name = var.name, containerPort = var.container_port, protocol = "tcp", appProtocol = "http" }]
    environment            = [for k, v in var.environment_variables : { name = k, value = v }]
    secrets                = [for k, v in var.secrets : { name = k, valueFrom = v }]
    healthCheck = var.health_check_command == null ? null : {
      command     = var.health_check_command
      interval    = 15
      timeout     = 5
      retries     = 3
      startPeriod = 30
    }
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.this.name
        awslogs-region        = data.aws_region.current.name
        awslogs-stream-prefix = var.name
      }
    }
    # Writable scratch space when the root filesystem is read-only.
    mountPoints = var.read_only_root_filesystem ? [{ sourceVolume = "tmp", containerPath = "/tmp" }] : []
  }])

  dynamic "volume" {
    for_each = var.read_only_root_filesystem ? [1] : []
    content { name = "tmp" }
  }
}

resource "aws_ecs_service" "this" {
  name                               = var.name
  cluster                            = var.cluster_arn
  task_definition                    = aws_ecs_task_definition.this.arn
  desired_count                      = var.desired_count
  launch_type                        = "FARGATE"
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  health_check_grace_period_seconds  = var.target_group_arn == null ? null : 60
  enable_execute_command             = false
  propagate_tags                     = "SERVICE"

  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = var.security_group_ids
    assign_public_ip = false
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  dynamic "load_balancer" {
    for_each = var.target_group_arn == null ? [] : [1]
    content {
      target_group_arn = var.target_group_arn
      container_name   = var.name
      container_port   = var.container_port
    }
  }

  service_connect_configuration {
    enabled   = true
    namespace = var.service_connect_namespace
    dynamic "service" {
      for_each = var.service_connect_server ? [1] : []
      content {
        port_name = var.name
        client_alias {
          dns_name = var.name
          port     = var.container_port
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [task_definition, desired_count]
  }
}

resource "aws_appautoscaling_target" "this" {
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = "service/${var.cluster_name}/${aws_ecs_service.this.name}"
  min_capacity       = var.min_count
  max_capacity       = var.max_count
}

resource "aws_appautoscaling_policy" "cpu" {
  name               = "authaas-${var.environment}-${var.name}-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.this.service_namespace
  scalable_dimension = aws_appautoscaling_target.this.scalable_dimension
  resource_id        = aws_appautoscaling_target.this.resource_id
  target_tracking_scaling_policy_configuration {
    target_value       = 60
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

output "service_name" { value = aws_ecs_service.this.name }
output "task_definition_family" { value = aws_ecs_task_definition.this.family }
output "log_group_name" { value = aws_cloudwatch_log_group.this.name }
