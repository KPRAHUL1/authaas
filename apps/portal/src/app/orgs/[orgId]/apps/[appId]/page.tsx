import Link from 'next/link';
import { deleteApplication, rotateSecret, updateApplication } from '@/app/actions';
import { ApplicationSettingsForm, ConfirmButton, RotateSecretButton } from '@/components/forms';
import { StepUpNotice } from '@/components/step-up';
import { api, type Application, type Organization } from '@/lib/api';
import { env } from '@/lib/env';
import { ui } from '@/lib/ui';

export default async function ApplicationPage({
  params,
}: {
  params: Promise<{ orgId: string; appId: string }>;
}) {
  const { orgId, appId } = await params;
  const [app, org] = await Promise.all([
    api<Application>(`/v1/organizations/${orgId}/applications/${appId}`),
    api<Organization>(`/v1/organizations/${orgId}`),
  ]);
  const canManage = org.role !== 'MEMBER';

  return (
    <>
      <p className={ui.crumbs}>
        <Link className={ui.a} href="/">
          Organizations
        </Link>{' '}
        /{' '}
        <Link className={ui.a} href={`/orgs/${orgId}`}>
          Applications
        </Link>{' '}
        /
      </p>
      <h1 className={ui.h1}>{app.name}</h1>

      {canManage && (
        <StepUpNotice returnTo={`/orgs/${orgId}/apps/${appId}`}>
          Rotating the client secret and changing redirect or logout URIs needs a fresh check with
          your passkey.
        </StepUpNotice>
      )}

      <section className={ui.cardStack}>
        <h2 className={ui.h2}>Integration</h2>
        <dl className={ui.kv}>
          <dt className={ui.dt}>Issuer</dt>
          <dd className={ui.dd}>
            <code className={ui.code}>{env.issuer}</code>
          </dd>
          <dt className={ui.dt}>Discovery</dt>
          <dd className={ui.dd}>
            <code className={ui.code}>{env.issuer}/.well-known/openid-configuration</code>
          </dd>
          <dt className={ui.dt}>Client ID</dt>
          <dd className={ui.dd}>
            <code className={ui.code}>{app.clientId}</code>
          </dd>
          <dt className={ui.dt}>Client type</dt>
          <dd className={ui.dd}>
            {app.type === 'WEB' ? 'Confidential (client_secret_basic)' : 'Public (PKCE, no secret)'}
          </dd>
          <dt className={ui.dt}>Environment</dt>
          <dd className={ui.dd}>{app.environment.toLowerCase()}</dd>
        </dl>
        <pre className={ui.pre}>{`import { createAuthClient } from '@authaas/sdk-node';

const auth = await createAuthClient({
  issuer: '${env.issuer}',
  clientId: '${app.clientId}',${app.hasSecret ? `\n  clientSecret: process.env.AUTHAAS_CLIENT_SECRET,` : ''}
  redirectUri: '${app.redirectUris[0] ?? 'https://your-app/callback'}',
});`}</pre>
        {canManage && app.hasSecret && (
          <RotateSecretButton action={rotateSecret.bind(null, orgId, appId)} />
        )}
      </section>

      {canManage ? (
        <>
          <ApplicationSettingsForm
            action={updateApplication.bind(null, orgId, appId)}
            defaults={{
              name: app.name,
              redirectUris: app.redirectUris,
              postLogoutRedirectUris: app.postLogoutRedirectUris,
              allowedOrigins: app.allowedOrigins,
            }}
          />

          <section className={ui.cardStack}>
            <h2 className={ui.h2}>Danger zone</h2>
            <p className={ui.muted}>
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
      ) : (
        <p className={ui.muted}>You have read-only access to this application.</p>
      )}
    </>
  );
}
