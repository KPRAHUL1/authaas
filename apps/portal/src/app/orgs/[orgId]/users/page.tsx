import Link from 'next/link';
import { api, type Organization, type OrgUser } from '@/lib/api';
import { ui } from '@/lib/ui';

export default async function UsersPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const [org, users] = await Promise.all([
    api<Organization>(`/v1/organizations/${orgId}`),
    api<OrgUser[]>(`/v1/organizations/${orgId}/users`),
  ]);
  return (
    <>
      <p className={ui.crumbs}>
        <Link className={ui.a} href="/">
          Organizations
        </Link>{' '}
        /
      </p>
      <h1 className={ui.h1}>{org.name}</h1>
      <nav className={ui.tabs}>
        <Link className={ui.tab} href={`/orgs/${orgId}`}>
          Applications
        </Link>
        <Link href={`/orgs/${orgId}/users`} className={ui.tabActive}>
          Users
        </Link>
        <Link className={ui.tab} href={`/orgs/${orgId}/audit`}>
          Audit log
        </Link>
      </nav>
      <p className={ui.muted}>
        People who signed in to your applications. Each is identified by a pairwise subject that is
        unique to your organization.
      </p>
      {users.length === 0 ? (
        <p className={ui.muted}>Nobody has signed in yet.</p>
      ) : (
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.th}>Subject (sub)</th>
              <th className={ui.th}>First seen</th>
              <th className={ui.th}>Last seen</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.subject}>
                <td className={ui.td}>
                  <code className={ui.code}>{u.subject}</code>
                </td>
                <td className={ui.td}>{new Date(u.firstSeenAt).toLocaleString()}</td>
                <td className={ui.td}>{new Date(u.lastSeenAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
