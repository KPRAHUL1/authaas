import { Code, CopyValue } from '@/components/copy';
import { apiSnippets, jwksUrl } from '@/lib/snippets';
import { ui } from '@/lib/ui';

/** An API's values and the code to verify its access tokens (wizard done step and API page). */
export function ApiDetails({
  identifier,
  issuer,
  docsUrl,
}: {
  identifier: string;
  issuer: string;
  docsUrl: string;
}) {
  return (
    <>
      <section className={ui.cardStack} aria-labelledby="api-values-heading">
        <h2 id="api-values-heading" className={ui.h2}>
          Your API’s values
        </h2>
        <dl className="m-0 grid gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]">
          <dt className={ui.dt}>Identifier (audience)</dt>
          <dd className={ui.dd}>
            <CopyValue id="api-identifier" value={identifier} label="API identifier" />
          </dd>
          <dt className={ui.dt}>Issuer</dt>
          <dd className={ui.dd}>
            <CopyValue value={issuer} label="issuer URL" />
          </dd>
          <dt className={ui.dt}>JWKS URL</dt>
          <dd className={ui.dd}>
            <CopyValue value={jwksUrl(issuer)} label="JWKS URL" />
          </dd>
        </dl>
        <p className={ui.muted}>
          Apps in this organization ask for a token with{' '}
          <code className={ui.code}>resource={identifier}</code>. They get a signed JWT (15 minutes)
          whose <code className={ui.code}>aud</code> is this identifier and whose{' '}
          <code className={ui.code}>sub</code> is the same user id the apps see. Apps in other
          organizations are refused.
        </p>
      </section>

      <section className={ui.cardStack} aria-labelledby="api-code-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="api-code-heading" className={ui.h2}>
            Verify tokens in your API
          </h2>
          <a className={ui.a} href={`${docsUrl}/guides/protect-api/`}>
            Read the API guide →
          </a>
        </div>
        {apiSnippets(issuer, identifier).map((b) => (
          <Code key={b.title} block={b} />
        ))}
      </section>
    </>
  );
}
