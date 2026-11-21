import Link from 'next/link';
import { EndpointList, Inline } from '@/components/openapi';
import { endpointsFor, spec, SPEC_URL, tagHref } from '@/lib/openapi';

export const metadata = { title: 'Management API' };

export default function ManagementApiPage() {
  const auth = spec.components.securitySchemes.managementToken;
  return (
    <>
      <h1>Management API</h1>
      <p>
        The HTTP API behind the developer portal: organizations, applications, domains, members and
        the signed-in user’s own account (passkeys, recovery methods, consents, sessions). This
        reference is generated from the API source, so it lists exactly what the server accepts.
      </p>
      <p className="not-prose flex flex-wrap gap-3">
        <a
          href={SPEC_URL}
          download="authora-management-api.openapi.json"
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
        >
          Download openapi.json
        </a>
        <span className="self-center text-sm text-slate-500">
          OpenAPI {'3.1'} · version {spec.info.version}
        </span>
      </p>

      <div className="not-prose my-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[15px] leading-relaxed text-amber-950">
        <strong className="mr-1">Who can call it:</strong>
        access tokens for this API are issued only to the first-party developer portal, and in AWS
        the API is reachable only from the portal’s network. To sign users in to your own apps, use{' '}
        <Link href="/docs/reference/oidc/" className="underline">
          OpenID Connect
        </Link>
        ; this reference documents the portal’s contract.
      </div>

      <h2 id="authentication">Authentication</h2>
      <p>
        Every request sends <code>Authorization: Bearer &lt;access token&gt;</code>.{' '}
        <Inline text={auth.description} />
      </p>

      <h2 id="roles">Roles and tenant isolation</h2>
      <p>
        Routes under <code>/v1/organizations/{'{orgId}'}</code> need a membership in that
        organization. Non-members get <code>404 not_found</code>, never <code>403</code>, so
        organization ids cannot be probed. Some routes also need a minimum{' '}
        <Link href="/docs/concepts/organizations/">role</Link>: OWNER includes every right of ADMIN,
        and ADMIN every right of MEMBER.
      </p>

      <h2 id="step-up">Step-up</h2>
      <p>
        Sensitive changes need a passkey check from the last 5 minutes in the same portal session.
        Without one they answer <code>403 step_up_required</code>: start a ceremony with{' '}
        <Link href={`${tagHref('me')}#start-step-up`}>
          <code>POST /v1/me/step-up</code>
        </Link>
        , send the browser to the returned <code>url</code>, redeem the code it comes back with,
        then retry.
      </p>

      <h2 id="errors">Errors</h2>
      <p>
        Errors share one shape, <code>{'{ "error": { "code", "message", "requestId" } }'}</code>.
        The <code>code</code> is stable; see <Link href="/docs/reference/errors/">Errors</Link> for
        the full list. Each endpoint lists the codes it can return.
      </p>

      <h2 id="servers">Base URL</h2>
      <ul>
        {spec.servers.map((s) => (
          <li key={s.url}>
            <code>{s.url}</code>: <Inline text={s.description} />
          </li>
        ))}
      </ul>

      <h2 id="endpoints">Endpoints</h2>
      {spec.tags.map((t) => (
        <div key={t.name}>
          <h3 id={`endpoints-${t.name}`}>
            <Link href={tagHref(t.name)}>{t['x-displayName']}</Link>
          </h3>
          <p>{t.description}</p>
          <EndpointList items={endpointsFor(t.name)} showTag />
        </div>
      ))}
    </>
  );
}
