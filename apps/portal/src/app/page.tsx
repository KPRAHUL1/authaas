import Link from 'next/link';
import { api, type Me } from '@/lib/api';
import { sessionStore } from '@/lib/session';
import { createOrganization } from './actions';
import { ui } from '@/lib/ui';

export default async function Home() {
  if (!(await sessionStore.get())) {
    return (
      <section className={ui.hero}>
        <h1 className={ui.h1}>Passwordless authentication for your apps</h1>
        <p className={ui.p}>
          Register an application, point it at hosted login, and your users sign in with passkeys.
        </p>
        <a className={ui.primary} href="/auth/login" id="portal-login">
          Sign in to the developer portal
        </a>
      </section>
    );
  }

  const me = await api<Me>('/v1/me');
  return (
    <>
      <h1 className={ui.h1}>Organizations</h1>
      {me.memberships.length === 0 ? (
        <p className={ui.muted}>
          You are not a member of any organization yet. Create one to register applications.
        </p>
      ) : (
        <ul className={ui.list}>
          {me.memberships.map((m) => (
            <li className={ui.listItem} key={m.organization.id}>
              <Link className={ui.a} href={`/orgs/${m.organization.id}`}>
                {m.organization.name}
              </Link>
              <span className={ui.badge}>{m.role.toLowerCase()}</span>
            </li>
          ))}
        </ul>
      )}
      <form action={createOrganization} className={ui.cardInline}>
        <label className={ui.label}>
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
