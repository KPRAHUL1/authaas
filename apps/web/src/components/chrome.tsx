import Link from 'next/link';
import { site } from '@/site';

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold text-slate-900">
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#2563eb" />
        <path
          d="M16 7a6 6 0 0 0-6 6v2.5h-.5A1.5 1.5 0 0 0 8 17v7a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 24 24v-7a1.5 1.5 0 0 0-1.5-1.5H22V13a6 6 0 0 0-6-6Zm-3.5 6a3.5 3.5 0 1 1 7 0v2.5h-7Z"
          fill="#fff"
        />
      </svg>
      {site.name}
    </Link>
  );
}

const NAV = [
  { href: '/features/', label: 'Features' },
  { href: '/security/', label: 'Security' },
  { href: '/pricing/', label: 'Pricing' },
  { href: '/docs/', label: 'Docs' },
  { href: '/contact/', label: 'Contact' },
];

export function Header() {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-4">
        <Logo />
        <nav aria-label="Main" className="hidden gap-7 text-[15px] text-slate-600 md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="hover:text-slate-950">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-3 text-[15px]">
          <a href={site.portalUrl} className="hidden text-slate-600 hover:text-slate-950 sm:block">
            Sign in
          </a>
          <a
            href={site.portalUrl}
            className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700"
          >
            Get started
          </a>
        </div>
      </div>
      <nav
        aria-label="Main mobile"
        className="flex gap-5 overflow-x-auto border-t border-slate-100 px-4 py-2 text-sm text-slate-600 md:hidden"
      >
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className="shrink-0">
            {n.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}

export function Footer() {
  const cols = [
    {
      title: 'Product',
      links: [
        ['Features', '/features/'],
        ['Security', '/security/'],
        ['Pricing', '/pricing/'],
      ],
    },
    {
      title: 'Developers',
      links: [
        ['Documentation', '/docs/'],
        ['Quickstart', '/docs/quickstart/'],
        ['API reference', '/docs/reference/oidc/'],
      ],
    },
    {
      title: 'Company',
      links: [
        ['Contact', '/contact/'],
        ['Report a vulnerability', '/security/#disclosure'],
      ],
    },
  ];
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-3">
          <Logo />
          <p className="max-w-xs text-sm text-slate-500">{site.tagline}.</p>
        </div>
        {cols.map((c) => (
          <div key={c.title}>
            <h3 className="text-sm font-semibold text-slate-900">{c.title}</h3>
            <ul className="mt-3 flex flex-col gap-2 text-sm text-slate-600">
              {c.links.map(([label, href]) => (
                <li key={href}>
                  <Link href={href!} className="hover:text-slate-950">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-slate-100 py-6 text-center text-xs text-slate-500">
        © {new Date().getFullYear()} {site.name}. Built on OpenID Connect and WebAuthn.
      </div>
    </footer>
  );
}
