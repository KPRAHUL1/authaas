import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { sessionStore } from '@/lib/session';
import './globals.css';

export const metadata: Metadata = { title: 'AuthaaS Developer Portal' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await sessionStore.get();
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            AuthaaS
          </Link>
          {session && (
            <nav>
              <Link href="/">Organizations</Link>
              <Link href="/account">Account</Link>
              <form action="/auth/logout" method="post">
                <button className="link">Sign out{session.name ? ` (${session.name})` : ''}</button>
              </form>
            </nav>
          )}
        </header>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
