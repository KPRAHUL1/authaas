import Link from 'next/link';
import { api, type Organization, type OrgUser } from '@/lib/api';

export default async function UsersPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const [org, users] = await Promise.all([
    api<Organization>(`/v1/organizations/${orgId}`),
    api<OrgUser[]>(`/v1/organizations/${orgId}/users`),
  ]);
  return (
    <>
      <p className="crumbs">
        <Link href="/">Organizations</Link> /
      </p>
      <h1>{org.name}</h1>
      <nav className="tabs">
        <Link href={`/orgs/${orgId}`}>Applications</Link>
        <Link href={`/orgs/${orgId}/users`} className="active">
          Users
        </Link>
        <Link href={`/orgs/${orgId}/audit`}>Audit log</Link>
      </nav>
      <p className="muted">
        People who signed in to your applications. Each is identified by a pairwise subject that is
        unique to your organization.
      </p>
      {users.length === 0 ? (
        <p className="muted">Nobody has signed in yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Subject (sub)</th>
              <th>First seen</th>
              <th>Last seen</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.subject}>
                <td>
                  <code>{u.subject}</code>
                </td>
                <td>{new Date(u.firstSeenAt).toLocaleString()}</td>
                <td>{new Date(u.lastSeenAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
