import {
  ButtonLink,
  Eyebrow,
  FeatureCard,
  icons,
  Section,
  SectionTitle,
} from '@/components/sections';
import { site } from '@/site';

const snippet = `import { createAuthClient } from '@authaas/sdk-node';

const auth = await createAuthClient({
  issuer: '${site.issuer}',
  clientId: process.env.AUTHAAS_CLIENT_ID,
  clientSecret: process.env.AUTHAAS_CLIENT_SECRET,
  redirectUri: 'https://app.example.com/callback',
});

// 1. Send the user to hosted login
const { url, transaction } = await auth.startLogin();

// 2. Back on /callback: verified tokens, no passwords anywhere
const session = await auth.finishLogin(callbackUrl, transaction);`;

const steps = [
  {
    n: '1',
    title: 'Register your app',
    text: 'Create an organization in the developer portal, add your app and its exact redirect URL. You get a client ID in seconds.',
  },
  {
    n: '2',
    title: 'Redirect to hosted login',
    text: 'Your users sign up and sign in with a passkey (fingerprint, face or screen lock) on our hosted page. You never handle a credential.',
  },
  {
    n: '3',
    title: 'Receive a standard OIDC result',
    text: 'Your backend exchanges a one-time code for verified tokens with PKCE, using our SDK or any certified OpenID Connect library.',
  },
];

export default function Home() {
  return (
    <>
      {/* Hero */}
      <div className="border-b border-slate-100">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 pt-20 pb-20 lg:grid-cols-2">
          <div>
            <Eyebrow>Passkeys · OpenID Connect · Hosted login</Eyebrow>
            <h1 className="mt-4 text-4xl leading-[1.1] font-semibold tracking-tight text-slate-900 sm:text-6xl">
              Sign-in without passwords, for every app you build.
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-600">
              {site.name} gives your users phishing-resistant passkey login and gives your team
              standard OpenID Connect: hosted pages, SDKs, organizations, consent and an audit log,
              without building identity infrastructure yourself.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href={site.portalUrl}>Start building</ButtonLink>
              <ButtonLink href="/docs/quickstart/" variant="secondary">
                Read the quickstart
              </ButtonLink>
            </div>
            <p className="mt-4 text-sm text-slate-500">
              Try it now: the{' '}
              <a href={site.demoUrl} className="text-blue-600 hover:underline">
                demo app
              </a>{' '}
              signs you in with a passkey.
            </p>
          </div>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 shadow-[0_20px_60px_rgba(15,23,42,0.15)]">
            <div className="flex items-center gap-1.5 border-b border-slate-800 px-4 py-3">
              <span className="h-3 w-3 rounded-full bg-slate-700" />
              <span className="h-3 w-3 rounded-full bg-slate-700" />
              <span className="h-3 w-3 rounded-full bg-slate-700" />
              <span className="ml-3 font-mono text-xs text-slate-400">server.ts</span>
            </div>
            <pre className="overflow-x-auto p-5 font-mono text-[13px] leading-relaxed text-slate-100">
              {snippet}
            </pre>
          </div>
        </div>
      </div>

      {/* How it works */}
      <Section>
        <SectionTitle
          eyebrow="How it works"
          title="Three steps from zero to passwordless"
          lead="Hosted login is the default integration. It keeps credentials off your servers and keeps your app compatible with any OpenID Connect library."
        />
        <ol className="mt-12 grid gap-6 md:grid-cols-3">
          {steps.map((s) => (
            <li key={s.n} className="rounded-2xl border border-slate-200 p-6">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-600 font-semibold text-white">
                {s.n}
              </span>
              <h3 className="mt-4 text-lg font-semibold text-slate-900">{s.title}</h3>
              <p className="mt-2 leading-relaxed text-slate-600">{s.text}</p>
            </li>
          ))}
        </ol>
      </Section>

      {/* Features */}
      <div className="border-y border-slate-100 bg-slate-50/60">
        <Section>
          <SectionTitle
            eyebrow="Everything included"
            title="The identity layer, done properly"
            lead="Security controls are part of the foundation, not an upgrade."
          />
          <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            <FeatureCard title="Passkeys first" icon={icons.key}>
              Discoverable WebAuthn credentials with user verification. Biometrics never leave the
              device; we verify a cryptographic signature.
            </FeatureCard>
            <FeatureCard title="Hosted login" icon={icons.window}>
              Sign-in, passkey-first sign-up, consent and account recovery on one fixed, branded
              auth domain.
            </FeatureCard>
            <FeatureCard title="Standard OIDC" icon={icons.code}>
              Authorization Code + PKCE S256 only. Discovery, JWKS, UserInfo, refresh rotation and
              logout work with any certified library.
            </FeatureCard>
            <FeatureCard title="Organizations and roles" icon={icons.users}>
              Owner, Admin and read-only Member roles, enforced server-side. Invite teammates with
              single-use, email-bound links.
            </FeatureCard>
            <FeatureCard title="Privacy by design" icon={icons.eye}>
              Each organization sees a different user ID for the same person, and apps get email
              only after the user consents.
            </FeatureCard>
            <FeatureCard title="Audit log" icon={icons.list}>
              Sign-ins, recoveries, consent decisions and admin changes are recorded in an
              append-only log you can review per organization.
            </FeatureCard>
          </div>
          <div className="mt-10">
            <ButtonLink href="/features/" variant="secondary">
              Explore all features
            </ButtonLink>
          </div>
        </Section>
      </div>

      {/* Security */}
      <Section>
        <div className="grid items-start gap-12 lg:grid-cols-2">
          <SectionTitle
            eyebrow="Security"
            title="Built on open standards, verified by tests"
            lead="We use OpenID-certified libraries instead of hand-written protocol code, and every security rule has an automated test that attacks it."
          />
          <ul className="grid gap-4 sm:grid-cols-2">
            {[
              ['WebAuthn / FIDO2', 'Origin and RP ID pinned to the auth domain'],
              ['OpenID Connect', 'Code + PKCE S256, exact redirect matching'],
              ['Tenant isolation', 'Every org route attacked in CI'],
              ['Rate limiting', 'Per IP, per address and per client'],
              ['Encryption', 'Signing keys wrapped by KMS at rest'],
              ['No enumeration', 'Recovery answers the same for any address'],
            ].map(([t, d]) => (
              <li key={t} className="rounded-xl border border-slate-200 p-4">
                <p className="font-semibold text-slate-900">{t}</p>
                <p className="mt-1 text-sm text-slate-600">{d}</p>
              </li>
            ))}
          </ul>
        </div>
      </Section>

      {/* CTA */}
      <Section className="pt-0">
        <div className="rounded-3xl bg-blue-600 px-8 py-14 text-center text-white">
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Ship passwordless login this week
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-lg text-blue-100">
            Create an account, register an app and follow the quickstart to sign in with your first
            passkey.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a
              href={site.portalUrl}
              className="rounded-lg bg-white px-5 py-3 font-medium text-blue-700 hover:bg-blue-50"
            >
              Create an account
            </a>
            <a
              href="/docs/"
              className="rounded-lg border border-blue-300 px-5 py-3 font-medium text-white hover:bg-blue-500"
            >
              Browse the docs
            </a>
          </div>
        </div>
      </Section>
    </>
  );
}
