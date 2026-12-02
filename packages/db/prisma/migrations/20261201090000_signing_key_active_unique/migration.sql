-- Enforce at most one ACTIVE signing key across concurrent boots and rotations.
CREATE UNIQUE INDEX "signing_keys_one_active_idx"
  ON "signing_keys" ("status")
  WHERE "status" = 'ACTIVE';
