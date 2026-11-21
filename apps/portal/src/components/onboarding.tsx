'use client';

import Link from 'next/link';
import { useActionState, useEffect, type ReactNode } from 'react';
import type { ActionState } from '@/app/actions';
import { Code, CopyValue } from '@/components/copy';
import {
  defaultFramework,
  FRAMEWORKS,
  snippets,
  TYPE_LABELS,
  type ClientType,
} from '@/lib/snippets';
import { ui } from '@/lib/ui';

type FormAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/** Label, input, help line and the field's own error, wired up for screen readers. */
function Field({
  id,
  label,
  help,
  error,
  children,
}: {
  id: string;
  label: string;
  help?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {help && (
        <p id={`${id}-help`} className={ui.help}>
          {help}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className={ui.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const describedBy = (id: string, help: boolean, error?: string) =>
  [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;

export function OrgNameForm({ action }: { action: FormAction }) {
  const [state, formAction, pending] = useActionState(action, {});
  const error = state.fieldErrors?.name;
  return (
    <form action={formAction} className={ui.cardStack} noValidate>
      <Field
        id="org-name"
        label="Organization name"
        help="Usually your company or project name. You can invite your team later."
        error={error}
      >
        <input
          id="org-name"
          className={ui.input}
          name="name"
          required
          minLength={2}
          maxLength={100}
          placeholder="Acme Inc."
          defaultValue={state.values?.name}
          autoComplete="organization"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy('org-name', true, error)}
        />
      </Field>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
      <button className={`${ui.primary} self-start`} type="submit" disabled={pending}>
        Continue <span aria-hidden>→</span>
      </button>
    </form>
  );
}

const REDIRECT_HELP: Record<ClientType, string> = {
  WEB: 'The route on your server that finishes sign-in.',
  SPA: 'The page in your app that finishes sign-in. Its origin is also allowed to call the token endpoint.',
  NATIVE:
    'A private-use scheme with a dot (com.example.app:/callback) or an https link your app has claimed.',
};

export function RegisterAppForm({
  action,
  orgId,
  type,
  defaultRedirect,
  issuer,
  docsUrl,
}: {
  action: FormAction;
  orgId: string;
  type: ClientType;
  defaultRedirect: string;
  issuer: string;
  docsUrl: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [nameError, redirectError] = [state.fieldErrors?.name, state.fieldErrors?.redirectUri];

  if (state.ok && state.appId && state.clientId) {
    return (
      <AppCreated
        orgId={orgId}
        appId={state.appId}
        clientId={state.clientId}
        secret={state.secret}
        type={type}
        redirectUri={state.redirectUri}
        issuer={issuer}
        docsUrl={docsUrl}
        fresh
      />
    );
  }

  return (
    <form action={formAction} className={ui.cardStack} noValidate>
      <Field
        id="app-name"
        label="App name"
        help="Shown to users on the consent screen."
        error={nameError}
      >
        <input
          id="app-name"
          className={ui.input}
          name="name"
          required
          minLength={2}
          maxLength={100}
          placeholder="Acme Web"
          defaultValue={state.values?.name}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={describedBy('app-name', true, nameError)}
        />
      </Field>
      <Field
        id="redirect-uri"
        label="Redirect URL"
        error={redirectError}
        help={
          <>
            {REDIRECT_HELP[type]} Authora matches it exactly (scheme, host, port and path; a
            trailing slash counts), and http works only for localhost.{' '}
            <a className={ui.a} href={`${docsUrl}/guides/register-app/`}>
              About redirect URLs
            </a>
          </>
        }
      >
        <input
          id="redirect-uri"
          className={ui.textarea}
          name="redirectUri"
          required
          defaultValue={state.values?.redirectUri ?? defaultRedirect}
          spellCheck={false}
          autoCapitalize="off"
          aria-invalid={redirectError ? true : undefined}
          aria-describedby={describedBy('redirect-uri', true, redirectError)}
        />
      </Field>
      <Field
        id="environment"
        label="Environment"
        help="Use separate apps for development and production. Production requires https."
      >
        <select
          id="environment"
          className={ui.input}
          name="environment"
          defaultValue={state.values?.environment || 'DEVELOPMENT'}
          aria-describedby="environment-help"
        >
          <option value="DEVELOPMENT">Development</option>
          <option value="PRODUCTION">Production</option>
        </select>
      </Field>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
      <button className={`${ui.primary} self-start`} type="submit" disabled={pending}>
        Create application
      </button>
    </form>
  );
}

/** The https host of an identifier when no verified domain covers it (ADR 0009). */
function unverifiedHost(identifier: string | undefined, verified: string[]) {
  let host: string;
  try {
    const url = new URL(identifier ?? '');
    if (url.protocol !== 'https:') return undefined;
    host = url.hostname.replace(/\.$/, '');
  } catch {
    return undefined;
  }
  return verified.some((d) => host === d || host.endsWith(`.${d}`)) ? undefined : host;
}

/** Step 3 for an API: a name and its identifier. The action continues to the done step. */
export function RegisterApiForm({
  action,
  docsUrl,
  orgId,
  slug,
  verifiedDomains,
}: {
  action: FormAction;
  docsUrl: string;
  orgId: string;
  slug: string;
  verifiedDomains: string[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [nameError, idError] = [state.fieldErrors?.name, state.fieldErrors?.identifier];
  const host = idError ? unverifiedHost(state.values?.identifier, verifiedDomains) : undefined;
  const domainsHref = `/orgs/${orgId}/domains`;
  return (
    <form action={formAction} className={ui.cardStack} noValidate>
      <Field id="api-name" label="API name" help="For you and your team." error={nameError}>
        <input
          id="api-name"
          className={ui.input}
          name="name"
          required
          minLength={2}
          maxLength={100}
          placeholder="Orders API"
          defaultValue={state.values?.name}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={describedBy('api-name', true, nameError)}
        />
      </Field>
      <Field
        id="api-identifier"
        label="Identifier"
        error={idError}
        help={
          <>
            The audience (<code>aud</code>) of its access tokens, usually your API’s URL. It is a
            name, compared exactly, unique across Authora and cannot be changed later. So that
            nobody can take your API’s name, an https URL must be on a domain this organization has
            verified under{' '}
            <Link className={ui.a} href={domainsHref}>
              Domains
            </Link>{' '}
            (
            {verifiedDomains.length
              ? `verified: ${verifiedDomains.join(', ')}`
              : 'none verified yet'}
            ), and a URN must start with <code id="urn-prefix">urn:{slug}:</code>. http works only
            for localhost in development.{' '}
            <a className={ui.a} href={`${docsUrl}/guides/protect-api/`}>
              About API identifiers
            </a>
          </>
        }
      >
        <input
          id="api-identifier"
          className={ui.textarea}
          name="identifier"
          required
          placeholder="https://api.example.com"
          defaultValue={state.values?.identifier}
          spellCheck={false}
          autoCapitalize="off"
          aria-invalid={idError ? true : undefined}
          aria-describedby={describedBy('api-identifier', true, idError)}
        />
      </Field>
      {host && (
        <p className={ui.notice}>
          {host} isn’t on a verified domain of this organization.{' '}
          <Link className={ui.a} href={domainsHref}>
            Verify it under Domains
          </Link>
          , or use a URN such as <code>urn:{slug}:orders</code>.
        </p>
      )}
      <Field id="api-environment" label="Environment">
        <select
          id="api-environment"
          className={ui.input}
          name="environment"
          defaultValue={state.values?.environment || 'DEVELOPMENT'}
        >
          <option value="DEVELOPMENT">Development</option>
          <option value="PRODUCTION">Production</option>
        </select>
      </Field>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
      <button className={`${ui.primary} self-start`} type="submit" disabled={pending}>
        Create API
      </button>
    </form>
  );
}

/** Step 4. The secret is passed only right after creation; it is never fetched again. */
export function AppCreated({
  orgId,
  appId,
  clientId,
  secret,
  type,
  redirectUri,
  issuer,
  docsUrl,
  fresh = false,
}: {
  orgId: string;
  appId: string;
  clientId: string;
  secret?: string;
  type: ClientType;
  redirectUri?: string;
  issuer: string;
  docsUrl: string;
  /** Rendered from the create action's result (not from the URL). */
  fresh?: boolean;
}) {
  // Keep the step in the URL without the secret: a refresh shows this screen minus the secret.
  useEffect(() => {
    if (fresh)
      window.history.replaceState(null, '', `/onboarding?org=${orgId}&step=done&app=${appId}`);
  }, [orgId, appId, fresh]);

  const fw = FRAMEWORKS.find((f) => f.key === defaultFramework(type))!;
  return (
    <div className={ui.stack}>
      <section className={ui.cardStack} aria-labelledby="created-heading">
        <h2 id="created-heading" className={ui.h2}>
          {TYPE_LABELS[type]} registered
        </h2>
        <dl className="m-0 grid gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]">
          <dt className={ui.dt}>Client ID</dt>
          <dd className={ui.dd}>
            <CopyValue id="new-client-id" value={clientId} label="client ID" />
          </dd>
          {secret && (
            <>
              <dt className={ui.dt}>Client secret</dt>
              <dd className={ui.dd}>
                <CopyValue id="new-client-secret" value={secret} label="client secret" />
              </dd>
            </>
          )}
          <dt className={ui.dt}>Issuer</dt>
          <dd className={ui.dd}>
            <CopyValue value={issuer} label="issuer URL" />
          </dd>
        </dl>
        {secret ? (
          <p className={ui.notice} role="status">
            <strong>Copy the client secret now.</strong> Authora stores only a hash and won’t show
            it again. Put it in your server’s environment as <code>AUTHORA_CLIENT_SECRET</code>,
            never in browser or mobile code.
          </p>
        ) : (
          type === 'WEB' && (
            <p className={ui.muted}>
              The client secret was shown once, when the app was created. If you didn’t copy it,
              rotate it under the app’s Settings.
            </p>
          )
        )}
      </section>

      <section className={ui.cardStack} aria-labelledby="snippet-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="snippet-heading" className={ui.h2}>
            Add sign-in: {fw.label}
          </h2>
          <a className={ui.a} href={`${docsUrl}${fw.guide}`}>
            Read the {fw.label} guide →
          </a>
        </div>
        {snippets(fw.key, { issuer, clientId, type, redirectUri }).map((b) => (
          <Code key={b.title} block={b} />
        ))}
        <p className={ui.muted}>
          Then open your app and sign in once. The user shows up under Users, and the overview
          checklist ticks off your first sign-in.
        </p>
      </section>

      <div className="flex flex-wrap gap-3">
        <Link className={ui.primary} href={`/orgs/${orgId}/apps/${appId}`}>
          Open the app’s getting-started page
        </Link>
        <Link className={ui.secondary} href={`/orgs/${orgId}`}>
          Go to the overview
        </Link>
      </div>
    </div>
  );
}
