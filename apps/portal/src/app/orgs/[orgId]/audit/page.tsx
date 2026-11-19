import Link from 'next/link';
import { api, type AuditEvent, type Organization } from '@/lib/api';

export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string }>;
  searchParams: Promise<{ before?: string }>;
}) {
  const { orgId } = await params;
  const { before } = await searchParams;
  const query = before ? `?before=${encodeURIComponent(before)}` : '';
  const [org, events] = await Promise.all([
    api<Organization>(`/v1/organizations/${orgId}`),
    api<AuditEvent[]>(`/v1/organizations/${orgId}/audit-events${query}`),
  ]);
  const last = events.at(-1);

  return (
    <>
      <p className="crumbs">
        <Link href="/">Organizations</Link> /
      </p>
      <h1>{org.name}</h1>
      <nav className="tabs">
        <Link href={`/orgs/${orgId}`}>Applications</Link>
        <Link href={`/orgs/${orgId}/users`}>Users</Link>
        <Link href={`/orgs/${orgId}/audit`} className="active">
          Audit log
        </Link>
      </nav>
      {events.length === 0 ? (
        <p className="muted">No events.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Action</th>
              <th>Outcome</th>
              <th>Target</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id}>
                <td>{new Date(e.occurredAt).toLocaleString()}</td>
                <td>
                  <code>{e.action}</code>
                </td>
                <td>
                  <span className={`badge ${e.outcome.toLowerCase()}`}>
                    {e.outcome.toLowerCase()}
                  </span>
                </td>
                <td>{e.targetType ? `${e.targetType} ${e.targetId?.slice(0, 8) ?? ''}` : '—'}</td>
                <td>{e.ip ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {events.length === 50 && last && (
        <p>
          <Link href={`/orgs/${orgId}/audit?before=${encodeURIComponent(last.occurredAt)}`}>
            Older events →
          </Link>
        </p>
      )}
    </>
  );
}
