import Link from 'next/link';
import { api, type Me } from '@/lib/api';
import { sessionStore } from '@/lib/session';
import { createOrganization } from './actions';

export default async function Home() {
  if (!(await sessionStore.get())) {
    return (
      <section className="hero">
        <h1>Passwordless authentication for your apps</h1>
        <p>
          Register an application, point it at hosted login, and your users sign in with passkeys.
        </p>
        <a className="button" href="/auth/login" id="portal-login">
          Sign in to the developer portal
        </a>
      </section>
    );
  }

  const me = await api<Me>('/v1/me');
  return (
    <>
      <h1>Organizations</h1>
      {me.memberships.length === 0 ? (
        <p className="muted">
          You are not a member of any organization yet. Create one to register applications.
        </p>
      ) : (
        <ul className="list">
          {me.memberships.map((m) => (
            <li key={m.organization.id}>
              <Link href={`/orgs/${m.organization.id}`}>{m.organization.name}</Link>
              <span className="badge">{m.role.toLowerCase()}</span>
            </li>
          ))}
        </ul>
      )}
      <form action={createOrganization} className="card inline-form">
        <label>
          New organization
          <input name="name" required minLength={2} maxLength={100} placeholder="Acme Inc." />
        </label>
        <button type="submit">Create organization</button>
      </form>
    </>
  );
}
