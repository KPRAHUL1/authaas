// Copies the brand mark (source of truth: apps/web/assets/brand) into every app.
//   pnpm brand:sync
import { copyFileSync, mkdirSync } from 'node:fs';

const SRC = 'apps/web/assets/brand';
const FILES = [
  'shield.svg',
  'shield-animated.svg',
  'icon-32.png',
  'icon-180.png',
  'icon-192.png',
  'icon-512.png',
];
for (const app of ['web', 'portal', 'login']) {
  const dest = `apps/${app}/public/brand`;
  mkdirSync(dest, { recursive: true });
  for (const f of FILES) copyFileSync(`${SRC}/${f}`, `${dest}/${f}`);
}
// Next.js file-based metadata: favicon and Apple touch icon.
for (const app of ['web', 'portal']) {
  copyFileSync(`${SRC}/shield.svg`, `apps/${app}/src/app/icon.svg`);
  copyFileSync(`${SRC}/icon-180.png`, `apps/${app}/src/app/apple-icon.png`);
}
console.log('Brand assets synced to web, portal and login.');
