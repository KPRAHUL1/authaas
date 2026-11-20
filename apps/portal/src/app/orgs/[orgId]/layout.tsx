import Link from 'next/link';
import type { ReactNode } from 'react';
import { Dropdown, SideNav } from '@/components/nav';
import { getMe, getOrg } from '@/lib/api';
import { ui } from '@/lib/ui';

/** Every organization page: org switcher and section sidebar on the left, the page on the right. */
export default async function OrganizationLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgId: string }>;
}) {
  const { orgId } = await params;
  const [org, me] = await Promise.all([getOrg(orgId), getMe()]);

  return (
    <div className="flex flex-col gap-6 md:flex-row md:gap-10">
      <aside className="flex flex-col gap-3 md:sticky md:top-24 md:w-56 md:shrink-0 md:self-start">
        <Dropdown
          id="org-switcher"
          label={
            <>
              <span
                aria-hidden
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-cobalt-wash font-display text-sm font-semibold text-cobalt"
              >
                {org.name.charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{org.name}</span>
                <span className="block text-[12px] text-ink-soft">{org.role.toLowerCase()}</span>
              </span>
              <span className="sr-only">: switch organization</span>
              <span aria-hidden className="text-ink-soft">
                ▾
              </span>
            </>
          }
        >
          <p className="px-3 pt-1 pb-1.5 font-mono text-[11px] tracking-wider text-ink-soft uppercase">
            Your organizations
          </p>
          {me.memberships.map((m) => (
            <Link
              key={m.organization.id}
              href={`/orgs/${m.organization.id}`}
              className={ui.menuItem}
              aria-current={m.organization.id === orgId ? 'page' : undefined}
            >
              <span className="truncate">{m.organization.name}</span>
              <span className={ui.badge}>{m.role.toLowerCase()}</span>
            </Link>
          ))}
          <Link href="/onboarding" className={`${ui.menuItem} border-t border-line`}>
            + New organization
          </Link>
        </Dropdown>
        <SideNav orgId={orgId} />
      </aside>
      <div className="stagger min-w-0 flex-1">{children}</div>
    </div>
  );
}
