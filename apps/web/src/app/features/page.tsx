import type { Metadata } from 'next';
import { ButtonLink, PageHero, Section } from '@/components/sections';
import { site } from '@/site';

export const metadata: Metadata = { title: 'Features' };

const groups = [
  {
    title: 'For your users',
    items: [
      [
        'Passkey sign-in',
        'Fingerprint, face or device PIN. Synced passkeys work across a user’s devices; cross-device sign-in uses the browser’s built-in QR flow.',
      ],
      [
        'Passkey-first sign-up',
        'No password and no mandatory email. Users create a passkey, then may add a recovery email or phone.',
      ],
      [
        'Account recovery',
        'Verified email or phone with a one-time code, then a new passkey. Every recovery is rate-limited, notified and audited.',
      ],
      [
        'Clear consent',
        'Users see which app is asking and what it will receive, choose Allow or Deny, and can remove access later.',
      ],
      [
        'One identity, many apps',
        'A single AuthaaS account signs users in to every app that uses AuthaaS, while each company sees a different user ID.',
      ],
      [
        'Sessions they control',
        'Users review passkeys, recovery methods, connected apps and sessions, and revoke any of them.',
      ],
    ],
  },
  {
    title: 'For your developers',
    items: [
      [
        'Hosted login',
        'Redirect to our auth domain and get the user back with a code. No UI to build, no credentials to store.',
      ],
      [
        'Standard OpenID Connect',
        'Discovery, JWKS, UserInfo, refresh-token rotation, revocation and RP-initiated logout. Works with any certified client library.',
      ],
      [
        'Node SDK',
        'Login, callback validation, refresh, UserInfo and logout in a few lines, built on the certified openid-client.',
      ],
      [
        'Strict by default',
        'Authorization Code + PKCE S256 only, exact redirect matching, no implicit flow, short-lived single-use codes.',
      ],
      [
        'Sandbox environments',
        'Development apps allow http://localhost redirects; production apps require HTTPS.',
      ],
      [
        'Stable error codes',
        'Every API error carries a machine-readable code and a request ID you can quote to support.',
      ],
    ],
  },
  {
    title: 'For your organization',
    items: [
      [
        'Organizations',
        'Group applications, teammates and audit history per company or product line.',
      ],
      [
        'Roles',
        'Owner, Admin and read-only Member, enforced by the API on every request, not just hidden in the UI.',
      ],
      [
        'Invitations',
        'Single-use, 7-day links bound to a verified email address. A forwarded link is useless to anyone else.',
      ],
      [
        'Secret management',
        'Client secrets are shown once, stored only as hashes and rotated with one click.',
      ],
      [
        'Audit log',
        'Append-only history of sign-ins, recoveries, consent decisions and administrative changes.',
      ],
      [
        'Users view',
        'See who signed in to your apps by their organization-specific identifier, with first and last seen times.',
      ],
    ],
  },
];

export default function Features() {
  return (
    <>
      <PageHero
        eyebrow="Features"
        title="Everything you need for passwordless login"
        lead="Hosted pages, standards-based protocols and the administration your team needs, with security controls on every plan."
      />
      {groups.map((g) => (
        <Section key={g.title} className="py-14">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">{g.title}</h2>
          <dl className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {g.items.map(([t, d]) => (
              <div key={t} className="border-l-2 border-blue-600 pl-4">
                <dt className="font-semibold text-slate-900">{t}</dt>
                <dd className="mt-1.5 leading-relaxed text-slate-600">{d}</dd>
              </div>
            ))}
          </dl>
        </Section>
      ))}
      <Section className="pt-6">
        <div className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-slate-200 p-8 md:flex-row md:items-center">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">See it in a real app</h2>
            <p className="mt-1 text-slate-600">
              The demo app is a complete AuthaaS integration you can sign in to right now.
            </p>
          </div>
          <div className="flex gap-3">
            <ButtonLink href={site.demoUrl}>Open the demo</ButtonLink>
            <ButtonLink href="/docs/quickstart/" variant="secondary">
              Quickstart
            </ButtonLink>
          </div>
        </div>
      </Section>
    </>
  );
}
