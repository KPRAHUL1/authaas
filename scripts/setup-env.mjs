// Creates .env from .env.example, replacing every __generate__ with a random secret.
// Refuses to overwrite an existing .env.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.error('.env already exists; delete it first to regenerate.');
  process.exit(1);
}
const out = readFileSync('.env.example', 'utf8').replace(/__generate__/g, () =>
  randomBytes(32).toString('base64url'),
);
writeFileSync('.env', out);
console.log('.env created');
