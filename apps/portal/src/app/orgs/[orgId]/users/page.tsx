import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/page';
import { api, type OrgUser } from '@/lib/api';
import { ui } from '@/lib/ui';

export default async function UsersPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const users = await api<OrgUser[]>(`/v1/organizations/${orgId}/users`);
  return (
    <>
      <PageHeader
        title="Users"
        description="People who signed in to your applications, most recent first. Each is identified by a subject (sub) that is unique to your organization; use it as the key in your own user table."
      />
      {users.length === 0 ? (
        <EmptyState title="No users yet">
          <p>
            No one has signed in yet. Run the getting-started snippet and sign in once to see users
            here.
          </p>
          <Link className={ui.secondary + ' self-center'} href={`/orgs/${orgId}/apps`}>
            Go to your applications
          </Link>
        </EmptyState>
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
