'use client';

import { useRef, useState, type ReactNode } from 'react';

/** Code block with a copy button. Used for every fenced block in the docs. */
export function CodeBlock({ children, title }: { children: ReactNode; title?: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(ref.current?.innerText ?? '');
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="not-prose group relative my-5 overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
      {title && (
        <div className="border-b border-slate-800 px-4 py-2 font-mono text-xs text-slate-400">
          {title}
        </div>
      )}
      <button
        type="button"
        onClick={copy}
        className="absolute top-2 right-2 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-300 opacity-0 transition group-hover:opacity-100 focus:opacity-100"
        aria-label="Copy code"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
      <pre
        ref={ref}
        className="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed text-slate-100"
      >
        {children}
      </pre>
    </div>
  );
}
