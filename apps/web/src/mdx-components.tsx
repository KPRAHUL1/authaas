import type { MDXComponents } from 'mdx/types';
import Link from 'next/link';
import { isValidElement, type ComponentProps, type ReactNode } from 'react';
import { CodeBlock } from '@/components/code-block';
import { slugify } from '@/slug.mjs';

/** Highlighted note inside docs pages: <Callout type="warning">…</Callout> */
export function Callout({
  type = 'note',
  children,
}: {
  type?: 'note' | 'warning' | 'tip';
  children: ReactNode;
}) {
  const style = {
    note: 'border-blue-200 bg-blue-50 text-blue-950',
    tip: 'border-emerald-200 bg-emerald-50 text-emerald-950',
    warning: 'border-amber-200 bg-amber-50 text-amber-950',
  }[type];
  const label = { note: 'Note', tip: 'Tip', warning: 'Important' }[type];
  return (
    <div
      className={`not-prose my-5 rounded-xl border px-4 py-3 text-[15px] leading-relaxed ${style}`}
    >
      <strong className="mr-1">{label}:</strong>
      {children}
    </div>
  );
}

const QUICKSTARTS = [
  {
    href: '/docs/guides/express/',
    icon: 'nodejs',
    title: 'Node.js and Express',
    text: 'Server-side sessions with the Node SDK.',
  },
  {
    href: '/docs/guides/nextjs/',
    icon: 'nextjs',
    title: 'Next.js',
    text: 'App Router route handlers and a session cookie.',
  },
  {
    href: '/docs/guides/spa/',
    icon: 'react',
    title: 'Single-page apps',
    text: 'A public client with PKCE and no secret.',
  },
  {
    href: '/docs/guides/native/',
    icon: 'apple',
    title: 'iOS and Android',
    text: 'System browser and a claimed redirect (RFC 8252).',
  },
  {
    href: '/docs/guides/protect-api/',
    icon: 'typescript',
    title: 'Protect an API',
    text: 'Check access tokens against the JWKS.',
  },
  {
    href: '/docs/guides/register-app/',
    icon: null,
    title: 'Register an app',
    text: 'Client ID, secret and exact redirect URLs.',
  },
];

/** Framework quickstart cards for the docs landing: <Quickstarts /> */
export function Quickstarts() {
  return (
    <div className="not-prose my-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {QUICKSTARTS.map((q) => (
        <Link
          key={q.href}
          href={q.href}
          className="group rounded-xl border border-line p-4 transition hover:-translate-y-0.5 hover:border-cobalt/40"
        >
          {q.icon ? (
            <img src={`/assets/icons/${q.icon}.svg`} alt="" className="h-6 w-auto" />
          ) : (
            <span className="block h-6 font-mono text-sm text-cobalt">{'{ }'}</span>
          )}
          <span className="mt-3 block font-medium text-ink group-hover:text-cobalt">{q.title}</span>
          <span className="mt-1 block text-sm text-ink-soft">{q.text}</span>
        </Link>
      ))}
    </div>
  );
}

/** Plain text of rendered MDX children (for heading anchors). */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/**
 * A company fact the legal drafts still need: renders as a highlighted [[TO FILL: …]] so an
 * unfinished page can never pass for a final one. <ToFill>company legal name</ToFill>
 */
export function ToFill({ children }: { children: ReactNode }) {
  return (
    <mark className="rounded bg-yellow-200 px-1 font-mono text-[0.85em] font-semibold text-rose-800 ring-1 ring-rose-400">
      [[TO FILL: {children}]]
    </mark>
  );
}

export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    // Fenced code: ```ts ... ``` -> <pre><code>…</code></pre>
    pre: ({ children }: ComponentProps<'pre'>) => <CodeBlock>{children}</CodeBlock>,
    a: ({ href = '', children }: ComponentProps<'a'>) =>
      // Marketing pages are static HTML outside the Next app: plain links for those.
      href.startsWith('/docs/') || href.startsWith('/legal/') ? (
        <Link href={href}>{children}</Link>
      ) : (
        <a href={href} rel="noreferrer">
          {children}
        </a>
      ),
    // Headings get anchors (linked from other pages and from search results).
    h2: ({ children }: ComponentProps<'h2'>) => <h2 id={slugify(textOf(children))}>{children}</h2>,
    h3: ({ children }: ComponentProps<'h3'>) => <h3 id={slugify(textOf(children))}>{children}</h3>,
    table: (props: ComponentProps<'table'>) => (
      <div className="overflow-x-auto">
        <table {...props} />
      </div>
    ),
    Callout,
    Quickstarts,
    ToFill,
    ...components,
  };
}
