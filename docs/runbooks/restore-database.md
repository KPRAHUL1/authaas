# Runbook: restore the database

Use for data corruption or accidental deletion. A bad deploy is fixed by redeploying the
previous image, not by a restore.

1. **Freeze writes**: scale api to 0 (`aws ecs update-service --service api --desired-count 0`).
   Hosted login shows errors; that is intended during a restore.
2. **Restore to a new instance** at the last good time:

   ```bash
   aws rds restore-db-instance-to-point-in-time \
     --source-db-instance-identifier authaas-<env> \
     --target-db-instance-identifier authaas-<env>-restore-<yyyymmddhhmm> \
     --restore-time <UTC ISO-8601> \
     --db-subnet-group-name authaas-<env> \
     --vpc-security-group-ids <data security group> \
     --db-parameter-group-name authaas-<env>-pg16
   ```

3. **Verify** the restored data from a one-off task (e.g. row counts on `users`,
   `applications`, latest `audit_events.occurredAt`).
4. **Switch**: update `DATABASE_URL` in `authaas/<env>/app` to the restored endpoint, then
   scale api back up and force a new deployment. Point Terraform at the restored instance
   (rename/import) in a follow-up change so state matches reality.
5. **Afterwards**: keep the old instance until the incident review is done; record RPO/RTO
   achieved; file the post-incident review.

Rehearse this in staging before launch and quarterly; record the measured restore time.
