import { BrandShield } from '@/components/brand-shield';
import { FlowDiagram } from '@/components/flow-diagram';
import { Reveal, Stagger, StaggerItem, WordReveal } from '@/components/motion';
import { PasskeyDemo } from '@/components/passkey-demo';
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

// 2. On /callback: verified tokens, no passwords anywhere
const session = await auth.finishLogin(callbackUrl, transaction);`;

const STANDARDS = [
  'WebAuthn',
  'FIDO2 passkeys',
  'OpenID Connect',
  'OAuth 2.0',
  'PKCE S256',
  'RFC 9700',
  'Pairwise subjects',
  'JWKS rotation',
  'RFC 8252 native apps',
];

const steps = [
  {
    n: '01',
    title: 'Register your app',
    text: 'Create an organization, add your app and its exact redirect URL. A client ID in seconds.',
  },
  {
    n: '02',
    title: 'Redirect to hosted login',
    text: 'Users sign up and sign in with a passkey on our hosted page. You never touch a credential.',
  },
  {
    n: '03',
    title: 'Receive standard OIDC',
    text: 'Exchange a one-time code for verified tokens with PKCE, using our SDK or any certified library.',
  },
];

export default function Home() {
  return (
    <>
      {/* ─── Hero ─────────────────────────────────────────────────────────── */}
      <div className="grain relative overflow-hidden">
        <div className="bg-grid absolute inset-0" aria-hidden />
        <div
          className="absolute -top-56 left-1/2 h-160 w-240 -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(31_75_255/0.12),transparent)]"
          aria-hidden
        />
        <div className="relative mx-auto grid max-w-6xl items-center gap-16 px-5 pt-20 pb-24 lg:grid-cols-[1.15fr_1fr] lg:pt-28">
          <div>
            <Reveal y={10}>
              <a
                href="/docs/"
                className="group inline-flex items-center gap-2 rounded-full border border-line bg-white/80 py-1 pr-3 pl-1 text-sm text-ink-soft backdrop-blur transition hover:border-cobalt/40"
              >
                <span className="rounded-full bg-amber px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">
                  NEW
                </span>
                Consent screen and team roles are live
                <span className="transition-transform group-hover:translate-x-0.5">→</span>
              </a>
            </Reveal>
            <WordReveal
              text="Sign-in without passwords, for every app you build."
              className="mt-7 font-display text-[clamp(2.8rem,6.4vw,5.4rem)] leading-[0.98] font-semibold tracking-[-0.035em] text-ink"
            />
            <Reveal delay={0.45}>
              <p className="mt-7 max-w-xl text-lg leading-relaxed text-ink-soft sm:text-xl">
                {site.name} gives your users phishing-resistant{' '}
                <strong className="font-semibold text-ink">passkeys</strong> and your team standard{' '}
                <strong className="font-semibold text-ink">OpenID Connect</strong>: hosted pages,
                SDKs, organizations, consent and an audit log.
              </p>
            </Reveal>
            <Reveal delay={0.6}>
              <div className="mt-9 flex flex-wrap items-center gap-3">
                <ButtonLink href={site.portalUrl}>Start building</ButtonLink>
                <ButtonLink href="/docs/quickstart/" variant="secondary">
                  Read the quickstart
                </ButtonLink>
              </div>
              <p className="mt-5 text-sm text-ink-soft/80">
                Or try the{' '}
                <a
                  href={site.demoUrl}
                  className="font-medium text-cobalt underline decoration-cobalt/30 underline-offset-4 hover:decoration-cobalt"
                >
                  live demo app
                </a>{' '}
                with your own fingerprint.
              </p>
            </Reveal>
          </div>
          <PasskeyDemo />
        </div>
      </div>

      {/* ─── Standards marquee ────────────────────────────────────────────── */}
      <div className="relative overflow-hidden border-y border-line bg-white py-5 mask-[linear-gradient(90deg,transparent,black_12%,black_88%,transparent)]">
        <div className="animate-marquee flex w-max gap-12 whitespace-nowrap">
          {[...STANDARDS, ...STANDARDS].map((s, i) => (
            <span
              key={i}
              className="flex items-center gap-12 font-mono text-sm tracking-wide text-ink-soft"
            >
              {s}
              <span className="h-1.5 w-1.5 rotate-45 bg-cobalt/60" />
            </span>
          ))}
        </div>
      </div>

      {/* ─── How it works ─────────────────────────────────────────────────── */}
      <Section>
        <div className="grid items-end gap-10 lg:grid-cols-2">
          <SectionTitle
            eyebrow="How it works"
            title="Three steps from zero to passwordless."
            lead="Hosted login keeps every credential off your servers, and keeps your app compatible with any OpenID Connect library."
          />
          <Stagger className="grid gap-4">
            {steps.map((s) => (
              <StaggerItem key={s.n}>
                <div className="group flex gap-5 rounded-2xl border border-line bg-white p-5 transition hover:border-cobalt/40">
                  <span className="font-mono text-sm font-semibold text-cobalt">{s.n}</span>
                  <div>
                    <h3 className="font-display text-lg font-semibold text-ink">{s.title}</h3>
                    <p className="mt-1 leading-relaxed text-ink-soft">{s.text}</p>
                  </div>
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        </div>
        <Reveal className="mt-14">
          <FlowDiagram />
        </Reveal>
      </Section>

      {/* ─── Features (bento) ─────────────────────────────────────────────── */}
      <div className="border-y border-line bg-[linear-gradient(180deg,#fafbff,white)]">
        <Section>
          <SectionTitle
            eyebrow="Everything included"
            title="The identity layer, done properly."
            lead="Security controls are part of the foundation, never an upgrade."
          />
          <Stagger className="mt-14 grid gap-5 md:grid-cols-6">
            <StaggerItem className="md:col-span-4">
              <FeatureCard
                title="Passkeys first"
                icon={icons.key}
                className="bg-[radial-gradient(120%_120%_at_100%_0%,#eef2ff,white_55%)]"
              >
                Discoverable WebAuthn credentials with user verification. Biometrics never leave the
                device; we verify a cryptographic signature bound to one auth domain, so look-alike
                sites get nothing.
              </FeatureCard>
            </StaggerItem>
            <StaggerItem className="md:col-span-2">
              <FeatureCard title="Hosted login" icon={icons.window}>
                Sign-in, sign-up, consent and recovery on one fixed, branded auth domain.
              </FeatureCard>
            </StaggerItem>
            <StaggerItem className="md:col-span-2">
              <FeatureCard title="Standard OIDC" icon={icons.code}>
                Code + PKCE S256 only, discovery, JWKS, refresh rotation and logout.
              </FeatureCard>
            </StaggerItem>
            <StaggerItem className="md:col-span-2">
              <FeatureCard title="Teams and roles" icon={icons.users}>
                Owner, Admin and read-only Member, enforced server-side. Email-bound invites.
              </FeatureCard>
            </StaggerItem>
            <StaggerItem className="md:col-span-2">
              <FeatureCard title="Privacy by design" icon={icons.eye}>
                A different user ID per organization. Email only after consent.
              </FeatureCard>
            </StaggerItem>
          </Stagger>
        </Section>
      </div>

      {/* ─── Code ─────────────────────────────────────────────────────────── */}
      <Section>
        <div className="grid items-center gap-14 lg:grid-cols-2">
          <div>
            <SectionTitle
              eyebrow="For developers"
              title="A dozen lines. Zero passwords."
              lead="Our Node SDK wraps the OpenID-certified openid-client. PKCE, state and nonce are always on, and you can swap in any certified library later."
            />
            <Reveal delay={0.2} className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/docs/reference/sdk-node/" variant="secondary">
                SDK reference
              </ButtonLink>
              <ButtonLink href="/docs/guides/express/" variant="secondary">
                Express guide
              </ButtonLink>
            </Reveal>
          </div>
          <Reveal delay={0.1}>
            <div className="overflow-hidden rounded-3xl bg-ink shadow-[0_40px_100px_-30px_rgb(11_13_18/0.55)] ring-1 ring-ink/10">
              <div className="flex items-center gap-2 border-b border-white/10 px-5 py-3.5">
                <span className="h-3 w-3 rounded-full bg-[#ff5f57]" />
                <span className="h-3 w-3 rounded-full bg-[#febc2e]" />
                <span className="h-3 w-3 rounded-full bg-[#28c840]" />
                <span className="ml-3 font-mono text-xs text-white/50">server.ts</span>
              </div>
              <pre className="overflow-x-auto p-6 font-mono text-[13px] leading-relaxed text-slate-200">
                {snippet}
              </pre>
            </div>
          </Reveal>
        </div>
      </Section>

      {/* ─── Security strip ───────────────────────────────────────────────── */}
      <div className="relative overflow-hidden bg-ink text-white">
        <div
          className="absolute inset-0 bg-[radial-gradient(60%_80%_at_80%_0%,rgb(31_75_255/0.35),transparent)]"
          aria-hidden
        />
        <Section className="relative">
          <div className="grid gap-12 lg:grid-cols-[1fr_1.3fr]">
            <Reveal>
              <BrandShield size={96} className="mb-6" />
              <p className="font-mono text-[12px] tracking-[0.18em] text-amber uppercase">
                Security
              </p>
              <h2 className="mt-4 font-display text-4xl leading-[1.05] font-semibold tracking-tight sm:text-5xl">
                Every rule has a test that attacks it.
              </h2>
              <p className="mt-5 text-lg leading-relaxed text-white/70">
                OpenID-certified libraries instead of hand-written protocol code, and automated
                attacks on tenant isolation, replay, consent bypass and role escalation on every
                change.
              </p>
              <div className="mt-8">
                <a
                  href="/security/"
                  className="group inline-flex items-center gap-1.5 font-medium text-white"
                >
                  How we protect your users
                  <span className="transition-transform group-hover:translate-x-1">→</span>
                </a>
              </div>
            </Reveal>
            <Stagger className="grid gap-px overflow-hidden rounded-2xl bg-white/10 sm:grid-cols-2">
              {[
                ['Phishing-resistant', 'Origin and RP ID pinned to the auth domain'],
                ['Replay-proof', 'Single-use challenges, codes and one-time codes'],
                ['Tenant-isolated', 'Every organization route attacked in CI'],
                ['Rate-limited', 'Per IP, per address and per client'],
                ['Encrypted keys', 'Signing keys wrapped by KMS at rest'],
                ['No enumeration', 'Recovery answers the same for any address'],
              ].map(([t, d]) => (
                <StaggerItem key={t} className="bg-ink p-6">
                  <p className="font-display font-semibold">{t}</p>
                  <p className="mt-1.5 text-sm text-white/60">{d}</p>
                </StaggerItem>
              ))}
            </Stagger>
          </div>
        </Section>
      </div>

      {/* ─── CTA ──────────────────────────────────────────────────────────── */}
      <Section>
        <Reveal>
          <div className="relative overflow-hidden rounded-4xl border border-line bg-[radial-gradient(90%_140%_at_50%_0%,#eef2ff,white_60%)] px-8 py-20 text-center">
            <div className="bg-grid absolute inset-0 opacity-70" aria-hidden />
            <div className="relative">
              <BrandShield size={150} className="mb-6" />
              <div>
                <Eyebrow>Get started</Eyebrow>
              </div>
              <h2 className="mx-auto mt-5 max-w-2xl font-display text-4xl leading-[1.05] font-semibold tracking-tight text-ink sm:text-6xl">
                Ship <span className="text-shine">passwordless</span> login this week.
              </h2>
              <p className="mx-auto mt-5 max-w-xl text-lg text-ink-soft">
                Create an account, register an app and follow the quickstart to sign in with your
                first passkey.
              </p>
              <div className="mt-9 flex flex-wrap justify-center gap-3">
                <ButtonLink href={site.portalUrl}>Create an account</ButtonLink>
                <ButtonLink href="/docs/" variant="secondary">
                  Browse the docs
                </ButtonLink>
              </div>
            </div>
          </div>
        </Reveal>
      </Section>
    </>
  );
}
