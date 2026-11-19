'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ALL_DOCS, DOCS_NAV } from '@/docs-nav';

const normalize = (p: string) => (p.endsWith('/') ? p : `${p}/`);

export function DocsSidebar() {
  const pathname = normalize(usePathname());
  return (
    <nav aria-label="Documentation" className="flex flex-col gap-7 text-[15px]">
      <DocsSearch />
      {DOCS_NAV.map((s) => (
        <div key={s.section}>
          <h2 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
            {s.section}
          </h2>
          <ul className="mt-2 flex flex-col border-l border-slate-200">
            {s.pages.map((p) => {
              const active = pathname === p.href;
              return (
                <li key={p.href}>
                  <Link
                    href={p.href}
                    aria-current={active ? 'page' : undefined}
                    className={`-ml-px block border-l py-1.5 pl-4 ${
                      active
                        ? 'border-blue-600 font-medium text-blue-700'
                        : 'border-transparent text-slate-600 hover:border-slate-400 hover:text-slate-900'
                    }`}
                  >
                    {p.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function DocsSearch() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    return ALL_DOCS.filter((d) => {
      const hay = `${d.title} ${d.keywords}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    }).slice(0, 8);
  }, [q]);

  return (
    <div className="relative">
      <label htmlFor="docs-search" className="sr-only">
        Search documentation
      </label>
      <input
        id="docs-search"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && results[0]) {
            router.push(results[0].href);
            setQ('');
          }
        }}
        placeholder="Search docs…"
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
        autoComplete="off"
      />
      {q && (
        <ul
          role="listbox"
          className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg"
        >
          {results.length === 0 ? (
            <li className="px-3 py-2 text-sm text-slate-500">No results</li>
          ) : (
            results.map((r) => (
              <li key={r.href} role="option" aria-selected={false}>
                <Link
                  href={r.href}
                  onClick={() => setQ('')}
                  className="block px-3 py-2 text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                >
                  {r.title}
                </Link>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

export function DocsPager() {
  const pathname = normalize(usePathname());
  const i = ALL_DOCS.findIndex((d) => d.href === pathname);
  if (i === -1) return null;
  const prev = ALL_DOCS[i - 1];
  const next = ALL_DOCS[i + 1];
  return (
    <div className="mt-16 grid gap-4 border-t border-slate-200 pt-8 sm:grid-cols-2">
      {prev ? (
        <Link
          href={prev.href}
          className="rounded-xl border border-slate-200 p-4 hover:border-blue-300"
        >
          <span className="text-sm text-slate-500">Previous</span>
          <span className="mt-1 block font-medium text-slate-900">← {prev.title}</span>
        </Link>
      ) : (
        <span />
      )}
      {next && (
        <Link
          href={next.href}
          className="rounded-xl border border-slate-200 p-4 text-right hover:border-blue-300"
        >
          <span className="text-sm text-slate-500">Next</span>
          <span className="mt-1 block font-medium text-slate-900">{next.title} →</span>
        </Link>
      )}
    </div>
  );
}
