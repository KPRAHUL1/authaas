#!/usr/bin/env node
/**
 * Builds the marketing pages (site/pages/*.html) into public/ as plain static HTML.
 *
 * The marketing pages use the design kit in public/assets (plain CSS + JS that edits the DOM),
 * so they are not React pages: hydration would fight the kit. /docs stays a Next.js route.
 * `next build` then copies public/ into out/ next to the exported docs.
 *
 * In a page:  <!--meta {"key":"features","title":"…","description":"…","close":{…}} -->
 *             <!--#include head--> / nav / footer      {{PORTAL_URL}} and the other tokens
 * Usage:      node scripts/build-site.mjs [--watch]
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, watch } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(root, 'site');
const OUT = join(root, 'public');

// Same variables and defaults as src/site.ts.
const tokens = {
  PORTAL_URL: process.env.NEXT_PUBLIC_PORTAL_URL ?? 'http://localhost:3000',
  ISSUER: process.env.NEXT_PUBLIC_ISSUER ?? 'http://localhost:3001/oidc',
  DEMO_URL: process.env.NEXT_PUBLIC_DEMO_URL ?? 'http://localhost:3002',
  CONTACT_EMAIL: process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? 'hello@authora.example',
  SECURITY_EMAIL: process.env.NEXT_PUBLIC_SECURITY_EMAIL ?? 'security@authora.example',
  YEAR: String(new Date().getFullYear()),
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const partial = (name) => readFileSync(join(SITE, 'partials', `${name}.html`), 'utf8');

function render(file) {
  let html = readFileSync(join(SITE, 'pages', file), 'utf8');
  const m = html.match(/<!--meta (\{[\s\S]*?\}) -->\n?/);
  if (!m) throw new Error(`${file}: missing <!--meta {...} --> header`);
  const meta = JSON.parse(m[1]);
  html = html.replace(m[0], '');

  const vars = {
    ...tokens,
    TITLE: esc(meta.title),
    DESCRIPTION: esc(meta.description),
    CLOSE_H2: meta.close.h2,
    CLOSE_LINE: meta.close.line,
    MOMENTS: (meta.moments ?? [])
      .map((id) => `<link rel="modulepreload" href="/assets/moments/${id}/moment.js">`)
      .join('\n'),
  };
  html = html.replace(/<!--#include (\w+)-->/g, (_, name) => partial(name));
  html = html.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in vars)) throw new Error(`${file}: unknown token {{${k}}}`);
    return vars[k];
  });
  // The current page's nav word.
  html = html.replace(`data-nav="${meta.key}"`, `data-nav="${meta.key}" aria-current="page"`);

  const dir = meta.key === 'home' ? OUT : join(OUT, meta.key);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
  return meta.key === 'home' ? '/' : `/${meta.key}/`;
}

function build() {
  const built = readdirSync(join(SITE, 'pages'))
    .filter((f) => f.endsWith('.html'))
    .map(render);
  console.log(`site: built ${built.join(' ')}`);
}

build();
if (process.argv.includes('--watch')) {
  let t;
  watch(SITE, { recursive: true }, () => {
    clearTimeout(t);
    t = setTimeout(() => {
      try {
        build();
      } catch (e) {
        console.error(String(e));
      }
    }, 80);
  });
}
