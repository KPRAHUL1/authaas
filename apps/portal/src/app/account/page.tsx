import {
  generateRecoveryCodes,
  removeContact,
  renamePasskey,
  revokeConsent,
  revokePasskey,
  revokeSession,
  startContact,
  startStepUp,
  verifyContact,
} from '@/app/actions';
import {
  AddContactForm,
  ConfirmButton,
  RecoveryCodesButton,
  RenamePasskeyForm,
} from '@/components/forms';
import {
  api,
  type ConnectedApp,
  type Contact,
  type Passkey,
  type RecoveryCodeStatus,
  type Session,
  type StepUp,
} from '@/lib/api';
import { ui } from '@/lib/ui';

const when = (d: string | null) => (d ? new Date(d).toLocaleString() : '—');

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ step_up?: string }>;
}) {
  const { step_up } = await searchParams;
  const [passkeys, contacts, sessions, connected, stepUp, codes] = await Promise.all([
    api<Passkey[]>('/v1/me/passkeys'),
    api<Contact[]>('/v1/me/contacts'),
    api<Session[]>('/v1/me/sessions'),
    api<ConnectedApp[]>('/v1/me/consents'),
    api<StepUp>('/v1/me/step-up'),
    api<RecoveryCodeStatus>('/v1/me/recovery-codes'),
  ]);

  return (
    <>
      <h1 className={ui.h1}>Your account</h1>
      <p className={ui.muted}>One Authora identity signs you in to every app that uses Authora.</p>

      {step_up === 'failed' && (
        <p className={ui.warning} role="alert">
          That passkey check expired or was not started from this browser, so nothing was unlocked.
          If you did not start it yourself, someone may have sent you the link.
        </p>
      )}

      {stepUp.verifiedUntil ? (
        <p className={ui.success} role="status">
          Verified. You can change passkeys and recovery methods until{' '}
          {new Date(stepUp.verifiedUntil).toLocaleTimeString()}.
        </p>
      ) : (
        <form action={startStepUp.bind(null, 'verify', '/account')} className={ui.cardInline}>
          <p className={ui.p}>
            Removing passkeys and changing recovery methods needs a fresh check with your passkey.
          </p>
          <button className={ui.secondary} type="submit">
            Confirm it’s you
          </button>
        </form>
      )}

      <section className={ui.cardStack}>
        <h2 className={ui.h2}>Passkeys</h2>
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.th}>Passkey</th>
              <th className={ui.th}>Type</th>
              <th className={ui.th}>Added</th>
              <th className={ui.th}>Last used</th>
              <th className={ui.th} />
            </tr>
          </thead>
          <tbody>
            {passkeys.map((p) => (
              <tr key={p.id}>
                <td className={ui.td}>
                  <RenamePasskeyForm action={renamePasskey.bind(null, p.id)} label={p.label} />
                </td>
                <td className={ui.td}>
                  {p.backedUp ? 'Synced across devices' : 'On one device or security key'}
                </td>
                <td className={ui.td}>{when(p.createdAt)}</td>
                <td className={ui.td}>{when(p.lastUsedAt)}</td>
                <td className={ui.td}>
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
        <form action={startStepUp.bind(null, 'add_passkey', '/account')}>
          <button className={ui.secondary} type="submit">
            Add a passkey
          </button>
        </form>
        <p className={ui.muted}>
          Add a second passkey (another device or a security key) so losing one device never locks
          you out. Your last passkey cannot be removed.
        </p>
      </section>

      <section className={ui.cardStack}>
        <h2 className={ui.h2}>Recovery methods</h2>
        {contacts.length === 0 ? (
          <p className={ui.warning}>
            No recovery method. If you lose all your passkeys you will lose access to your account.
          </p>
        ) : (
          <ul className={ui.list}>
            {contacts.map((c) => (
              <li className={ui.listItem} key={c.id}>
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
        <p className={ui.muted}>
          Recovering with email or phone takes 24 hours, and every address here is told, so a stolen
          inbox alone cannot take over your account.
        </p>
      </section>

      <section className={ui.cardStack}>
        <h2 className={ui.h2}>Recovery codes</h2>
        <p className={ui.p}>
          {codes.generatedAt
            ? `${codes.remaining} of 10 codes left (generated ${when(codes.generatedAt)}).`
            : 'No recovery codes yet.'}{' '}
          A recovery code signs you in immediately, once, if you lose your passkeys.
        </p>
        <RecoveryCodesButton action={generateRecoveryCodes} hasCodes={codes.generatedAt !== null} />
      </section>

      <section className={ui.cardStack}>
        <h2 className={ui.h2}>Connected apps</h2>
        {connected.length === 0 ? (
          <p className={ui.muted}>You have not allowed any app to access your account.</p>
        ) : (
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>App</th>
                <th className={ui.th}>Can access</th>
                <th className={ui.th}>Allowed</th>
                <th className={ui.th} />
              </tr>
            </thead>
            <tbody>
              {connected.map((c) => (
                <tr key={c.clientId}>
                  <td className={ui.td}>
                    {c.application}
                    <br />
                    <span className={ui.muted}>by {c.organization}</span>
                  </td>
                  <td className={ui.td}>
                    {c.scopes.filter((s) => s !== 'openid').join(', ') || 'identity only'}
                  </td>
                  <td className={ui.td}>{when(c.updatedAt)}</td>
                  <td className={ui.td}>
                    <ConfirmButton
                      action={revokeConsent.bind(null, c.clientId)}
                      label="Remove access"
                      confirm={`Remove ${c.application}'s access? It will be signed out and must ask again.`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className={ui.cardStack}>
        <h2 className={ui.h2}>Sessions</h2>
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.th}>Signed in</th>
              <th className={ui.th}>Applications</th>
              <th className={ui.th}>Expires</th>
              <th className={ui.th} />
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <td className={ui.td}>{when(s.signedInAt)}</td>
                <td className={ui.td}>{s.applications.join(', ') || '—'}</td>
                <td className={ui.td}>{when(s.expiresAt)}</td>
                <td className={ui.td}>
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
