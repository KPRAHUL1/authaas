import type { Metadata } from 'next';
import { ButtonLink, PageHero, Section } from '@/components/sections';
import { site } from '@/site';

export const metadata: Metadata = { title: 'Pricing' };

/** Placeholder plans: pricing is not decided yet (see the blueprint's open decisions). */
const plans = [
  {
    name: 'Developer',
    price: 'Preview access',
    desc: 'Build and test your integration.',
    features: ['Development applications', 'Hosted passkey login', 'Node SDK', 'Community support'],
    cta: 'Start building',
    highlight: false,
  },
  {
    name: 'Production',
    price: 'Pricing coming soon',
    desc: 'Run passwordless login for real users.',
    features: [
      'Production applications',
      'Organizations, roles and invitations',
      'Audit log',
      'Email support',
    ],
    cta: 'Join the preview',
    highlight: true,
  },
  {
    name: 'Enterprise',
    price: 'Talk to us',
    desc: 'For larger teams and stricter requirements.',
    features: [
      'Everything in Production',
      'Enterprise federation (planned)',
      'Dedicated support',
      'Security reviews',
    ],
    cta: 'Contact us',
    highlight: false,
  },
];

export default function Pricing() {
  return (
    <>
      <PageHero
        eyebrow="Pricing"
        title="Simple pricing, security on every plan"
        lead="Core authentication and security controls are never an upgrade. Plans differ by usage and support, not by how safe your users are."
      />
      <Section className="py-14">
        <div className="mb-8 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-950">
          <strong>Preview:</strong> {site.name} is not generally available yet, and final prices are
          not set. Plans below show what is included, not a commitment.
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          {plans.map((p) => (
            <div
              key={p.name}
              className={`flex flex-col rounded-2xl border p-7 ${
                p.highlight
                  ? 'border-blue-600 shadow-[0_12px_40px_rgba(37,99,235,0.15)]'
                  : 'border-slate-200'
              }`}
            >
              <h2 className="text-lg font-semibold text-slate-900">{p.name}</h2>
              <p className="mt-1 text-slate-500">{p.desc}</p>
              <p className="mt-6 text-2xl font-semibold text-slate-900">{p.price}</p>
              <ul className="mt-6 flex flex-1 flex-col gap-3">
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2.5 text-slate-700">
                    <svg
                      viewBox="0 0 20 20"
                      className="mt-0.5 h-5 w-5 shrink-0 text-blue-600"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path d="M7.7 13.3 4.4 10l-1.4 1.4 4.7 4.7 9.4-9.4-1.4-1.4z" />
                    </svg>
                    {f}
                  </li>
                ))}
              </ul>
              <div className="mt-8">
                <ButtonLink
                  href={p.name === 'Enterprise' ? '/contact/' : site.portalUrl}
                  variant={p.highlight ? 'primary' : 'secondary'}
                >
                  {p.cta}
                </ButtonLink>
              </div>
            </div>
          ))}
        </div>
      </Section>
      <Section className="pt-0">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Questions</h2>
        <dl className="mt-6 grid gap-8 md:grid-cols-2">
          {[
            [
              'Are security features limited on lower plans?',
              'No. Passkeys, PKCE, rate limiting, tenant isolation, consent and audit logging are part of every plan.',
            ],
            [
              'What will pricing be based on?',
              'We are still deciding between monthly active users and successful sign-ins. We will publish it before general availability.',
            ],
            [
              'Can I move my users later?',
              'Yes. Integrations use standard OpenID Connect, so your app is not locked to our SDK.',
            ],
            [
              'Do my users need an app?',
              'No. Passkeys are built into modern browsers and operating systems.',
            ],
          ].map(([q, a]) => (
            <div key={q}>
              <dt className="font-semibold text-slate-900">{q}</dt>
              <dd className="mt-2 leading-relaxed text-slate-600">{a}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
  );
}
