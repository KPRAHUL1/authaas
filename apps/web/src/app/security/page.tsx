import type { Metadata } from 'next';
import { PageHero, Section } from '@/components/sections';
import { site } from '@/site';

export const metadata: Metadata = { title: 'Security' };

const controls = [
  {
    title: 'Phishing-resistant authentication',
    points: [
      'Passkeys (WebAuthn/FIDO2) bound to one auth domain per environment; a look-alike site cannot use them.',
      'User verification required on every ceremony; biometrics stay on the device.',
      'Challenges are random, expire in 5 minutes and are consumed before verification, so they cannot be replayed.',
    ],
  },
  {
    title: 'Protocol correctness',
    points: [
      'OpenID-certified libraries for the provider (oidc-provider) and the SDK (openid-client).',
      'Authorization Code + PKCE S256 only; the implicit flow and plain PKCE are rejected.',
      'Exact redirect-URI matching; codes are single-use and expire in 60 seconds; replaying a code revokes its tokens.',
      'Refresh tokens rotate; reusing an old one revokes the whole grant.',
    ],
  },
  {
    title: 'Tenant isolation and access control',
    points: [
      'Every organization route checks membership; non-members get "not found", so IDs cannot be probed.',
      'Owner, Admin and Member permissions are enforced by the API on every request.',
      'Automated tests attack every organization route from another tenant on every change.',
    ],
  },
  {
    title: 'Data protection',
    points: [
      'We never store passwords, biometric data or private keys of passkeys.',
      'Client secrets and invitation tokens are stored only as SHA-256 hashes; one-time codes are hashed and expire.',
      'Token-signing keys are encrypted at rest with a dedicated KMS key; data at rest and in transit is encrypted.',
      'Each organization receives a different, unlinkable user identifier for the same person.',
      'Tokens, cookies and query strings are never written to logs.',
    ],
  },
  {
    title: 'Abuse prevention and monitoring',
    points: [
      'Rate limits per IP, per address and per client, shared across all servers.',
      'Account recovery answers identically whether or not an address is registered.',
      'Security alerts are sent to every verified contact after recovery and passkey changes.',
      'An append-only audit log records authentication, consent and administrative events.',
    ],
  },
];

export default function Security() {
  return (
    <>
      <PageHero
        eyebrow="Security"
        title="Security is the product"
        lead="Identity is the front door to your customers' data. Here is exactly how we protect it, and what we do not claim."
      />
      <Section className="py-14">
        <div className="grid gap-6 md:grid-cols-2">
          {controls.map((c) => (
            <div key={c.title} className="rounded-2xl border border-slate-200 p-6">
              <h2 className="text-lg font-semibold text-slate-900">{c.title}</h2>
              <ul className="mt-4 flex flex-col gap-2.5">
                {c.points.map((p) => (
                  <li key={p} className="flex gap-2.5 leading-relaxed text-slate-600">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-600" />
                    {p}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
            <h2 className="text-lg font-semibold text-amber-950">What we do not claim</h2>
            <p className="mt-3 leading-relaxed text-amber-950/80">
              {site.name} is pre-launch. We are not yet SOC 2 or ISO 27001 certified, and the
              platform has not yet completed an independent penetration test or the OpenID
              Foundation conformance suite. We will publish results here when they are complete, and
              never before.
            </p>
          </div>
        </div>
      </Section>

      <Section id="disclosure" className="pt-0">
        <div className="rounded-2xl border border-slate-200 p-8">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Report a vulnerability
          </h2>
          <p className="mt-3 max-w-3xl leading-relaxed text-slate-600">
            If you believe you have found a security issue, email{' '}
            <a className="text-blue-600 hover:underline" href={`mailto:${site.securityEmail}`}>
              {site.securityEmail}
            </a>{' '}
            with steps to reproduce. Please do not access other users&apos; data, degrade the
            service or publicly disclose the issue before we have had a reasonable time to fix it.
            We will acknowledge your report and keep you updated.
          </p>
        </div>
      </Section>
    </>
  );
}
