import Link from 'next/link';
import { deleteApplication, rotateSecret, updateApplication } from '@/app/actions';
import { ApplicationSettingsForm, ConfirmButton, RotateSecretButton } from '@/components/forms';
import { api, type Application } from '@/lib/api';
import { env } from '@/lib/env';

export default async function ApplicationPage({
  params,
}: {
  params: Promise<{ orgId: string; appId: string }>;
}) {
  const { orgId, appId } = await params;
  const app = await api<Application>(`/v1/organizations/${orgId}/applications/${appId}`);

  return (
    <>
      <p className="crumbs">
        <Link href="/">Organizations</Link> / <Link href={`/orgs/${orgId}`}>Applications</Link> /
      </p>
      <h1>{app.name}</h1>

      <section className="card stack">
        <h2>Integration</h2>
        <dl className="kv">
          <dt>Issuer</dt>
          <dd>
            <code>{env.issuer}</code>
          </dd>
          <dt>Discovery</dt>
          <dd>
            <code>{env.issuer}/.well-known/openid-configuration</code>
          </dd>
          <dt>Client ID</dt>
          <dd>
            <code>{app.clientId}</code>
          </dd>
          <dt>Client type</dt>
          <dd>
            {app.type === 'WEB' ? 'Confidential (client_secret_basic)' : 'Public (PKCE, no secret)'}
          </dd>
          <dt>Environment</dt>
          <dd>{app.environment.toLowerCase()}</dd>
        </dl>
        <pre>{`import { createAuthClient } from '@authaas/sdk-node';

const auth = await createAuthClient({
  issuer: '${env.issuer}',
  clientId: '${app.clientId}',${app.hasSecret ? `\n  clientSecret: process.env.AUTHAAS_CLIENT_SECRET,` : ''}
  redirectUri: '${app.redirectUris[0] ?? 'https://your-app/callback'}',
});`}</pre>
        {app.hasSecret && <RotateSecretButton action={rotateSecret.bind(null, orgId, appId)} />}
      </section>

      <ApplicationSettingsForm
        action={updateApplication.bind(null, orgId, appId)}
        defaults={{
          name: app.name,
          redirectUris: app.redirectUris,
          postLogoutRedirectUris: app.postLogoutRedirectUris,
          allowedOrigins: app.allowedOrigins,
        }}
      />

      <section className="card stack">
        <h2>Danger zone</h2>
        <p className="muted">
          Deleting an application revokes every token and session issued to it.
        </p>
        <div>
          <ConfirmButton
            action={deleteApplication.bind(null, orgId, appId)}
            label="Delete application"
            confirm={`Delete ${app.name}? This cannot be undone.`}
          />
        </div>
      </section>
    </>
  );
}
