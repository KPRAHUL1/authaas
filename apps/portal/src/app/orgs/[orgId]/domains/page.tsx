import { addDomain, removeDomain, verifyDomain } from '@/app/actions';
import { CopyValue } from '@/components/copy';
import { AddDomainForm, VerifyDomainButton } from '@/components/domain-forms';
import { ConfirmButton } from '@/components/forms';
import { EmptyState, PageHeader, ReadOnlyNote } from '@/components/page';
import { StepUpNotice } from '@/components/step-up';
import { api, getOrg, type Domain } from '@/lib/api';
import { env } from '@/lib/env';
import { ui } from '@/lib/ui';

/** Domains the organization proves it controls, for its https API identifiers (ADR 0009). */
export default async function DomainsPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const [org, domains] = await Promise.all([
    getOrg(orgId),
    api<Domain[]>(`/v1/organizations/${orgId}/domains`),
  ]);
  const canManage = org.role !== 'MEMBER';

  return (
    <>
      <PageHeader
        title="Domains"
        description={
          <>
            An API identifier such as <code className={ui.code}>https://api.example.com</code> can
            only be registered on a domain this organization has verified, or a subdomain of one.
            That way nobody else can take your API’s name. A domain is verified by one organization
            at a time.{' '}
            <a className={ui.a} href={`${env.docsUrl}/guides/protect-api/`}>
              About API identifiers
            </a>
          </>
        }
      />
      {!canManage && (
        <ReadOnlyNote>
          You have read-only access. Ask an admin or owner to add or verify domains.
        </ReadOnlyNote>
      )}
      {canManage && (
        <StepUpNotice returnTo={`/orgs/${orgId}/domains`}>
          Adding and removing domains needs a fresh check with your passkey.
        </StepUpNotice>
      )}

      {canManage && (
        <section className={ui.cardStack}>
          <h2 className={ui.h2}>Add a domain</h2>
          <p className={ui.muted}>
            Verifying <code className={ui.code}>example.com</code> also covers{' '}
            <code className={ui.code}>api.example.com</code> and every other subdomain. Use the
            punycode form (<code className={ui.code}>xn--…</code>) for international names.
          </p>
          <AddDomainForm action={addDomain.bind(null, orgId)} />
        </section>
      )}

      {domains.length === 0 ? (
        <EmptyState title="No domains yet">
          <p>
            Until you verify one, register APIs with a URN in your organization’s namespace, such as{' '}
            <code className={ui.code}>urn:{org.slug}:orders</code>, or with http://localhost in
            development.
          </p>
        </EmptyState>
      ) : (
        <ul className={ui.list}>
          {domains.map((d) => (
            <li key={d.id} className={ui.cardStack}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className={`${ui.h2} flex flex-wrap items-center gap-2`}>
                  {d.domain}
                  {d.verifiedAt ? (
                    <span className={ui.badge}>verified</span>
                  ) : (
                    <span className={ui.badgeBad}>not verified</span>
                  )}
                </h2>
                {canManage && (
                  <ConfirmButton
                    action={removeDomain.bind(null, orgId, d.id)}
                    label="Remove"
                    confirm={`Remove ${d.domain}? APIs already registered under it keep working; new ones can’t use it until it is verified again.`}
                  />
                )}
              </div>
              {d.verifiedAt ? (
                <p className={ui.muted}>
                  Verified on {new Date(d.verifiedAt).toLocaleDateString()}. You can register APIs
                  on {d.domain} and its subdomains.
                </p>
              ) : (
                <>
                  <p className={ui.p}>
                    Add this TXT record at your DNS provider, then choose Verify. New records can
                    take a few minutes (sometimes hours) to appear.
                  </p>
                  <dl className="m-0 grid gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]">
                    <dt className={ui.dt}>Type</dt>
                    <dd className={ui.dd}>
                      <code className={ui.code}>TXT</code>
                    </dd>
                    <dt className={ui.dt}>Name</dt>
                    <dd className={ui.dd}>
                      <CopyValue value={d.record.name} label={`record name for ${d.domain}`} />
                    </dd>
                    <dt className={ui.dt}>Value</dt>
                    <dd className={ui.dd}>
                      <CopyValue value={d.record.value} label={`record value for ${d.domain}`} />
                    </dd>
                  </dl>
                  {canManage && (
                    <VerifyDomainButton
                      action={verifyDomain.bind(null, orgId, d.id)}
                      domain={d.domain}
                    />
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
