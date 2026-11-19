import type { ReactNode } from 'react';
import { DocsPager, DocsSidebar } from '@/components/docs-nav';

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-7xl gap-12 px-4">
      <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-64 shrink-0 overflow-y-auto py-10 lg:block">
        <DocsSidebar />
      </aside>
      <div className="min-w-0 flex-1 py-10">
        <details className="mb-8 rounded-lg border border-slate-200 p-3 lg:hidden">
          <summary className="cursor-pointer font-medium">Documentation menu</summary>
          <div className="mt-4">
            <DocsSidebar />
          </div>
        </details>
        <article className="prose prose-slate max-w-3xl prose-headings:scroll-mt-24 prose-headings:tracking-tight prose-a:text-blue-600 prose-code:rounded prose-code:bg-slate-100 prose-code:px-1 prose-code:py-0.5 prose-code:font-normal prose-code:before:content-none prose-code:after:content-none prose-th:text-left">
          {children}
        </article>
        <div className="max-w-3xl">
          <DocsPager />
        </div>
      </div>
    </div>
  );
}
