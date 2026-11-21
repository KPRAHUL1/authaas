'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export const LEGAL_PAGES = [
  { title: 'Privacy Policy', href: '/legal/privacy/' },
  { title: 'Terms of Service', href: '/legal/terms/' },
  { title: 'Data Processing Addendum', href: '/legal/dpa/' },
  { title: 'Subprocessors', href: '/legal/subprocessors/' },
];

export function LegalNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Legal" className="text-[15px]">
      <h2 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
        Legal (drafts)
      </h2>
      <ul className="mt-2 flex flex-col border-l border-slate-200">
        {LEGAL_PAGES.map((p) => {
          const active = pathname === p.href || pathname === p.href.slice(0, -1);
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
    </nav>
  );
}
