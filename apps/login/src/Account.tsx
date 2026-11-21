import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { useEffect, useState } from 'react';
import { accountApi } from './api.js';
import { Card, ErrorText } from './App.js';
import { errorMessage as message } from './errors.js';
import { ui } from './ui.js';

type Purpose = 'verify' | 'add_passkey';
/** Who asked for this check, as the portal saw them. */
type CeremonyRequest = { purpose: Purpose; requestedAt: string; ip?: string; userAgent?: string };
/** `verify` returns where to go; `add_passkey` returns the new passkey's options instead. */
type Verified = { redirectTo?: string; options?: PublicKeyCredentialCreationOptionsJSON };

/**
 * Step-up for the account page (the portal cannot run WebAuthn for the auth domain): verify
 * with an existing passkey, then, when adding one, create the new passkey. Returns to the
 * portal when done. Shows when and from where the check was requested, so a user who was
 * sent someone else's link can tell it is not theirs.
 */
export function AccountCeremony({ id }: { id: string }) {
  const base = `/ceremonies/${encodeURIComponent(id)}`;
  const [request, setRequest] = useState<CeremonyRequest>();
  const purpose = request?.purpose;
  const [enroll, setEnroll] = useState<PublicKeyCredentialCreationOptionsJSON>();
  const [error, setError] = useState<string>();
  const [fatal, setFatal] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    accountApi
      .get<CeremonyRequest>(base)
      .then(setRequest)
      .catch((err: unknown) => {
        setError(message(err));
        setFatal(true);
      });
  }, [base]);

  const run = (action: () => Promise<void>) => async () => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  const verify = run(async () => {
    const optionsJSON = await accountApi.post<PublicKeyCredentialRequestOptionsJSON>(
      `${base}/options`,
    );
    const credential = await startAuthentication({ optionsJSON });
    const r = await accountApi.post<Verified>(`${base}/verify`, { credential });
    if (r.options) setEnroll(r.options);
    else window.location.assign(r.redirectTo!);
  });
  const create = run(async () => {
    const credential = await startRegistration({ optionsJSON: enroll! });
    const r = await accountApi.post<{ redirectTo: string }>(`${base}/passkey`, { credential });
    window.location.assign(r.redirectTo);
  });

  if (fatal) {
    return (
      <Card title="This link has expired">
        <p className={ui.text}>{error}</p>
      </Card>
    );
  }
  if (!purpose) return <Card title="One moment…" />;
  if (enroll) {
    return (
      <Card title="Add a passkey">
        <p className={ui.text}>
          Create a passkey on this device, or on a security key or phone. You can rename it from
          your account afterwards.
        </p>
        <button className={ui.primary} onClick={create} disabled={busy} autoFocus>
          Create a passkey
        </button>
        <ErrorText error={error} />
      </Card>
    );
  }
  return (
    <Card title="Confirm it’s you">
      <p className={ui.text}>
        {purpose === 'add_passkey'
          ? 'Before adding a passkey, unlock one of your existing passkeys.'
          : 'Sensitive changes to your account and organizations need a fresh check. Unlock one of your passkeys to continue for the next 5 minutes.'}
      </p>
      <p className={ui.hint}>
        Requested {new Date(request!.requestedAt).toLocaleString()}
        {request!.ip && ` from ${request!.ip}`}
        {request!.userAgent && ` (${request!.userAgent})`}. If you did not just ask for this in your
        Authora account, close this page.
      </p>
      <button className={ui.primary} onClick={verify} disabled={busy} autoFocus>
        Verify with a passkey
      </button>
      <ErrorText error={error} />
    </Card>
  );
}

/** "This wasn't me": the token stays in the URL fragment, so it never reaches a server log. */
export function CancelRecovery() {
  const token = window.location.hash.slice(1);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const cancel = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await accountApi.post('/recovery/cancel', { token });
      setDone(true);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Card title="Recovery cancelled">
        <p className={ui.text}>
          Nobody can finish that recovery. If you did not start it, someone knows your email or
          phone: consider adding a second passkey and recovery codes from your Authora account.
        </p>
      </Card>
    );
  }
  return (
    <Card title="Cancel account recovery?">
      <p className={ui.text}>
        Someone asked to recover your Authora account with your email or phone. If it wasn&rsquo;t
        you, cancel it now.
      </p>
      <button className={ui.primary} onClick={cancel} disabled={busy || !token} autoFocus>
        Cancel the recovery
      </button>
      <ErrorText error={error} />
    </Card>
  );
}
