import type { MDXComponents } from 'mdx/types';
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { CodeBlock } from '@/components/code-block';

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

export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    // Fenced code: ```ts ... ``` -> <pre><code>…</code></pre>
    pre: ({ children }: ComponentProps<'pre'>) => <CodeBlock>{children}</CodeBlock>,
    a: ({ href = '', children }: ComponentProps<'a'>) =>
      href.startsWith('/') ? (
        <Link href={href}>{children}</Link>
      ) : (
        <a href={href} rel="noreferrer">
          {children}
        </a>
      ),
    table: (props: ComponentProps<'table'>) => (
      <div className="overflow-x-auto">
        <table {...props} />
      </div>
    ),
    Callout,
    ...components,
  };
}
