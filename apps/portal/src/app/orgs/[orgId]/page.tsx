import { cookies } from 'next/headers';
import Link from 'next/link';
import { dismissChecklist } from '@/app/actions';
import { EmptyState, PageHeader, ReadOnlyNote } from '@/components/page';
import {
  api,
  getOrg,
  type Application,
  type Invitation,
  type Member,
  type OrgUserPage,
} from '@/lib/api';
import { TYPE_LABELS } from '@/lib/snippets';
import { ui } from '@/lib/ui';

interface Step {
  label: string;
  done: boolean;
  optional?: boolean;
  hint: string;
  href?: string;
  cta?: string;
}

export default async function OrganizationPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const base = `/orgs/${orgId}`;
  const [org, apps, { users, nextOffset }, members] = await Promise.all([
    getOrg(orgId),
    api<Application[]>(`/v1/organizations/${orgId}/applications`),
    api<OrgUserPage>(`/v1/organizations/${orgId}/users?limit=100`),
    api<Member[]>(`/v1/organizations/${orgId}/members`),
  ]);
  const canManage = org.role !== 'MEMBER';
  // Members cannot list invitations; for them a teammate counts once someone has joined.
  const invitations = canManage
    ? await api<Invitation[]>(`/v1/organizations/${orgId}/invitations`)
    : [];
  // Checklist links go to an app that signs users in (an API has no redirect URL).
  const first = apps.find((a) => a.type !== 'API') ?? apps[0];

  const steps: Step[] = [
    { label: 'Organization created', done: true, hint: `${org.name} is set up.` },
    {
      label: 'App registered',
      done: apps.length > 0,
      hint: 'Register the app your users will sign in to.',
      ...(canManage && { href: `/onboarding?org=${orgId}&step=type`, cta: 'Register an app' }),
    },
    {
      label: 'Redirect URL set',
      done: apps.some((a) => a.redirectUris.length > 0),
      hint: 'Where Authora sends users back after they sign in.',
      ...(first && { href: `${base}/apps/${first.id}?tab=settings`, cta: 'Open settings' }),
    },
    {
      label: 'First sign-in received',
      done: users.length > 0,
      hint: 'Run the getting-started snippet and sign in to your app once.',
      ...(first && { href: `${base}/apps/${first.id}?tab=start`, cta: 'Get the snippet' }),
    },
    {
      label: 'Teammate invited',
      optional: true,
      done: members.length > 1 || invitations.length > 0,
      hint: 'Give a colleague access to this organization.',
      ...(canManage && { href: `${base}/members`, cta: 'Invite someone' }),
    },
  ];
  const required = steps.filter((s) => !s.optional);
  const dismissed = (await cookies()).get(`checklist_${orgId}`)?.value === 'hidden';
  const showChecklist = !dismissed && required.some((s) => !s.done);

  return (
    <>
      <PageHeader
        title={org.name}
        crumb="Overview"
        badge={<span className={ui.badge}>{org.role.toLowerCase()}</span>}
        description="Set up sign-in for your apps and see how this organization is doing."
      />

      {!canManage && (
        <ReadOnlyNote>
          You have read-only access. Ask an admin or owner to register apps or invite people.
        </ReadOnlyNote>
      )}

      {showChecklist && (
        <section className={ui.cardStack} aria-labelledby="checklist-heading" id="setup-checklist">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="checklist-heading" className={ui.h2}>
              Set up sign-in
            </h2>
            <p className={ui.help}>
              {required.filter((s) => s.done).length} of {required.length} done
            </p>
          </div>
          <ol className="m-0 flex flex-col p-0">
            {steps.map((s) => (
              <li key={s.label} className={`${ui.listItem} list-none flex-wrap`}>
                <span
                  aria-hidden
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] ${
                    s.done ? 'bg-cobalt text-white' : 'border border-ink/20'
                  }`}
                >
                  {s.done ? '✓' : ''}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={s.done ? 'text-ink-soft line-through' : 'font-medium'}>
                    {s.label}
                  </span>
                  <span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span>
                  {s.optional && <span className={ui.help}> · optional</span>}
                  {!s.done && <span className={`block ${ui.help}`}>{s.hint}</span>}
                </span>
                {!s.done && s.href && (
                  <Link className={ui.a} href={s.href}>
                    {s.cta} →
                  </Link>
                )}
              </li>
            ))}
          </ol>
          <form action={dismissChecklist.bind(null, orgId)}>
            <button className={ui.linkButton} type="submit">
              Hide this checklist
            </button>
          </form>
        </section>
      )}

      <section className={ui.cardStack} aria-labelledby="apps-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="apps-heading" className={ui.h2}>
            Applications
          </h2>
          <Link className={ui.a} href={`${base}/apps`}>
            All applications →
          </Link>
        </div>
        {apps.length === 0 ? (
          <EmptyState title="No applications yet">
            <p>Register an app to get a client ID and a snippet to paste into your code.</p>
            {canManage && (
              <Link className={ui.primary} href={`/onboarding?org=${orgId}&step=type`}>
                Register an application
              </Link>
            )}
          </EmptyState>
        ) : (
          <ul className={ui.list}>
            {apps.slice(0, 5).map((a) => (
              <li key={a.id} className={ui.listItem}>
                <Link className={`${ui.a} flex-1`} href={`${base}/apps/${a.id}`}>
                  {a.name}
                </Link>
                <span className={ui.help}>{TYPE_LABELS[a.type]}</span>
                <span className={ui.badge}>{a.environment.toLowerCase()}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <Link className={ui.choice} href={`${base}/users`}>
          <span className="font-display text-2xl font-semibold">
            {nextOffset !== null ? '100+' : users.length}
          </span>
          <span className={ui.muted}>
            {users.length === 1 ? 'user has' : 'users have'} signed in to your apps
          </span>
        </Link>
        <Link className={ui.choice} href={`${base}/members`}>
          <span className="font-display text-2xl font-semibold">{members.length}</span>
          <span className={ui.muted}>
            {members.length === 1 ? 'person' : 'people'} on the team
            {invitations.length > 0 && `, ${invitations.length} invited`}
          </span>
        </Link>
      </div>
    </>
  );
}
