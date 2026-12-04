# Runbook: operator administration (incident response)

Use this runbook to disable a compromised global account or suspend an abusive customer
organization without running ad-hoc SQL. Every action revokes active sessions/grants and
appends an `operator.*` event to `audit_events`.

## Locally (development)

```bash
pnpm --filter @authaas/api build
pnpm --filter @authaas/api admin user:disable <user-uuid>
pnpm --filter @authaas/api admin user:enable <user-uuid>
pnpm --filter @authaas/api admin org:suspend <org-uuid-or-slug>
pnpm --filter @authaas/api admin org:activate <org-uuid-or-slug>
```

## In AWS (ECS Fargate one-off task)

Run from the **api** task definition (has VPC access to RDS + Redis, KMS, and Secrets):

```bash
aws ecs run-task --cluster authaas-<env> --task-definition authaas-<env>-api \
  --launch-type FARGATE --network-configuration '<same as scripts/deploy/ecs-deploy.sh>' \
  --overrides '{"containerOverrides":[{"name":"api","command":["node","dist/scripts/admin.js","org:suspend","<org-slug>"]}]}'
```
