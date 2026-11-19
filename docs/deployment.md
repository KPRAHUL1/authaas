# Deployment

Three environments, fully separate:

| Environment | Where                        | Data           | Deployed by                       |
| ----------- | ---------------------------- | -------------- | --------------------------------- |
| development | Developer machine (Docker)   | Local volumes  | `docker compose up` / `pnpm dev`  |
| staging     | AWS, own VPC/DB/keys/secrets | Test data only | GitHub Actions on push to `main`  |
| production  | AWS, own VPC/DB/keys/secrets | Customer data  | GitHub Actions, manual + approval |

Staging and production share one AWS account in this layout (separated by VPC, KMS keys,
secrets and IAM conditions). For stronger isolation put each in its own account under AWS
Organizations; the Terraform is account-agnostic.

**Nothing in this repository creates AWS resources on its own.** Every step below is run
deliberately by an operator, and the deploy workflow stays disabled until you enable it.

## AWS architecture

```
Route 53 ─► WAF ─► ALB (ACM TLS 1.2/1.3, HTTP→HTTPS)
                    ├─ auth.<domain>/oidc/*, /interaction/*/api*  ─► ECS: api
                    ├─ auth.<domain>/*                           ─► ECS: login
                    └─ portal.<domain>/*                         ─► ECS: portal ─► api (Service Connect)
ECS Fargate (private subnets, NAT egress)
  api ─► RDS PostgreSQL 16 (Multi-AZ in prod, encrypted, PITR backups)
      ─► ElastiCache Redis 7 (TLS + AUTH, failover in prod)
      ─► KMS (signing-key envelope) · SES (email) · SNS (SMS, optional)
Secrets Manager (KMS-encrypted) ─► injected into tasks at start
CloudWatch Logs (KMS-encrypted) · Container Insights · alarms ─► SNS ─► email
S3: ALB access logs (90-day lifecycle) · Terraform state (versioned)
ECR: api, login, portal (immutable tags, scan on push)
```

## One-time setup

### 0. Prerequisites

- An AWS account and an administrator able to run Terraform (`terraform >= 1.9`).
- A Route 53 public hosted zone for your domain.
- SES: verify the sending domain and request production access (leave the SES sandbox).
- The repository pushed to GitHub (you push it; nothing here pushes).

### 1. Bootstrap the account (state bucket, ECR, CI roles)

```bash
cd infra/terraform/bootstrap
terraform init
terraform apply \
  -var state_bucket_name=<globally-unique-name> \
  -var github_repository=<owner>/<repo>
```

Keep this stack's local state file safe (or migrate it into the bucket it created).
Outputs: `state_bucket`, `ecr_repositories`, `deploy_role_arns`.

### 2. Push a first set of images

The first environment apply needs images to exist. From a trusted machine:

```bash
TAG=$(git rev-parse HEAD)
REGISTRY=<account>.dkr.ecr.<region>.amazonaws.com
aws ecr get-login-password | docker login --username AWS --password-stdin $REGISTRY
for app in api login portal; do
  docker build -f apps/$app/Dockerfile -t $REGISTRY/authaas/$app:$TAG .
  docker push $REGISTRY/authaas/$app:$TAG
done
```

### 3. Create staging

```bash
cd infra/terraform/envs/staging
cp staging.tfvars.example staging.tfvars      # fill in domains, ECR URLs, TAG, emails
terraform init -backend-config="bucket=<state bucket>"
terraform plan  -var-file=staging.tfvars -out=tfplan
terraform apply tfplan
```

Then:

1. **SMTP credentials.** Create SES SMTP credentials and store them:
   `aws secretsmanager put-secret-value --secret-id authaas/staging/smtp --secret-string '{"SMTP_URL":"smtp://<user>:<url-encoded-password>@email-smtp.<region>.amazonaws.com:587"}'`
2. **Confirm** the SNS alarm subscription email.
3. **Run the migration task once** (the deploy workflow does this on every rollout; for the
   first time run it by hand or trigger the workflow, step 5).

Production is the same in `envs/production` with `production.tfvars`. Production adds
Multi-AZ RDS, deletion protection, Redis failover, three AZs with one NAT per AZ, 30-day
backups and one-year log retention.

### 4. Configure GitHub

Repository → Settings → Environments: create `staging` and `production`. For
`production` add **required reviewers**. In each environment set these **variables**
(values come from the bootstrap outputs and `terraform output deploy`):

