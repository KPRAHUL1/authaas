import type { Metadata } from 'next';
import { Bricolage_Grotesque, Hanken_Grotesk, JetBrains_Mono } from 'next/font/google';
import Link from 'next/link';
import type { ReactNode } from 'react';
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
  title: 'AuthaaS Developer Portal',
  other: { 'color-scheme': 'light' },
};

function LogoMark() {
  return (
    <span className="relative flex h-8 w-8 items-center justify-center rounded-[10px] bg-ink transition-transform duration-500 group-hover:rotate-[-8deg]">
      <svg
        viewBox="0 0 24 24"
        className="h-[18px] w-[18px]"
        fill="none"
        stroke="white"
        strokeWidth="2.2"
        strokeLinecap="round"
        aria-hidden
      >
        <circle cx="12" cy="10" r="3.2" />
        <path d="M12 13.2V19M9.5 16.5h5" />
      </svg>
      <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-amber" />
    </span>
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
            AuthaaS
            <span className="hidden rounded-full border border-line px-2 py-0.5 font-mono text-[10px] font-medium tracking-widest text-ink-soft uppercase sm:inline">
              Developer
            </span>
          </Link>
          {session && (
            <nav className={ui.nav}>
              <Link className={ui.navLink} href="/">
                Organizations
              </Link>
              <Link className={ui.navLink} href="/account">
                Account
              </Link>
              <form action="/auth/logout" method="post" className="ml-2 flex items-center gap-2">
                <span
                  aria-hidden
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-cobalt to-cobalt-deep font-display text-sm font-semibold text-white"
                >
                  {initial}
                </span>
                <button className={ui.linkButton}>
                  Sign out{session.name ? ` (${session.name})` : ''}
                </button>
              </form>
            </nav>
          )}
        </header>
        <main className={ui.container}>{children}</main>
      </body>
    </html>
  );
}
