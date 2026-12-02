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
                    ├─ portal.<domain>/*                         ─► ECS: portal ─► api (Service Connect)
                    └─ <web domain>/*  (own certificate, SNI)     ─► ECS: web (website + docs, static)
ECS Fargate (private subnets, NAT egress)
  api ─► RDS PostgreSQL 16 (Multi-AZ in prod, encrypted, PITR backups)
      ─► ElastiCache Redis 7 (TLS + AUTH, failover in prod)
      ─► KMS (signing-key envelope) · SES (email) · SNS (SMS, optional)
Secrets Manager (KMS-encrypted) ─► injected into tasks at start
CloudWatch Logs (KMS-encrypted) · Container Insights · alarms ─► SNS ─► email
S3: ALB access logs (90-day lifecycle) · Terraform state (versioned)
ECR: api, login, portal, web (immutable tags, scan on push)
```

## First staging deploy (runbook)

Run these steps once, in order. Production follows the same steps (see
[Production](#production)). Placeholders: `<region>` (e.g. `us-east-1`), `<account>`, and
the hosts you choose for `auth_domain`, `portal_domain` and `web_domain`.

The website (`apps/web`) is the one image that is **not** environment-agnostic: its public
URLs are baked in at build time, so it is built per environment from the same commit and
tagged `<git sha>-<environment>`. Its host is independent of the auth domain: it has its own
ACM certificate (served by SNI on the same ALB) and may live in another Route 53 zone.

### 0. Prerequisites

- An AWS account and an administrator able to run Terraform (`terraform >= 1.9`), plus the
  AWS CLI, Docker, `jq` and the GitHub CLI (`gh`).
- Route 53 **public** hosted zones in this account for the auth/portal domain and for the
  website domain (one zone may serve both). The registrar must delegate to the zone's name
  servers, otherwise ACM DNS validation in step 4 never completes. Check that
  `dig +short NS <zone>` matches
  `aws route53 get-hosted-zone --id <zone id> --query DelegationSet.NameServers`.
- SES: verify the sending domain and request production access (leave the SES sandbox).
- The repository pushed to GitHub (you push it; nothing here pushes).

### 1. Bootstrap the account (state bucket, ECR, CI roles)

```bash
cd infra/terraform/bootstrap
terraform init
terraform plan -out=tfplan \
  -var state_bucket_name=<globally-unique-name> \
  -var github_repository=<owner>/<repo>
terraform apply tfplan
terraform output
```

Keep this stack's local state file safe (or migrate it into the bucket it created).
Outputs: `state_bucket`, `ecr_repositories` (`api`, `login`, `portal`, `web`) and
`deploy_role_arns` (one per environment).

### 2. Push a first set of images

The first environment apply needs images to exist. From a trusted machine, on the commit to
run:

```bash
TAG=$(git rev-parse HEAD)
REGISTRY=<account>.dkr.ecr.<region>.amazonaws.com
aws ecr get-login-password --region <region> | docker login --username AWS --password-stdin $REGISTRY
for app in api login portal; do
  docker build -f apps/$app/Dockerfile -t $REGISTRY/authaas/$app:$TAG .
  docker push $REGISTRY/authaas/$app:$TAG
done

# Website: staging URLs baked in, tagged <sha>-staging.
docker build -f apps/web/Dockerfile -t $REGISTRY/authaas/web:$TAG-staging \
  --build-arg NEXT_PUBLIC_PORTAL_URL=https://portal.staging.example.com \
  --build-arg NEXT_PUBLIC_ISSUER=https://auth.staging.example.com/oidc \
  --build-arg NEXT_PUBLIC_DEMO_URL=https://portal.staging.example.com \
  --build-arg NEXT_PUBLIC_CONTACT_EMAIL=hello@example.com \
  --build-arg NEXT_PUBLIC_SECURITY_EMAIL=security@example.com \
  .
docker push $REGISTRY/authaas/web:$TAG-staging
```

Use the same values you set as GitHub variables in step 7. The sample app is not deployed
to AWS, so point the demo link at the portal or at a demo you host elsewhere.

### 3. Fill in the staging variables

```bash
cd infra/terraform/envs/staging
cp staging.tfvars.example staging.tfvars
```

Set `hosted_zone_name`, `auth_domain`, `portal_domain`, `web_domain` (and
`web_hosted_zone_name` if the website's zone differs), the four `ecr_repository_urls`,
`initial_image_tag` (the `TAG` from step 2, without `-staging`), `alarm_email` and
`mail_from`.

`auth_domain` is also the WebAuthn RP ID: choose it once. Changing it later invalidates every
registered passkey.

### 4. Create staging (DNS records and ACM validation included)

```bash
terraform init -backend-config="bucket=<state bucket>"
terraform plan  -var-file=staging.tfvars -out=tfplan
terraform apply tfplan
terraform output deploy
```

The apply requests two certificates (auth + portal; website), writes their DNS validation
records into the hosted zones, waits until both are issued, and creates the `A` alias records
for the three hosts. If it stalls on `aws_acm_certificate_validation`, the zone is not
delegated (step 0); inspect with
`aws acm describe-certificate --certificate-arn <arn> --query Certificate.DomainValidationOptions`.

ECS tasks start with the step-2 images. The API reports unready until migrations run in
step 8; that is expected.

### 5. Secrets in Secrets Manager

| Secret                 | Action                                                                                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `authaas/staging/app`  | None: generated by Terraform (DB/Redis URLs, cookie keys, pairwise, portal client and session secrets). Never change `PAIRWISE_SECRET`. |
| `authaas/staging/smtp` | Create SES SMTP credentials (SES console → SMTP settings), then set the value as below. Terraform only writes a placeholder.            |
| website, login, portal | None. The website's configuration is its build arguments (GitHub variables, step 7).                                                    |

```bash
aws secretsmanager put-secret-value --secret-id authaas/staging/smtp \
  --secret-string '{"SMTP_URL":"smtp://<user>:<url-encoded-password>@email-smtp.<region>.amazonaws.com:587"}'
```

Secrets are injected when a task starts; the first deploy (step 8) starts fresh tasks.

### 6. Confirm the alarm subscription

Confirm the "AWS Notification - Subscription Confirmation" email sent to `alarm_email`.

### 7. Configure GitHub

Repository → Settings → Environments: create `staging` and `production`. For `production`
add **required reviewers**. In each environment set these **variables** (values from the
bootstrap outputs and `terraform output deploy`):

| Variable                 | Example                                                        | Used for                                           |
| ------------------------ | -------------------------------------------------------------- | -------------------------------------------------- |
| `AWS_DEPLOY_ROLE_ARN`    | `arn:aws:iam::123456789012:role/authaas-staging-github-deploy` | OIDC deploy role                                   |
| `AWS_REGION`             | `us-east-1`                                                    |                                                    |
| `ECR_REGISTRY`           | `123456789012.dkr.ecr.us-east-1.amazonaws.com`                 |                                                    |
| `ECS_CLUSTER`            | `authaas-staging`                                              |                                                    |
| `PRIVATE_SUBNET_IDS`     | `subnet-aaa,subnet-bbb`                                        | Migration task                                     |
| `TASK_SECURITY_GROUP_ID` | `sg-0123`                                                      | Migration task                                     |
| `AUTH_URL`               | `https://auth.staging.example.com`                             | Smoke test; website issuer (`<AUTH_URL>/oidc`)     |
| `PORTAL_URL`             | `https://portal.staging.example.com`                           | Smoke test; website portal links                   |
| `WEB_URL`                | `https://www.staging.example.com`                              | Smoke test                                         |
| `WEB_CONTACT_EMAIL`      | `hello@example.com`                                            | Website build arg (required)                       |
| `WEB_SECURITY_EMAIL`     | `security@example.com`                                         | Website build arg (required)                       |
| `WEB_DEMO_URL`           | `https://demo.example.com`                                     | Website build arg (optional, default `PORTAL_URL`) |

For example with the GitHub CLI (one call per variable):

```bash
gh variable set AWS_DEPLOY_ROLE_ARN --env staging --body "arn:aws:iam::<account>:role/authaas-staging-github-deploy"
gh variable set WEB_URL --env staging --body "https://www.staging.example.com"
```

**No GitHub secrets are needed**: jobs assume the role through OIDC (it trusts only jobs bound
to the matching GitHub environment) and `GITHUB_TOKEN` is built in.

### 8. Enable deployments and run the first deploy

```bash
gh variable set DEPLOY_ENABLED --body true          # repository variable, not an environment one
gh workflow run deploy.yml -f environment=staging   # or push to main
gh run watch
```

The run builds, scans (critical CVEs block) and pushes api, login and portal; builds the
staging website image (skipped when `<sha>-staging` already exists); runs migrations + seed;
rolls out api, login, portal and web; waits until they are stable; and smoke-tests the three
hosts. From then on every push to `main` deploys to staging (CI must pass).

### 9. Smoke checks (each host)

```bash
AUTH=https://auth.staging.example.com
PORTAL=https://portal.staging.example.com
WEB=https://www.staging.example.com

# Auth host: OIDC discovery (api) and hosted login (login).
curl -fsS "$AUTH/oidc/.well-known/openid-configuration" | jq -e --arg iss "$AUTH/oidc" '.issuer == $iss'
curl -fsS "$AUTH/healthz"
# Portal host.
curl -fsS -o /dev/null -w '%{http_code}\n' "$PORTAL/"
# Website host: health, home, docs, staging URLs baked in, its own certificate.
curl -fsS "$WEB/healthz"
curl -fsS -o /dev/null -w '%{http_code}\n' "$WEB/"
curl -fsS -o /dev/null -w '%{http_code}\n' "$WEB/docs/"
curl -fsS "$WEB/" | grep -c "$PORTAL"
openssl s_client -connect "${WEB#https://}:443" -servername "${WEB#https://}" </dev/null 2>/dev/null |
  openssl x509 -noout -subject
# Every service at its desired count.
aws ecs describe-services --cluster authaas-staging --services api login portal web \
  --query 'services[].[serviceName,runningCount,desiredCount]' --output table
```

Then in a browser: sign in to the portal with a passkey (registered on the auth host) and
follow the website's links to the portal.

### Production

Repeat steps 2 to 7 for `envs/production` with `production.tfvars` and the `production`
GitHub environment. Step 1 already created its deploy role and the shared ECR repositories;
in step 2 push only `authaas/web:<TAG>-production`, built with the production URLs.
Production adds Multi-AZ RDS, deletion protection, Redis failover, three AZs with one NAT per
AZ, 30-day backups and one-year log retention.

Deploy: Actions → Deploy → Run workflow → `production` + the **full** git SHA already
verified in staging. After reviewers approve, the job builds the production website image
from that commit with the production environment's variables, then the same steps run.

## How a rollout works (`scripts/deploy/ecs-deploy.sh`)

1. Register a new revision of the migrate task with the new image; run it
   (`prisma migrate deploy` + idempotent seed). Any failure stops the rollout.
2. Register new revisions of api, login, portal and web (latest Terraform-managed
   definition + new image; web uses `<sha>-<environment>`) and update the services. Rolling
   deployment keeps 100% capacity.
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
  portal `/healthz`, web `/healthz`. Container health: api `/health/live`, login and web `/healthz`.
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
- [x] Consent screen before releasing contact claims; organization invitations and roles
- [ ] Risk engine beyond rate limits (step-up, review queue)
- [ ] Restore rehearsal and key-rotation rehearsal completed
- [ ] On-call rota, status page, incident and customer-communication process
- [ ] Privacy notice, retention schedule, subprocessors list
- [ ] Pin GitHub Actions to commit SHAs (Dependabot configured in `.github/dependabot.yml`)
