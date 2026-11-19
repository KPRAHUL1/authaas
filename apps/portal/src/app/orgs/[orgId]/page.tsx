import Link from 'next/link';
import { createApplication } from '@/app/actions';
import { CreateApplicationForm } from '@/components/forms';
import { api, type Application, type Organization } from '@/lib/api';

export default async function OrganizationPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const [org, apps] = await Promise.all([
    api<Organization>(`/v1/organizations/${orgId}`),
    api<Application[]>(`/v1/organizations/${orgId}/applications`),
  ]);

  return (
    <>
      <p className="crumbs">
        <Link href="/">Organizations</Link> /
      </p>
      <h1>{org.name}</h1>
      <nav className="tabs">
        <Link href={`/orgs/${orgId}`} className="active">
          Applications
        </Link>
        <Link href={`/orgs/${orgId}/users`}>Users</Link>
        <Link href={`/orgs/${orgId}/audit`}>Audit log</Link>
      </nav>
      {apps.length === 0 ? (
        <p className="muted">No applications yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Environment</th>
              <th>Client ID</th>
            </tr>
          </thead>
          <tbody>
            {apps.map((a) => (
              <tr key={a.id}>
                <td>
                  <Link href={`/orgs/${orgId}/apps/${a.id}`}>{a.name}</Link>
                </td>
                <td>{a.type}</td>
                <td>{a.environment.toLowerCase()}</td>
                <td>
                  <code>{a.clientId}</code>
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
