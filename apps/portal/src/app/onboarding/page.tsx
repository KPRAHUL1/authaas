import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { createOrganization, registerApi, registerApplication } from '@/app/actions';
import { ApiDetails } from '@/components/api-details';
import { AppCreated, OrgNameForm, RegisterApiForm, RegisterAppForm } from '@/components/onboarding';
import { ReadOnlyNote } from '@/components/page';
import { api, getOrg, type Application, type Domain, type Organization } from '@/lib/api';
import { env } from '@/lib/env';
import { sessionStore } from '@/lib/session';
import { TYPE_LABELS, type AppType, type ClientType } from '@/lib/snippets';
import { ui } from '@/lib/ui';

const STEPS = ['Organization', 'App type', 'App details', 'Done'];

const CHOICES: {
  key: AppType;
  title: string;
  when: string;
  how: string;
}[] = [
  {
    key: 'WEB',
    title: 'Web app',
    when: 'A server-rendered app or backend, such as Express or Next.js.',
    how: 'Confidential: keeps a client secret on your server, plus PKCE.',
  },
  {
    key: 'SPA',
    title: 'Single-page app',
    when: 'A React, Vue or Svelte app that runs only in the browser, with no backend.',
    how: 'Public client: no secret, PKCE only.',
  },
  {
    key: 'NATIVE',
    title: 'Native / mobile app',
    when: 'An iOS, Android or desktop app that signs in through the system browser.',
    how: 'Public client: no secret, PKCE and a redirect the OS routes to your app.',
  },
  {
    key: 'API',
    title: 'API',
    when: 'A backend that only receives calls from your apps and needs to know who is calling.',
    how: 'Resource: verifies JWT access tokens from your apps, does not sign users in itself.',
  },
];

const DEFAULT_REDIRECT: Record<ClientType, string> = {
  WEB: 'http://localhost:8080/callback',
  SPA: 'http://localhost:5173/callback',
  NATIVE: 'com.example.myapp:/callback',
};

const isAppType = (v: string | undefined): v is ClientType =>
  v === 'WEB' || v === 'SPA' || v === 'NATIVE';

