#!/usr/bin/env node
/**
 * Builds the docs search index (public/search-index.json) from the MDX pages under
 * src/app/docs and src/app/legal and from the management API's OpenAPI document. The docs
 * sidebar loads it on first use and searches it in the browser; there is no search service.
 *
 * One entry per page intro and per ## / ### section: { p: page index, h: heading, a: anchor,
 * x: plain text }. Anchors use src/slug.mjs, like the rendered headings.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { operationAnchor, slugify } from '../src/slug.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(root, 'src/app');
const OUT = join(root, 'public/search-index.json');
const SPEC = join(root, 'public/openapi/management-api.json');

const SECTIONS = {
  concepts: 'Concepts',
  guides: 'Guides',
  reference: 'Reference',
  security: 'Security',
  quickstart: 'Get started',
  legal: 'Legal',
};

function* mdxPages(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* mdxPages(path);
    else if (name === 'page.mdx') yield path;
  }
}

/** Markdown/MDX source -> searchable plain text. Code is kept (API names are worth finding). */
const plain = (md) =>
  md
    .replace(/^```.*$/gm, '')
    .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, '')
    .replace(/\{'\s*'\}/g, ' ')
    .replace(/[|*`>#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const pages = [];
const entries = [];

// Synonyms from the sidebar (src/docs-nav.ts `keywords`), searched with each page's intro.
const keywords = Object.fromEntries(
  [
    ...readFileSync(join(root, 'src/docs-nav.ts'), 'utf8').matchAll(
      /href: '([^']+)',\s*keywords:\s*'([^']+)'/g,
    ),
  ].map((m) => [m[1], m[2]]),
);

for (const file of [...mdxPages(join(APP, 'docs')), ...mdxPages(join(APP, 'legal'))]) {
  const route = `/${relative(APP, dirname(file)).replace(/\\/g, '/')}/`;
  const src = readFileSync(file, 'utf8')
    .replace(/^(import|export) .*$/gm, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  const meta = readFileSync(file, 'utf8').match(/title:\s*'([^']+)'/)?.[1];
  const h1 = src.match(/^# (.+)$/m)?.[1];
  const segment = route.split('/')[route.startsWith('/legal/') ? 1 : 2] ?? '';
  const p =
    pages.push({ t: plain(h1 ?? meta ?? route), u: route, s: SECTIONS[segment] ?? 'Get started' }) -
    1;

  // Split at ## and ### headings, ignoring "#" lines inside code fences.
  let current = { h: null, a: '', lines: [keywords[route] ?? ''] };
  const flush = () => {
    const x = plain(current.lines.join('\n'));
    if (x || current.h) entries.push({ p, h: current.h, a: current.a, x });
  };
  let fenced = false;
  for (const line of src.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    const m = !fenced && line.match(/^(#{1,3}) (.+)$/);
    if (m && m[1].length > 1) {
      flush();
      const h = plain(m[2]);
      current = { h, a: slugify(h), lines: [] };
    } else if (!m) current.lines.push(line);
  }
  flush();
}

// Management API reference pages (rendered from the OpenAPI document).
const spec = JSON.parse(readFileSync(SPEC, 'utf8'));
const base = '/docs/reference/management-api/';
const overview = pages.push({ t: 'Management API', u: base, s: 'Management API' }) - 1;
entries.push({
  p: overview,
  h: null,
  a: '',
  x: plain(
    `${spec.info.description} ${spec.components.securitySchemes.managementToken.description} ${keywords[base] ?? ''}`,
  ),
});
for (const tag of spec.tags) {
  const p =
    pages.push({ t: tag['x-displayName'], u: `${base}${tag.name}/`, s: 'Management API' }) - 1;
  entries.push({ p, h: null, a: '', x: `${tag.description} ${keywords[pages[p].u] ?? ''}`.trim() });
  for (const [path, ops] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(ops)) {
      if (op.tags[0] !== tag.name) continue;
      const codes = Object.values(op.responses).flatMap((r) =>
        (r['x-error-codes'] ?? []).map((c) => c.code),
      );
      entries.push({
        p,
        h: op.summary,
        a: operationAnchor(op.operationId),
        x: plain(
          `${method.toUpperCase()} ${path} ${op.description} ${[...new Set(codes)].join(' ')}`,
        ),
      });
    }
  }
}

writeFileSync(OUT, JSON.stringify({ pages, entries }));
console.log(`search: indexed ${pages.length} pages, ${entries.length} sections`);
