import Link from 'next/link';
import { startTrySignIn } from '@/app/actions';
import { PageHeader } from '@/components/page';
import { api, type Application } from '@/lib/api';
import { tryResultStore } from '@/lib/session';
import { ui } from '@/lib/ui';

/** The outcome of the last "Try sign-in" for this app (ADR 0007), kept for 5 minutes. */
export default async function TrySignInPage({
  params,
}: {
  params: Promise<{ orgId: string; appId: string }>;
}) {
  const { orgId, appId } = await params;
  const [app, stored] = await Promise.all([
    api<Application>(`/v1/organizations/${orgId}/applications/${appId}`),
    tryResultStore.get(),
  ]);
  const outcome = stored?.appId === appId ? stored : null;
  const here = `/orgs/${orgId}/apps/${appId}`;

  return (
    <>
      <PageHeader
        crumb={
          <>
            <Link className={ui.a} href={`/orgs/${orgId}/apps`}>
              Applications
            </Link>{' '}
            /{' '}
            <Link className={ui.a} href={here}>
              {app.name}
            </Link>{' '}
            /
          </>
        }
        title="Try sign-in"
        description="The real hosted sign-in for this app, sent back to the portal instead of your app."
      />

      {outcome?.claims ? (
        <section className={ui.cardStack} aria-labelledby="result-heading">
          <h2 id="result-heading" className={`${ui.h2} text-emerald-700`}>
            Signed in ✓
          </h2>
          <p className={ui.p}>
            {app.name} would receive these claims for the scopes you allowed (
            {outcome.scopes?.join(', ')}). The portal received no tokens.
          </p>
          <dl className={ui.kv} id="try-claims">
            {Object.entries(outcome.claims).map(([claim, value]) => (
              <div key={claim} className="contents">
                <dt className={ui.dt}>{claim}</dt>
                <dd className={ui.dd}>
                  <code className={ui.code}>{String(value)}</code>
                </dd>
              </div>
            ))}
          </dl>
          <p className={ui.help}>
            <code className={ui.code}>sub</code> is your user id for this organization: every app of
            the organization sees the same value, other organizations see a different one.
          </p>
        </section>
      ) : (
        <section className={ui.cardStack}>
          {outcome?.error ? (
            <p className={ui.error} role="alert">
              {outcome.error}
            </p>
          ) : (
            <p className={ui.p}>No recent try for this app.</p>
          )}
        </section>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <form action={startTrySignIn.bind(null, orgId, appId)}>
          <button className={ui.secondary} type="submit">
            Try again
          </button>
        </form>
        <Link className={ui.a} href={`${here}?tab=start`}>
          Back to {app.name}
        </Link>
        <Link className={ui.a} href={`/orgs/${orgId}/users`}>
          Users
        </Link>
      </div>
    </>
  );
}
