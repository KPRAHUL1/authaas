# Runbook: rotate the token-signing key

Tokens are signed with the ACTIVE key. RETIRING keys stay in JWKS so tokens they signed
keep validating; RETIRED keys are removed. Customers cache JWKS, so rotation is a
two-phase process.

## Scheduled rotation (every 90 days)

1. Run the rotation command as a one-off ECS task from the **api** task definition (it has
   the full configuration and the task role allowed to use the signing KMS key):

   ```bash
   aws ecs run-task --cluster authaas-<env> --task-definition authaas-<env>-api \
     --launch-type FARGATE --network-configuration '<same as scripts/deploy/ecs-deploy.sh>' \
     --overrides '{"containerOverrides":[{"name":"api","command":["node","dist/scripts/rotate-signing-key.js"]}]}'
   ```

   (Locally: `pnpm --filter @authaas/api keys:rotate`.)

2. Roll the API so every instance loads the new key set:
   `aws ecs update-service --cluster authaas-<env> --service api --force-new-deployment`
3. Verify `https://auth.<domain>/oidc/jwks` lists two keys, and new ID tokens carry the
   new `kid`.
4. After the longest token lifetime plus JWKS cache time (**15 days**: refresh tokens are
   14 days), retire the old key: same command with `["node","dist/scripts/rotate-signing-key.js","retire","--days=15"]`,
   then roll the API again.

## Emergency rotation (key suspected compromised)

1. Rotate (step 1) and roll the API immediately (step 2).
2. Retire the compromised key **at once** (`--days=0`) and roll again. Tokens it signed stop
   validating: users of affected apps sign in again.
3. Revoke sessions if needed: `DELETE FROM oidc_payloads WHERE type IN ('Session','Grant','RefreshToken','AccessToken');`
   (signs everyone out).
4. Follow the incident process; notify customers.
