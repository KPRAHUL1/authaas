import Link from 'next/link';
import { EmptyState, PageHeader, ReadOnlyNote } from '@/components/page';
import { api, getOrg, type Application } from '@/lib/api';
import { TYPE_LABELS } from '@/lib/snippets';
import { ui } from '@/lib/ui';

export default async function ApplicationsPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const [org, apps] = await Promise.all([
    getOrg(orgId),
    api<Application[]>(`/v1/organizations/${orgId}/applications`),
  ]);
  const canManage = org.role !== 'MEMBER';
  const register = (
    <Link className={ui.primary} href={`/onboarding?org=${orgId}&step=type`}>
      Register an application
    </Link>
  );

  return (
    <>
      <PageHeader
        title="Applications"
        description="Each app that signs users in has its own client ID. Use separate apps for development and production."
        actions={canManage && apps.length > 0 ? register : undefined}
      />
      {!canManage && (
        <ReadOnlyNote>
          You have read-only access. Ask an admin or owner to register or change applications.
        </ReadOnlyNote>
      )}
      {apps.length === 0 ? (
        <EmptyState title="No applications yet">
          <p>Register your first app to get a client ID and code to paste into your project.</p>
          {canManage && register}
        </EmptyState>
      ) : (
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.th}>Name</th>
              <th className={ui.th}>Type</th>
              <th className={ui.th}>Environment</th>
              <th className={ui.th}>Client ID / identifier</th>
            </tr>
          </thead>
          <tbody>
            {apps.map((a) => (
              <tr key={a.id}>
                <td className={ui.td}>
                  <Link className={ui.a} href={`/orgs/${orgId}/apps/${a.id}`}>
                    {a.name}
                  </Link>
                </td>
                <td className={ui.td}>{TYPE_LABELS[a.type]}</td>
                <td className={ui.td}>{a.environment.toLowerCase()}</td>
                <td className={ui.td}>
                  <code className={ui.code}>{a.identifier ?? a.clientId}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
