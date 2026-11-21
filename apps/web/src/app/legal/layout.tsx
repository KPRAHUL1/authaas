import Link from 'next/link';
import type { ReactNode } from 'react';
import { LegalNav } from '@/components/legal-nav';

/** Legal pages: drafts until counsel has reviewed them (see the banner). */
export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-7xl gap-12 px-4">
      <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-64 shrink-0 overflow-y-auto py-10 lg:block">
        <LegalNav />
      </aside>
      <div className="min-w-0 flex-1 py-10">
        <div
          role="note"
          className="mb-8 max-w-3xl rounded-xl border-2 border-rose-300 bg-rose-50 px-5 py-4 text-rose-950"
        >
          <p className="font-semibold">
            Draft — not legal advice; review with counsel before launch.
          </p>
          <p className="mt-1 text-sm leading-relaxed">
            This page describes what the Authora software does today, but it has not been reviewed
            by a lawyer and is not in force. Highlighted{' '}
            <mark className="rounded bg-yellow-200 px-1 font-mono text-[0.85em] font-semibold text-rose-800 ring-1 ring-rose-400">
              [[TO FILL: …]]
            </mark>{' '}
            items are company facts that must be supplied first.{' '}
            <Link href="/legal/" className="underline">
              All legal drafts
            </Link>
          </p>
        </div>
        <details className="mb-8 rounded-lg border border-slate-200 p-3 lg:hidden">
          <summary className="cursor-pointer font-medium">Legal menu</summary>
          <div className="mt-4">
            <LegalNav />
          </div>
        </details>
        <article className="prose prose-slate max-w-3xl prose-headings:scroll-mt-24 prose-headings:tracking-tight prose-a:text-blue-600 prose-code:rounded prose-code:bg-slate-100 prose-code:px-1 prose-code:py-0.5 prose-code:font-normal prose-code:before:content-none prose-code:after:content-none prose-th:text-left">
          {children}
        </article>
      </div>
    </div>
  );
}
