import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/page';
import { api, getOrg, type AuditEvent } from '@/lib/api';
import { ui } from '@/lib/ui';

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
    getOrg(orgId),
    api<AuditEvent[]>(`/v1/organizations/${orgId}/audit-events${query}`),
  ]);
  const last = events.at(-1);

  return (
    <>
      <PageHeader
        title="Audit log"
        description={`Security and admin events in this organization, newest first. Use it to check who changed what.${
          org.role === 'MEMBER' ? ' IP addresses are shown to admins and owners only.' : ''
        }`}
      />
      {events.length === 0 ? (
        <EmptyState title={before ? 'No older events' : 'No events yet'}>
          <p>Changes to apps and the team, and consents in your apps, show up here.</p>
        </EmptyState>
      ) : (
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.th}>Time</th>
              <th className={ui.th}>Action</th>
              <th className={ui.th}>Outcome</th>
              <th className={ui.th}>Target</th>
              <th className={ui.th}>IP</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id}>
                <td className={ui.td}>{new Date(e.occurredAt).toLocaleString()}</td>
                <td className={ui.td}>
                  <code className={ui.code}>{e.action}</code>
                </td>
                <td className={ui.td}>
                  <span className={e.outcome === 'SUCCESS' ? ui.badge : ui.badgeBad}>
                    {e.outcome.toLowerCase()}
                  </span>
                </td>
                <td className={ui.td}>
                  {e.targetType ? `${e.targetType} ${e.targetId?.slice(0, 8) ?? ''}` : '—'}
                </td>
                <td className={ui.td}>{e.ip ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {events.length === 50 && last && (
        <p className={ui.p}>
          <Link
            className={ui.a}
            href={`/orgs/${orgId}/audit?before=${encodeURIComponent(last.occurredAt)}`}
          >
            Older events →
          </Link>
        </p>
      )}
    </>
  );
}
