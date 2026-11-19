'use client';

import { motion, useScroll, useTransform } from 'motion/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { site } from '@/site';

export function Logo() {
  return (
    <Link
      href="/"
      className="group flex items-center gap-2.5 font-display text-[19px] font-semibold tracking-tight text-ink"
    >
      <span className="relative flex h-8 w-8 items-center justify-center rounded-[10px] bg-ink transition-transform duration-500 group-hover:rotate-[-8deg]">
        <svg
          viewBox="0 0 24 24"
          className="h-[18px] w-[18px]"
          fill="none"
          stroke="white"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <circle cx="12" cy="10" r="3.2" />
          <path d="M12 13.2V19M9.5 16.5h5" />
        </svg>
        <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-amber" />
      </span>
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
  const pathname = usePathname();
  const { scrollY } = useScroll();
  // Header gains a hairline and a soft shadow once the page scrolls.
  const shadow = useTransform(
    scrollY,
    [0, 40],
    ['0 0 0 0 rgb(0 0 0 / 0)', '0 8px 30px -12px rgb(11 13 18 / 0.18)'],
  );
  const border = useTransform(scrollY, [0, 40], ['rgb(231 232 236 / 0)', 'rgb(231 232 236 / 1)']);

  return (
    <motion.header
      style={{ boxShadow: shadow, borderColor: border }}
      className="sticky top-0 z-40 border-b bg-white/80 backdrop-blur-xl"
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-5">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-1 text-[15px] md:flex">
          {NAV.map((n) => {
            const active = pathname.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                className={`relative rounded-full px-3.5 py-1.5 transition-colors ${
                  active ? 'text-ink' : 'text-ink-soft hover:text-ink'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-pill"
                    className="absolute inset-0 -z-10 rounded-full bg-cobalt-wash"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                  />
                )}
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="flex items-center gap-2 text-[15px]">
          <a
            href={site.portalUrl}
            className="hidden rounded-full px-3.5 py-1.5 text-ink-soft hover:text-ink sm:block"
          >
            Sign in
          </a>
          <a
            href={site.portalUrl}
            className="group relative overflow-hidden rounded-full bg-ink px-4.5 py-2 font-medium text-white transition hover:bg-cobalt"
          >
            Get started
            <span className="ml-1 inline-block transition-transform group-hover:translate-x-0.5">
              →
            </span>
          </a>
        </div>
      </div>
      <nav
        aria-label="Main mobile"
        className="flex gap-5 overflow-x-auto border-t border-line px-5 py-2 text-sm text-ink-soft md:hidden"
      >
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className="shrink-0">
            {n.label}
          </Link>
        ))}
      </nav>
    </motion.header>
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
    <footer className="relative overflow-hidden border-t border-line bg-white">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 pt-16 pb-10 sm:grid-cols-2 lg:grid-cols-5">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Logo />
          <p className="max-w-xs text-[15px] leading-relaxed text-ink-soft">
            {site.tagline}. Built on OpenID Connect and WebAuthn.
          </p>
        </div>
        {cols.map((c) => (
          <div key={c.title}>
            <h3 className="font-mono text-xs tracking-widest text-ink-soft/70 uppercase">
              {c.title}
            </h3>
            <ul className="mt-4 flex flex-col gap-2.5 text-[15px]">
              {c.links.map(([label, href]) => (
                <li key={href}>
                  <Link href={href!} className="text-ink-soft transition-colors hover:text-cobalt">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {/* Oversized wordmark */}
      <p
        aria-hidden
        className="pointer-events-none mx-auto -mb-[0.22em] max-w-6xl px-5 font-display text-[clamp(4rem,17vw,15rem)] leading-none font-bold tracking-tighter text-ink/[0.04] select-none"
      >
        {site.name}
      </p>
      <div className="border-t border-line py-6 text-center text-xs text-ink-soft/70">
        © {new Date().getFullYear()} {site.name}. All rights reserved.
      </div>
    </footer>
  );
}
