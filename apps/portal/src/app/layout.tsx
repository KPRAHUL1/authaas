import type { Metadata } from 'next';
import { Bricolage_Grotesque, Hanken_Grotesk, JetBrains_Mono } from 'next/font/google';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Dropdown } from '@/components/nav';
import { env } from '@/lib/env';
import { sessionStore } from '@/lib/session';
import { ui } from '@/lib/ui';
import './globals.css';

// Self-hosted at build time by next/font (no runtime requests to Google).
const display = Bricolage_Grotesque({
  subsets: ['latin'],
  variable: '--font-bricolage',
  display: 'swap',
});
const body = Hanken_Grotesk({ subsets: ['latin'], variable: '--font-hanken', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });

export const metadata: Metadata = {
  title: 'Authora Developer Portal',
  other: { 'color-scheme': 'light' },
};

function LogoMark() {
  // The brand logo (supplied artwork, transparent background).
  return (
    <img
      src="/brand/logo.webp"
      srcSet="/brand/logo.webp 1x, /brand/logo@2x.webp 2x"
      alt="Authora: Passwordless. Effortless. Secure."
      width={640}
      height={179}
      className="h-9 w-auto transition duration-500 group-hover:-translate-y-0.5"
    />
  );
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await sessionStore.get();
  const initial = (session?.name ?? 'A').trim().charAt(0).toUpperCase();
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body className={ui.body}>
        <header className={ui.topbar}>
          <Link href="/" className={ui.brand}>
            <LogoMark />
            <span className="hidden rounded-full border border-line px-2 py-0.5 font-mono text-[10px] font-medium tracking-widest text-ink-soft uppercase sm:inline">
              Developer
            </span>
          </Link>
          {session && (
            <nav className={ui.nav} aria-label="Account">
              <a className={ui.navLink} href={env.docsUrl}>
                Docs
              </a>
              <Dropdown
                id="account-menu"
                align="right"
                label={
                  <>
                    <span
                      aria-hidden
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-cobalt to-cobalt-deep font-display text-sm font-semibold text-white"
                    >
                      {initial}
                    </span>
                    <span className="max-w-40 truncate">{session.name ?? 'Account'}</span>
                    <span className="sr-only">: account menu</span>
                  </>
                }
              >
                <Link className={ui.menuItem} href="/account">
                  Account
                </Link>
                <Link className={ui.menuItem} href="/">
                  All organizations
                </Link>
                <form action="/auth/logout" method="post">
                  <button className={ui.menuItem}>Sign out</button>
                </form>
              </Dropdown>
            </nav>
          )}
        </header>
        <main className={ui.container}>{children}</main>
      </body>
    </html>
  );
}
