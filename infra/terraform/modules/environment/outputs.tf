# Values the deploy workflow needs (set them as GitHub environment variables).

output "cluster_name" { value = aws_ecs_cluster.this.name }
output "services" {
  value = {
    api    = module.api.service_name
    login  = module.login.service_name
    portal = module.portal.service_name
    web    = module.web.service_name
  }
}
output "task_definition_families" {
  value = {
    api     = module.api.task_definition_family
    login   = module.login.task_definition_family
    portal  = module.portal.task_definition_family
    web     = module.web.task_definition_family
    migrate = aws_ecs_task_definition.migrate.family
  }
}
output "private_subnet_ids" { value = module.network.private_subnet_ids }
output "task_security_group_id" { value = aws_security_group.tasks.id }
output "auth_url" { value = "https://${var.auth_domain}" }
output "portal_url" { value = "https://${var.portal_domain}" }
output "web_url" { value = "https://${var.web_domain}" }
output "issuer" { value = local.issuer }
output "app_secret_arn" { value = aws_secretsmanager_secret.app.arn }
output "smtp_secret_arn" { value = aws_secretsmanager_secret.smtp.arn }