function Progress({ current }: { current: number }) {
  return (
    <ol aria-label="Setup steps" className="mb-8 flex flex-wrap gap-x-6 gap-y-2 p-0 text-sm">
      {STEPS.map((label, i) => (
        <li
          key={label}
          aria-current={i === current ? 'step' : undefined}
          className={`flex items-center gap-2 ${i === current ? 'font-medium text-ink' : 'text-ink-soft'}`}
        >
          <span
            aria-hidden
            className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-[12px] ${
              i < current
                ? 'bg-cobalt text-white'
                : i === current
                  ? 'border-2 border-cobalt text-cobalt'
                  : 'border border-line'
            }`}
          >
            {i < current ? '✓' : i + 1}
          </span>
          {label}
          {i < current && <span className="sr-only"> (done)</span>}
        </li>
      ))}
    </ol>
  );
}

function StepHeading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className={`${ui.h1} mb-2`}>{title}</h1>
      <p className={`${ui.muted} max-w-2xl`}>{children}</p>
    </div>
  );
}

/**
 * First-run setup: name the organization, choose the app type, register the app, then copy the
 * credentials and a snippet. The step lives in the URL (?step=), so back and refresh work.
 */
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string; step?: string; type?: string; app?: string }>;
}) {
  const { org: orgId, step, type, app: appId } = await searchParams;
  if (!(await sessionStore.get())) redirect('/auth/login?returnTo=/onboarding');

  if (!orgId) {
    return (
      <div className="mx-auto max-w-3xl">
        <Progress current={0} />
        <StepHeading title="Create your organization">
          An organization is your company or project. Your team, apps and audit log live in it.
        </StepHeading>
        <OrgNameForm action={createOrganization} />
        <p className={ui.muted}>
          <Link className={ui.a} href="/">
            Back to your organizations
          </Link>
        </p>
      </div>
    );
  }

  const org: Organization = await getOrg(orgId);
  const q = (s: string) => `/onboarding?org=${encodeURIComponent(orgId)}&step=${s}`;
  const skip = (
    <Link className={ui.a} href={`/orgs/${orgId}`}>
      Skip for now and go to {org.name}
    </Link>
  );

  if (step === 'done' && appId) {
    const app = await api<Application>(`/v1/organizations/${orgId}/applications/${appId}`);
    if (app.type === 'API' && app.identifier) {
      return (
        <div className="mx-auto max-w-3xl">
          <Progress current={3} />
          <StepHeading title="Your API is registered">
            Your apps can now ask for access tokens for {app.name}. Verify them in the API with the
            code below. These values are also on the API’s page any time.
          </StepHeading>
          <ApiDetails identifier={app.identifier} issuer={env.issuer} docsUrl={env.docsUrl} />
          <div className="flex flex-wrap gap-3">
            <Link className={ui.primary} href={`/orgs/${orgId}/apps/${app.id}`}>
              Open the API’s page
            </Link>
            <Link className={ui.secondary} href={`/onboarding?org=${orgId}&step=type`}>
              Register the app that calls it
            </Link>
          </div>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-3xl">
        <Progress current={3} />
        <StepHeading title="Your app is ready to sign users in">
          Paste these values into {app.name}. They are also on the app’s page any time.
        </StepHeading>
        <AppCreated
          orgId={orgId}
          appId={app.id}
          clientId={app.clientId}
          type={app.type as ClientType}
          redirectUri={app.redirectUris[0]}
          issuer={env.issuer}
          docsUrl={env.docsUrl}
        />
      </div>
    );
  }

  if (org.role === 'MEMBER') {
    return (
      <div className="mx-auto max-w-3xl">
        <Progress current={1} />
        <ReadOnlyNote>
          You have read-only access to {org.name}. Ask an admin or owner to register an app.
        </ReadOnlyNote>
        <p>{skip}</p>
      </div>
    );
  }

  if (step === 'app' && type === 'API') {
    const domains = await api<Domain[]>(`/v1/organizations/${orgId}/domains`);
    return (
      <div className="mx-auto max-w-3xl">
        <Progress current={2} />
        <StepHeading title="Register your API">
          Name it and choose its identifier. Your apps then ask for access tokens for it, and the
          API checks them itself, without calling Authora.
        </StepHeading>
        <RegisterApiForm
          action={registerApi.bind(null, orgId)}
          docsUrl={env.docsUrl}
          orgId={orgId}
          slug={org.slug}
          verifiedDomains={domains.filter((d) => d.verifiedAt).map((d) => d.domain)}
        />
        <p className="flex flex-wrap gap-4">
          <Link className={ui.a} href={q('type')}>
            ← Choose a different type
          </Link>
          {skip}
        </p>
      </div>
    );
  }

  if (step === 'app' && isAppType(type)) {
    return (
      <div className="mx-auto max-w-3xl">
        <Progress current={2} />
        <StepHeading title={`Register your ${TYPE_LABELS[type].toLowerCase()}`}>
          Give it a name and tell Authora where to send users after they sign in. You can add more
          redirect URLs later in Settings.
        </StepHeading>
        <RegisterAppForm
          action={registerApplication.bind(null, orgId, type)}
          orgId={orgId}
          type={type}
          defaultRedirect={DEFAULT_REDIRECT[type]}
          issuer={env.issuer}
          docsUrl={env.docsUrl}
        />
        <p className="flex flex-wrap gap-4">
          <Link className={ui.a} href={q('type')}>
            ← Choose a different type
          </Link>
          {skip}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Progress current={1} />
      <StepHeading title="What are you building?">
        Pick the kind of app that will sign users in to {org.name}. It decides whether the app gets
        a client secret.
      </StepHeading>
      <ul className="mb-6 grid gap-4 p-0 sm:grid-cols-2">
        {CHOICES.map((c) => (
          <li key={c.key} className="list-none">
            <Link href={`${q('app')}&type=${c.key}`} className={`${ui.choice} h-full`}>
              <span className="font-display text-[17px] font-semibold">{c.title}</span>
              <span className="text-[15px]">{c.when}</span>
              <span className={ui.help}>{c.how}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p>{skip}</p>
    </div>
  );
}
