import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/page';
import { getMe } from '@/lib/api';
import { sessionStore } from '@/lib/session';
import { ui } from '@/lib/ui';

const gridBg =
  'bg-[linear-gradient(to_right,rgb(11_13_18/0.045)_1px,transparent_1px),linear-gradient(to_bottom,rgb(11_13_18/0.045)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_40%,black_40%,transparent_100%)]';

export default async function Home() {
  if (!(await sessionStore.get())) {
    return (
      <section className={ui.hero}>
        <div className={`absolute inset-0 -z-10 ${gridBg}`} aria-hidden />
        <div
          className="absolute -top-40 left-1/2 -z-10 h-120 w-176 -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(31_75_255/0.14),transparent)]"
          aria-hidden
        />
        <p className="font-mono text-xs tracking-[0.18em] text-cobalt uppercase">
          Developer portal
        </p>
        <h1 className="max-w-3xl font-display text-5xl leading-[1.02] font-semibold tracking-tight sm:text-6xl">
          Passwordless authentication for your apps
        </h1>
        <p className="max-w-xl text-lg leading-relaxed text-ink-soft">
          Register an application, point it at hosted login, and your users sign in with passkeys.
        </p>
        <a className={`${ui.primary} px-7 py-3.5 text-base`} href="/auth/login" id="portal-login">
          Sign in to the developer portal <span aria-hidden>→</span>
        </a>
        <p className="text-sm text-ink-soft/80">
          No password. Your fingerprint, face or screen lock.
        </p>
      </section>
    );
  }

  const me = await getMe();
  // First run: nothing to list yet, so start the setup wizard.
  if (me.memberships.length === 0) redirect('/onboarding');

  return (
    <>
      <PageHeader
        title="Organizations"
        description="Pick an organization to manage its apps, users and team, or create a new one for another company or project."
        actions={
          <Link className={ui.primary} href="/onboarding">
            New organization
          </Link>
        }
      />
      <ul className="grid gap-4 p-0 sm:grid-cols-2">
        {me.memberships.map((m) => (
          <li key={m.organization.id} className="list-none">
            <Link
              href={`/orgs/${m.organization.id}`}
              className="group flex items-center gap-4 rounded-2xl border border-line bg-white p-5 transition duration-300 hover:-translate-y-0.5 hover:border-cobalt/40 hover:shadow-[0_18px_40px_-20px_rgb(31_75_255/0.45)]"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-cobalt-wash font-display text-lg font-semibold text-cobalt transition group-hover:bg-cobalt group-hover:text-white">
                {m.organization.name.charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-display text-[17px] font-semibold text-ink">
                  {m.organization.name}
                </span>
                <span className="mt-1 inline-flex">
                  <span className={ui.badge}>{m.role.toLowerCase()}</span>
                </span>
              </span>
              <span
                className="text-ink-soft transition-transform group-hover:translate-x-1"
                aria-hidden
              >
                →
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
