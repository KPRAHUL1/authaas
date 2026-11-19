import {
  removeContact,
  revokePasskey,
  revokeSession,
  startContact,
  verifyContact,
} from '@/app/actions';
import { AddContactForm, ConfirmButton } from '@/components/forms';
import { api, type Contact, type Passkey, type Session } from '@/lib/api';

const when = (d: string | null) => (d ? new Date(d).toLocaleString() : '—');

export default async function AccountPage() {
  const [passkeys, contacts, sessions] = await Promise.all([
    api<Passkey[]>('/v1/me/passkeys'),
    api<Contact[]>('/v1/me/contacts'),
    api<Session[]>('/v1/me/sessions'),
  ]);

  return (
    <>
      <h1>Your account</h1>
      <p className="muted">One AuthaaS identity signs you in to every app that uses AuthaaS.</p>

      <section className="card stack">
        <h2>Passkeys</h2>
        <table>
          <thead>
            <tr>
              <th>Passkey</th>
              <th>Added</th>
              <th>Last used</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {passkeys.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.label}
                  {p.backedUp ? ' · synced' : ''}
                </td>
                <td>{when(p.createdAt)}</td>
                <td>{when(p.lastUsedAt)}</td>
                <td>
                  <ConfirmButton
                    action={revokePasskey.bind(null, p.id)}
                    label="Remove"
                    confirm="Remove this passkey?"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">
          To add a passkey on another device, sign in there and use “Lost your passkey?” with a
          recovery method.
        </p>
      </section>

      <section className="card stack">
        <h2>Recovery methods</h2>
        {contacts.length === 0 ? (
          <p className="warning">
            No recovery method. If you lose all your passkeys you will lose access to your account.
          </p>
        ) : (
          <ul className="list">
            {contacts.map((c) => (
              <li key={c.id}>
                {c.type === 'EMAIL' ? 'Email' : 'Phone'}: {c.value}
                <ConfirmButton
                  action={removeContact.bind(null, c.id)}
                  label="Remove"
                  confirm={`Remove ${c.value}?`}
                />
              </li>
            ))}
          </ul>
        )}
        <AddContactForm start={startContact} verify={verifyContact} />
      </section>

      <section className="card stack">
        <h2>Sessions</h2>
        <table>
          <thead>
            <tr>
              <th>Signed in</th>
              <th>Applications</th>
              <th>Expires</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <td>{when(s.signedInAt)}</td>
                <td>{s.applications.join(', ') || '—'}</td>
                <td>{when(s.expiresAt)}</td>
                <td>
                  <ConfirmButton
                    action={revokeSession.bind(null, s.id)}
                    label="Revoke"
                    confirm="Sign this session out everywhere?"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
