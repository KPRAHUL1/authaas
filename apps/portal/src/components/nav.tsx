'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { ui } from '@/lib/ui';

/**
 * A <details> menu: works without JavaScript; with it, closes on navigation, outside click
 * and Escape (returning focus to the toggle).
 */
export function Dropdown({
  id,
  label,
  children,
  align = 'left',
}: {
  id: string;
  label: ReactNode;
  children: ReactNode;
  align?: 'left' | 'right';
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = ref.current;
      if (el?.open && !el.contains(e.target as Node)) el.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      const el = ref.current;
      if (e.key === 'Escape' && el?.open) {
        el.open = false;
        el.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <details ref={ref} id={id} className="relative">
      <summary className={ui.menuButton}>{label}</summary>
      <div className={`${ui.menuPanel} ${align === 'right' ? 'right-0' : 'left-0'}`}>
        {children}
      </div>
    </details>
  );
}

/** Organization sections: a vertical sidebar on wide screens, a scrolling top menu on small ones. */
export function SideNav({ orgId }: { orgId: string }) {
  const pathname = usePathname();
  const base = `/orgs/${orgId}`;
  const items = [
    { label: 'Overview', href: base, exact: true },
    { label: 'Applications', href: `${base}/apps` },
    { label: 'Domains', href: `${base}/domains` },
    { label: 'Users', href: `${base}/users` },
    { label: 'Team', href: `${base}/members` },
    { label: 'Audit log', href: `${base}/audit` },
    { label: 'Settings', href: `${base}/settings` },
  ];
  return (
    <nav
      aria-label="Organization"
      className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 md:mx-0 md:flex-col md:overflow-visible md:px-0"
    >
      {items.map((item) => {
        const active = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={active ? ui.sideLinkActive : ui.sideLink}
            aria-current={active ? 'page' : undefined}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
