# Runbook: rotate application secrets

All values live in Secrets Manager `authaas/<env>/app` (JSON). ECS reads them at task
start, so every rotation ends with a forced redeploy of the affected services.

| Key                     | How to rotate                                                                                                 | Impact                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `COOKIE_KEYS`           | Prepend a new value: `new,old` (comma-separated). Remove `old` after 14 days.                                 | None if done in two steps          |
| `PORTAL_SESSION_SECRET` | Replace.                                                                                                      | Portal users sign in again         |
| `PORTAL_CLIENT_SECRET`  | Replace, then run the migrate task (the seed re-hashes it), then redeploy the portal.                         | Brief portal sign-in failures      |
| `DATABASE_URL`          | Change the RDS master password (`aws rds modify-db-instance`), update the URL, redeploy api.                  | Brief API errors during the switch |
| `REDIS_URL`             | ElastiCache AUTH token rotation with `ROTATE` strategy (both tokens valid), update URL, redeploy, then `SET`. | None                               |
| `PAIRWISE_SECRET`       | **Never rotate.** It derives every tenant's `sub`; changing it breaks every customer integration.             | —                                  |

Steps:

```bash
aws secretsmanager get-secret-value --secret-id authaas/<env>/app --query SecretString --output text > s.json
# edit s.json, then:
aws secretsmanager put-secret-value --secret-id authaas/<env>/app --secret-string file://s.json
shred -u s.json   # or delete securely
aws ecs update-service --cluster authaas-<env> --service api --force-new-deployment
aws ecs update-service --cluster authaas-<env> --service portal --force-new-deployment
```

Terraform ignores later changes to secret values, so it will not revert a rotation.
