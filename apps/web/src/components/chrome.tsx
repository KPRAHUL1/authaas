'use client';
// Marketing pages are static HTML (site/), so links to them are plain <a> (full page loads).

import { motion, useScroll, useTransform } from 'motion/react';
import { usePathname } from 'next/navigation';
import { site } from '@/site';

/** The brand logo (supplied artwork, transparent background). */
export function Logo({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const h = size === 'lg' ? 'h-14' : 'h-10';
  return (
    <a href="/" aria-label={`${site.name} home`} className="group inline-flex shrink-0">
      <img
        src="/brand/logo.webp"
        srcSet="/brand/logo.webp 1x, /brand/logo@2x.webp 2x"
        alt="Authora: Passwordless. Effortless. Secure."
        width={640}
        height={179}
        className={`${h} w-auto transition duration-500 group-hover:-translate-y-0.5 group-hover:drop-shadow-[0_8px_16px_rgb(47_91_255/0.35)]`}
      />
    </a>
  );
}

const NAV = [
  { href: '/features/', label: 'Features' },
  { href: '/security/', label: 'Security' },
  { href: '/pricing/', label: 'Pricing' },
  { href: '/docs/', label: 'Developers' },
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
              <a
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
              </a>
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
            Start building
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
          <a key={n.href} href={n.href} className="shrink-0">
            {n.label}
          </a>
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
          <Logo size="lg" />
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
                  <a href={href!} className="text-ink-soft transition-colors hover:text-cobalt">
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {/* Oversized wordmark */}
      <p
        aria-hidden
        className="pointer-events-none mx-auto mb-[-0.22em] max-w-6xl px-5 font-display text-[clamp(4rem,17vw,15rem)] leading-none font-bold tracking-tighter text-ink/4 select-none"
      >
        {site.name}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-line py-6 text-xs text-ink-soft/70">
        <span>
          © {new Date().getFullYear()} {site.name}. All rights reserved.
        </span>
        <nav aria-label="Legal" className="flex gap-4">
          <a href="/legal/privacy/" className="hover:text-cobalt">
            Privacy
          </a>
          <a href="/legal/terms/" className="hover:text-cobalt">
            Terms
          </a>
        </nav>
      </div>
    </footer>
  );
}
