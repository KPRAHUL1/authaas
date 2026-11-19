import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { sessionStore } from '@/lib/session';
import './globals.css';
import { ui } from '@/lib/ui';

export const metadata: Metadata = {
  title: 'AuthaaS Developer Portal',
  other: { 'color-scheme': 'light' },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await sessionStore.get();
  return (
    <html lang="en">
      <body className={ui.body}>
        <header className={ui.topbar}>
          <Link href="/" className={ui.brand}>
            AuthaaS
          </Link>
          {session && (
            <nav className={ui.nav}>
              <Link className={ui.navLink} href="/">
                Organizations
              </Link>
              <Link className={ui.navLink} href="/account">
                Account
              </Link>
              <form action="/auth/logout" method="post">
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
