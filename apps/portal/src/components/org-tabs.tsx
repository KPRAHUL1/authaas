import Link from 'next/link';
import { ui } from '@/lib/ui';

const TABS = [
  { key: 'applications', label: 'Applications', path: '' },
  { key: 'members', label: 'Members', path: '/members' },
  { key: 'users', label: 'Users', path: '/users' },
  { key: 'audit', label: 'Audit log', path: '/audit' },
] as const;

export type OrgTab = (typeof TABS)[number]['key'];

/** Breadcrumb, organization name and section tabs shared by every organization page. */
export function OrgHeader({
  orgId,
  name,
  role,
  active,
}: {
  orgId: string;
  name: string;
  role: string;
  active: OrgTab;
}) {
  return (
    <>
      <p className={ui.crumbs}>
        <Link className={ui.a} href="/">
          Organizations
        </Link>{' '}
        /
      </p>
      <h1 className={ui.h1}>
        {name} <span className={ui.badge}>{role.toLowerCase()}</span>
      </h1>
      <nav className={ui.tabs}>
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/orgs/${orgId}${t.path}`}
            className={t.key === active ? ui.tabActive : ui.tab}
            aria-current={t.key === active ? 'page' : undefined}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
