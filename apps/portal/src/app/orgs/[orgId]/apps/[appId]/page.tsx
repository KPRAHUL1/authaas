import Link from 'next/link';
import {
  deleteApplication,
  rotateSecret,
  setTrySignIn,
  startTrySignIn,
  updateApplication,
} from '@/app/actions';
import { ApiDetails } from '@/components/api-details';
import { Code, CopyValue } from '@/components/copy';
import {
  ApplicationSettingsForm,
  ConfirmButton,
  RotateSecretButton,
  TrySignInToggle,
} from '@/components/forms';
import { PageHeader, ReadOnlyNote } from '@/components/page';
import { StepUpNotice } from '@/components/step-up';
import { api, getOrg, type Application, type OrgUserPage } from '@/lib/api';
import { env, tryCallbackUrl } from '@/lib/env';
import { defaultFramework, FRAMEWORKS, snippets, TYPE_LABELS } from '@/lib/snippets';
import { ui } from '@/lib/ui';

export default async function ApplicationPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string; appId: string }>;
  searchParams: Promise<{ tab?: string; fw?: string }>;
}) {
  const { orgId, appId } = await params;
  const query = await searchParams;
  const [app, org, { users }] = await Promise.all([
    api<Application>(`/v1/organizations/${orgId}/applications/${appId}`),
    getOrg(orgId),
    api<OrgUserPage>(`/v1/organizations/${orgId}/users?limit=1`),
  ]);
  const canManage = org.role !== 'MEMBER';
  const here = `/orgs/${orgId}/apps/${appId}`;
  // Sign-ins are counted per organization: until the first one, start on "Getting started"
  // (always, for an API: its values and code are there).
  const tab =
    query.tab === 'settings' || query.tab === 'start'
      ? query.tab
      : users.length === 0 || app.type === 'API'
        ? 'start'
        : 'settings';
  const isApi = app.type === 'API';
  const fw =
    FRAMEWORKS.find((f) => f.key === query.fw) ??
    FRAMEWORKS.find((f) => f.key === defaultFramework(app.type === 'API' ? 'WEB' : app.type))!;
  const tryUri = tryCallbackUrl();
  const tryEnabled = app.redirectUris.includes(tryUri);
  // The portal's test callback is never the app's own redirect URL.
  const redirectUri = app.redirectUris.find((u) => u !== tryUri);

  return (
    <>
      <PageHeader
        crumb={
          <>
            <Link className={ui.a} href={`/orgs/${orgId}/apps`}>
              Applications
            </Link>{' '}
            /
          </>
        }
        title={app.name}
        badge={
          <>
            <span className={ui.badge}>{TYPE_LABELS[app.type]}</span>
            <span className={ui.badge}>{app.environment.toLowerCase()}</span>
          </>
        }
        description={
          isApi
            ? 'Your apps request access tokens for this API; the API checks them itself.'
            : tab === 'start'
              ? 'Add sign-in to your code with this app’s values, then sign in once to see it work.'
              : 'Where Authora may send users, and the app’s credentials.'
        }
      />

      <nav className={ui.tabs} aria-label="Application">
        {(
          [
            ['start', 'Getting started'],
            ['settings', 'Settings'],
          ] as const
        ).map(([key, label]) => (
          <Link
            key={key}
            href={`${here}?tab=${key}`}
            // Each tab shows state the other changes (Try sign-in, redirect URIs): never reuse a
            // copy prefetched before the change.
            prefetch={false}
            className={tab === key ? ui.tabActive : ui.tab}
            aria-current={tab === key ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>

      {isApi && app.identifier ? (
        tab === 'start' ? (
          <ApiDetails identifier={app.identifier} issuer={env.issuer} docsUrl={env.docsUrl} />
        ) : canManage ? (
          <>
            <ApplicationSettingsForm
              action={updateApplication.bind(null, orgId, appId)}
              defaults={{
                name: app.name,
                redirectUris: [],
                postLogoutRedirectUris: [],
                allowedOrigins: [],
              }}
              nameOnly
            />
            <section className={ui.cardStack}>
              <h2 className={ui.h2}>Danger zone</h2>
              <p className={ui.muted}>
                After deleting the API, apps can no longer get tokens for it. Tokens already issued
                stay valid until they expire (at most 15 minutes).
              </p>
              <div>
                <ConfirmButton
                  action={deleteApplication.bind(null, orgId, appId)}
                  label="Delete API"
                  confirm={`Delete ${app.name}? This cannot be undone.`}
                />
              </div>
            </section>
          </>
        ) : (
          <ReadOnlyNote>
            You have read-only access to this API. Ask an admin or owner to change it.
          </ReadOnlyNote>
        )
      ) : isApi ? null : tab === 'start' ? (
        <>
          <section className={ui.cardStack} aria-labelledby="values-heading">
            <h2 id="values-heading" className={ui.h2}>
              1. Your app’s values
            </h2>
            <dl className="m-0 grid gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]">
              <dt className={ui.dt}>Issuer</dt>
              <dd className={ui.dd}>
                <CopyValue value={env.issuer} label="issuer URL" />
              </dd>
              <dt className={ui.dt}>Client ID</dt>
              <dd className={ui.dd}>
                <CopyValue id="app-client-id" value={app.clientId} label="client ID" />
              </dd>
              <dt className={ui.dt}>Redirect URL</dt>
              <dd className={ui.dd}>
                {redirectUri ? (
                  <CopyValue value={redirectUri} label="redirect URL" />
                ) : (
                  <span className={ui.muted}>None yet. Add one under Settings.</span>
                )}
              </dd>
              {app.hasSecret && (
                <>
                  <dt className={ui.dt}>Client secret</dt>
                  <dd className={`${ui.dd} ${ui.muted}`}>
                    Shown once when the app was created. Read it from{' '}
                    <code className={ui.code}>AUTHORA_CLIENT_SECRET</code> on your server; if it’s
                    lost, rotate it under Settings.
                  </dd>
                </>
              )}
            </dl>
            {app.type === 'SPA' && app.allowedOrigins.length === 0 && (
              <p className={ui.warning}>
                Add your app’s origin under Settings → Allowed CORS origins, or the browser can’t
                call the token endpoint.
              </p>
            )}
          </section>

          <section className={ui.cardStack} aria-labelledby="code-heading">
            <h2 id="code-heading" className={ui.h2}>
              2. Add the code
            </h2>
            <nav className={`${ui.tabs} mb-0 flex-wrap`} aria-label="Framework">
              {FRAMEWORKS.map((f) => (
                <Link
                  key={f.key}
                  href={`${here}?tab=start&fw=${f.key}`}
                  className={f.key === fw.key ? ui.tabActive : ui.tab}
                  aria-current={f.key === fw.key ? 'page' : undefined}
                >
                  {f.label}
                </Link>
              ))}
            </nav>
            {fw.forType !== app.type && (
              <p className={ui.help}>
                This guide is written for a {TYPE_LABELS[fw.forType].toLowerCase()}; this app is a{' '}
                {TYPE_LABELS[app.type].toLowerCase()}.
              </p>
            )}
            {snippets(fw.key, {
              issuer: env.issuer,
              clientId: app.clientId,
              type: app.type as Exclude<Application['type'], 'API'>,
              redirectUri,
            }).map((b) => (
              <Code key={b.title} block={b} />
            ))}
            <p>
              <a className={ui.a} href={`${env.docsUrl}${fw.guide}`}>
                Read the full {fw.label} guide →
              </a>
            </p>
          </section>

          <section className={ui.cardStack} aria-labelledby="try-heading">
            <h2 id="try-heading" className={ui.h2}>
              3. Sign in once
            </h2>
            <p className={ui.p}>
              Start your app, open the sign-in link and create a passkey. The user then appears
              under{' '}
              <Link className={ui.a} href={`/orgs/${orgId}/users`}>
                Users
              </Link>
              {users.length > 0 ? ' (this organization already has sign-ins).' : '.'}
            </p>
            {canManage &&
              (tryEnabled ? (
                <form
                  action={startTrySignIn.bind(null, orgId, appId)}
                  className="flex flex-wrap items-center gap-3"
                >
                  <button className={ui.secondary} type="submit">
                    Try sign-in
                  </button>
                  <span className={ui.help}>
                    Or run this app’s hosted sign-in now, without your code, and see what it would
                    receive.
                  </span>
                </form>
              ) : (
                <p className={ui.help}>
                  To test sign-in before writing code, turn on Try sign-in under{' '}
                  <Link className={ui.a} href={`${here}?tab=settings`}>
                    Settings
                  </Link>
                  .
                </p>
              ))}
          </section>
        </>
      ) : (
        <>
          {canManage && (
            <StepUpNotice returnTo={`${here}?tab=settings`}>
              Rotating the client secret and changing redirect or logout URIs needs a fresh check
              with your passkey.
            </StepUpNotice>
          )}

          <section className={ui.cardStack} aria-labelledby="details-heading">
            <h2 id="details-heading" className={ui.h2}>
              Credentials
            </h2>
            <dl className={ui.kv}>
              <dt className={ui.dt}>Client ID</dt>
              <dd className={ui.dd}>
                <code className={ui.code}>{app.clientId}</code>
              </dd>
              <dt className={ui.dt}>Client type</dt>
              <dd className={ui.dd}>
                {app.type === 'WEB'
                  ? 'Confidential (client_secret_basic)'
                  : 'Public (PKCE, no secret)'}
              </dd>
              <dt className={ui.dt}>Discovery</dt>
              <dd className={ui.dd}>
                <code className={ui.code}>{env.issuer}/.well-known/openid-configuration</code>
              </dd>
              {app.hasSecret && (
                <>
                  <dt className={ui.dt}>Secret rotated</dt>
                  <dd className={ui.dd}>
                    {app.secretRotatedAt ? new Date(app.secretRotatedAt).toLocaleString() : 'Never'}
                  </dd>
                </>
              )}
            </dl>
            {canManage && app.hasSecret && (
              <RotateSecretButton action={rotateSecret.bind(null, orgId, appId)} />
            )}
          </section>

          {canManage && (
            <section className={ui.cardStack} aria-labelledby="try-settings-heading">
              <h2 id="try-settings-heading" className={ui.h2}>
                Try sign-in
              </h2>
              <p className={ui.p}>
                Lets admins run this app’s real hosted sign-in from the portal and see the claims it
                would receive. It adds <code className={ui.code}>{tryUri}</code> to the redirect
                URIs below; the portal never receives tokens for your app.
              </p>
              <TrySignInToggle
                enabled={tryEnabled}
                action={setTrySignIn.bind(null, orgId, appId)}
              />
            </section>
          )}

          {canManage ? (
            <>
              <ApplicationSettingsForm
                // Remount when the saved settings change (e.g. Try sign-in adds its callback), so
                // the fields never show stale values that a Save would write back.
                key={JSON.stringify([
                  app.name,
                  app.redirectUris,
                  app.postLogoutRedirectUris,
                  app.allowedOrigins,
                ])}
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
            <>
              <ReadOnlyNote>
                You have read-only access to this application. Ask an admin or owner to change it.
              </ReadOnlyNote>
              <section className={ui.cardStack}>
                <h2 className={ui.h2}>Settings</h2>
                <dl className={ui.kv}>
                  {(
                    [
                      ['Redirect URIs', app.redirectUris],
                      ['Post-logout redirect URIs', app.postLogoutRedirectUris],
                      ['Allowed CORS origins', app.allowedOrigins],
                    ] as const
                  ).map(([label, values]) => (
                    <div key={label} className="contents">
                      <dt className={ui.dt}>{label}</dt>
                      <dd className={ui.dd}>
                        {values.length ? (
                          values.map((v) => (
                            <code key={v} className={`${ui.code} mr-2 inline-block`}>
                              {v}
                            </code>
                          ))
                        ) : (
                          <span className={ui.muted}>None</span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            </>
          )}
        </>
      )}
    </>
  );
}
