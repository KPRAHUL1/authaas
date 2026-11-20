'use client';

import { useState } from 'react';
import type { CodeBlock } from '@/lib/snippets';
import { ui } from '@/lib/ui';

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="cursor-pointer rounded-full border border-line bg-white px-3 py-1 text-[13px] font-medium text-ink transition hover:border-ink/25 focus-visible:ring-2 focus-visible:ring-cobalt/40 focus-visible:outline-none"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // Clipboard blocked: the value stays selectable on the page.
        }
      }}
    >
      <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

/** A value with a copy button, e.g. a client ID. */
export function CopyValue({ id, value, label }: { id?: string; value: string; label: string }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <code className={ui.code} id={id}>
        {value}
      </code>
      <CopyButton text={value} label={`Copy ${label}`} />
    </span>
  );
}

export function Code({ block }: { block: CodeBlock }) {
  return (
    <figure className="m-0 overflow-hidden rounded-xl bg-ink">
      <figcaption className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2 font-mono text-[12px] text-slate-300">
        {block.title}
        <CopyButton text={block.code} label={`Copy ${block.title}`} />
      </figcaption>
      <pre className={`${ui.pre} rounded-none`}>
        <code>{block.code}</code>
      </pre>
    </figure>
  );
}
