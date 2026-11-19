import Link from 'next/link';
import { api, type Me } from '@/lib/api';
import { sessionStore } from '@/lib/session';
import { ui } from '@/lib/ui';
import { createOrganization } from './actions';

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

  const me = await api<Me>('/v1/me');
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className={ui.crumbs}>Workspace</p>
          <h1 className={ui.h1}>Organizations</h1>
        </div>
      </div>

      {me.memberships.length === 0 ? (
        <div className="relative overflow-hidden rounded-3xl border border-dashed border-ink/15 bg-[radial-gradient(80%_120%_at_50%_0%,#eef2ff,white_65%)] px-6 py-14 text-center">
          <div className={`absolute inset-0 ${gridBg}`} aria-hidden />
          <div className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-ink text-white shadow-[0_12px_30px_-10px_rgb(11_13_18/0.6)]">
            <svg
              viewBox="0 0 24 24"
              className="h-6 w-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
            >
              <path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" />
            </svg>
          </div>
          <p className="relative mt-5 font-display text-xl font-semibold">No organizations yet</p>
          <p className={`relative mx-auto mt-2 max-w-md ${ui.muted}`}>
            You are not a member of any organization yet. Create one to register applications.
          </p>
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {me.memberships.map((m) => (
            <li key={m.organization.id}>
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
      )}

      <form action={createOrganization} className={ui.cardInline}>
        <label className={`${ui.label} min-w-60 flex-1`}>
          New organization
          <input
            className={ui.input}
            name="name"
            required
            minLength={2}
            maxLength={100}
            placeholder="Acme Inc."
          />
        </label>
        <button className={ui.primary} type="submit">
          Create organization
        </button>
      </form>
    </>
  );
}
