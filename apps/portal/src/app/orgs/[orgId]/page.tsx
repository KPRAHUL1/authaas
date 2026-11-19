import Link from 'next/link';
import { createApplication } from '@/app/actions';
import { CreateApplicationForm } from '@/components/forms';
import { api, type Application, type Organization } from '@/lib/api';
import { ui } from '@/lib/ui';

export default async function OrganizationPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const [org, apps] = await Promise.all([
    api<Organization>(`/v1/organizations/${orgId}`),
    api<Application[]>(`/v1/organizations/${orgId}/applications`),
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
        <Link href={`/orgs/${orgId}`} className={ui.tabActive}>
          Applications
        </Link>
        <Link className={ui.tab} href={`/orgs/${orgId}/users`}>
          Users
        </Link>
        <Link className={ui.tab} href={`/orgs/${orgId}/audit`}>
          Audit log
        </Link>
      </nav>
      {apps.length === 0 ? (
        <p className={ui.muted}>No applications yet.</p>
      ) : (
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.th}>Name</th>
              <th className={ui.th}>Type</th>
              <th className={ui.th}>Environment</th>
              <th className={ui.th}>Client ID</th>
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
                <td className={ui.td}>{a.type}</td>
                <td className={ui.td}>{a.environment.toLowerCase()}</td>
                <td className={ui.td}>
                  <code className={ui.code}>{a.clientId}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <CreateApplicationForm action={createApplication.bind(null, orgId)} />
    </>
  );
}