| Variable                 | Example                                                        |
| ------------------------ | -------------------------------------------------------------- |
| `AWS_DEPLOY_ROLE_ARN`    | `arn:aws:iam::123456789012:role/authaas-staging-github-deploy` |
| `AWS_REGION`             | `us-east-1`                                                    |
| `ECR_REGISTRY`           | `123456789012.dkr.ecr.us-east-1.amazonaws.com`                 |
| `ECS_CLUSTER`            | `authaas-staging`                                              |
| `PRIVATE_SUBNET_IDS`     | `subnet-aaa,subnet-bbb`                                        |
| `TASK_SECURITY_GROUP_ID` | `sg-0123`                                                      |
| `AUTH_URL`               | `https://auth.staging.example.com`                             |
| `PORTAL_URL`             | `https://portal.staging.example.com`                           |

No AWS secrets are stored in GitHub: jobs assume the role through OIDC, and the role
trusts only jobs bound to the matching GitHub environment.

### 5. Enable deployments

Set the **repository** variable `DEPLOY_ENABLED=true`. From then on:

- **push to `main`**: CI must pass; images are built, scanned (critical CVEs block),
  pushed once, migrated and rolled out to staging, then smoke-tested.
- **production**: Actions → Deploy → Run workflow → `production` + the image tag (git SHA)
  already verified in staging. Reviewers approve, then the same steps run.

## How a rollout works (`scripts/deploy/ecs-deploy.sh`)

1. Register a new revision of the migrate task with the new image; run it
   (`prisma migrate deploy` + idempotent seed). Any failure stops the rollout.
2. Register new revisions of api, login and portal (latest Terraform-managed definition +
   new image) and update the services. Rolling deployment keeps 100% capacity.
3. ECS deployment circuit breaker rolls a service back automatically if new tasks fail
   health checks. `aws ecs wait services-stable` gates the job.

**Migrations must be backward compatible** with the version still running (expand →
deploy → contract): add columns nullable or with defaults, backfill in code, remove old
columns in a later release.

**Rollback**: run the workflow for the previous image tag. Database changes are never
rolled back automatically; restore from backup only for data corruption (see runbook).

## Configuration and secrets

| Kind                       | Where                                                                                                                |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Non-secret config          | ECS task definition environment (Terraform `ecs.tf`)                                                                 |
| Generated secrets          | Secrets Manager `authaas/<env>/app` (DB/Redis URLs, cookie keys, pairwise secret, portal client and session secrets) |
| SMTP credentials           | Secrets Manager `authaas/<env>/smtp` (set manually)                                                                  |
| Token-signing private keys | Postgres, encrypted under the KMS key `alias/authaas-<env>-signing`                                                  |
| Local development          | `.env` generated by `scripts/setup-env.mjs` (git-ignored)                                                            |

The API validates its whole configuration at boot and refuses to start on unsafe values
(for example the code-logging SMS provider outside development).

Generated secrets also exist in Terraform state. The state bucket is private, versioned
and encrypted; restrict who can read it.

## Health checks, logging, monitoring

- ALB target health: api `/health/ready` (checks Postgres and Redis), login `/healthz`,
  portal `/`. Container health: api `/health/live`.
- Logs: JSON to CloudWatch `/authaas/<env>/<service>`, KMS-encrypted. Authorization
  headers, cookies and query strings are redacted. Every request has an `x-request-id`
  that also appears in error responses.
- Alarms (email via SNS): 5xx rate, unhealthy targets per service, API p95 latency,
  RDS CPU and free storage, Redis memory, WAF block spikes.
- Audit trail: `audit_events` table (append-only trigger), visible per organization in
  the portal.

## Backups

- RDS automated backups with point-in-time recovery (7 days staging, 30 days production),
  a final snapshot on deletion and deletion protection in production.
- Redis is a cache of short-lived state; snapshots are kept 3 days but losing it only
  interrupts in-flight sign-ins.
- Restore procedure: [runbooks/restore-database.md](runbooks/restore-database.md). Rehearse
  it before launch and quarterly.

## Cost notes

Main fixed costs: NAT gateways (1 staging, 3 production), ALB, RDS, ElastiCache and WAF.
VPC interface endpoints for ECR/Secrets Manager/Logs reduce NAT data charges at volume.

## Before production (launch gates from the blueprint)

- [ ] Independent penetration test; findings triaged
- [ ] OpenID Foundation conformance suite against staging
- [ ] Consent screen before releasing contact claims; organization invitations and roles
- [ ] Risk engine beyond rate limits (step-up, review queue)
- [ ] Restore rehearsal and key-rotation rehearsal completed
- [ ] On-call rota, status page, incident and customer-communication process
- [ ] Privacy notice, retention schedule, subprocessors list
- [ ] Pin GitHub Actions to commit SHAs and enable Dependabot
