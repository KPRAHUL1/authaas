'use client';

import { useActionState, useState, useTransition } from 'react';
import type { ActionState } from '@/app/actions';
import { ui } from '@/lib/ui';

type FormAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function SecretOnce({ clientId, secret }: { clientId?: string; secret?: string }) {
  if (!clientId && !secret) return null;
  return (
    <div className={ui.notice} role="status">
      {clientId && (
        <p className={ui.p}>
          Client ID:{' '}
          <code className={ui.code} id="new-client-id">
            {clientId}
          </code>
        </p>
      )}
      {secret && (
        <p className={ui.p}>
          Client secret:{' '}
          <code className={ui.code} id="new-client-secret">
            {secret}
          </code>
          <br />
          <strong>Copy it now.</strong> It is stored hashed and will not be shown again.
        </p>
      )}
    </div>
  );
}

export function CreateApplicationForm({ action }: { action: FormAction }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={ui.cardStack}>
      <h2 className={ui.h2}>Register an application</h2>
      <label className={ui.label}>
        Name
        <input className={ui.input} name="name" required minLength={2} maxLength={100} />
      </label>
      <div className={ui.row}>
        <label className={ui.label}>
          Type
          <select className={ui.input} name="type" defaultValue="WEB">
            <option value="WEB">Web app (server-side, confidential)</option>
            <option value="SPA">Single-page app (public, PKCE)</option>
            <option value="NATIVE">Native / mobile (public, PKCE)</option>
          </select>
        </label>
        <label className={ui.label}>
          Environment
          <select className={ui.input} name="environment" defaultValue="DEVELOPMENT">
            <option value="DEVELOPMENT">Development</option>
            <option value="PRODUCTION">Production</option>
          </select>
        </label>
      </div>
      <label className={ui.label}>
        Redirect URIs <span className={ui.muted}>(one per line, exact match)</span>
        <textarea
          className={ui.textarea}
          name="redirectUris"
          required
          rows={2}
          placeholder="https://app.example.com/callback"
        />
      </label>
      <label className={ui.label}>
        Post-logout redirect URIs <span className={ui.muted}>(optional)</span>
        <textarea className={ui.textarea} name="postLogoutRedirectUris" rows={2} />
      </label>
      <label className={ui.label}>
        Allowed CORS origins <span className={ui.muted}>(SPA only, optional)</span>
        <textarea
          className={ui.textarea}
          name="allowedOrigins"
          rows={1}
          placeholder="https://app.example.com"
        />
      </label>
      <button className={ui.primary} type="submit" disabled={pending}>
        Create application
      </button>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
      <SecretOnce clientId={state.clientId} secret={state.secret} />
    </form>
  );
}

export function ApplicationSettingsForm({
  action,
  defaults,
}: {
  action: FormAction;
  defaults: {
    name: string;
    redirectUris: string[];
    postLogoutRedirectUris: string[];
    allowedOrigins: string[];
  };
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={ui.cardStack}>
      <h2 className={ui.h2}>Settings</h2>
      <label className={ui.label}>
        Name
        <input
          className={ui.input}
          name="name"
          defaultValue={defaults.name}
          required
          minLength={2}
          maxLength={100}
        />
      </label>
      <label className={ui.label}>
        Redirect URIs
        <textarea
          className={ui.textarea}
          name="redirectUris"
          defaultValue={defaults.redirectUris.join('\n')}
          rows={3}
          required
        />
      </label>
      <label className={ui.label}>
        Post-logout redirect URIs
        <textarea
          className={ui.textarea}
          name="postLogoutRedirectUris"
          defaultValue={defaults.postLogoutRedirectUris.join('\n')}
          rows={2}
        />
      </label>
      <label className={ui.label}>
        Allowed CORS origins
        <textarea
          className={ui.textarea}
          name="allowedOrigins"
          defaultValue={defaults.allowedOrigins.join('\n')}
          rows={2}
        />
      </label>
      <button className={ui.primary} type="submit" disabled={pending}>
        Save
      </button>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p className={ui.success} role="status">
          Saved.
        </p>
      )}
    </form>
  );
}

export function RotateSecretButton({ action }: { action: () => Promise<ActionState> }) {
  const [state, setState] = useState<ActionState>({});
  const [pending, start] = useTransition();
  return (
    <div className={ui.stack}>
      <button
        className={ui.secondary}
        disabled={pending}
        onClick={() => {
          if (window.confirm('Rotate the secret? The current secret stops working immediately.')) {
            start(async () => setState(await action()));
          }
        }}
      >
        Rotate client secret
      </button>
      {state.error && <p className={ui.error}>{state.error}</p>}
      <SecretOnce secret={state.secret} />
    </div>
  );
}

export function ConfirmButton({
  action,
  label,
  confirm,
}: {
  action: () => Promise<unknown>;
  label: string;
  confirm: string;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <>
      <button
        className={ui.danger}
        disabled={pending}
        onClick={() => {
          if (window.confirm(confirm)) {
            start(async () => {
              const result = (await action()) as ActionState | undefined;
              setError(result?.error);
            });
          }
        }}
      >
        {label}
      </button>
      {error && <span className={ui.error}> {error}</span>}
    </>
  );
}

export function AddContactForm({
  start,
  verify,
}: {
  start: (t: { type: 'EMAIL' | 'PHONE'; value: string }) => Promise<ActionState>;
  verify: (code: string) => Promise<ActionState>;
}) {
  const [type, setType] = useState<'EMAIL' | 'PHONE'>('EMAIL');
  const [value, setValue] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, run] = useTransition();

  if (sent) {
    return (
      <form
        className={ui.inlineForm}
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const r = await verify(code);
            if (r.error) return setError(r.error);
            setSent(false);
            setValue('');
            setCode('');
            setError(undefined);
          });
        }}
      >
        <label className={ui.label}>
          Code sent to {value}
          <input
            className={ui.input}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            maxLength={6}
            inputMode="numeric"
            required
          />
        </label>
        <button className={ui.primary} disabled={pending || code.length !== 6}>
          Verify
        </button>
        {error && <p className={ui.error}>{error}</p>}
      </form>
    );
  }
  return (
    <form
      className={ui.inlineForm}
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const r = await start({ type, value: value.trim() });
          if (r.error) return setError(r.error);
          setSent(true);
          setError(undefined);
        });
      }}
    >
      <label className={ui.label}>
        Type
        <select
          className={ui.input}
          value={type}
          onChange={(e) => setType(e.target.value as 'EMAIL' | 'PHONE')}
        >
          <option value="EMAIL">Email</option>
          <option value="PHONE">Phone</option>
        </select>
      </label>
      <label className={ui.label}>
        {type === 'EMAIL' ? 'Email' : 'Phone (E.164)'}
        <input
          className={ui.input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          type={type === 'EMAIL' ? 'email' : 'tel'}
          required
        />
      </label>
      <button className={ui.primary} disabled={pending}>
        Send code
      </button>
      {error && <p className={ui.error}>{error}</p>}
    </form>
  );
}

export function RenamePasskeyForm({ action, label }: { action: FormAction; label: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={ui.inlineForm}>
      <input
        className={ui.input}
        name="label"
        defaultValue={label}
        aria-label="Passkey name"
        required
        maxLength={64}
      />
      <button className={ui.secondary} type="submit" disabled={pending}>
        Rename
      </button>
      {state.error && <span className={ui.error}>{state.error}</span>}
    </form>
  );
}

/** Generates a new set of recovery codes and shows them once. */
export function RecoveryCodesButton({
  action,
  hasCodes,
}: {
  action: () => Promise<ActionState>;
  hasCodes: boolean;
}) {
  const [state, setState] = useState<ActionState>({});
  const [pending, start] = useTransition();
  return (
    <div className={ui.stack}>
      <button
        className={ui.secondary}
        disabled={pending}
        onClick={() => {
          if (
            !hasCodes ||
            window.confirm('Generate new recovery codes? Your current codes stop working.')
          ) {
            start(async () => setState(await action()));
          }
        }}
      >
        {hasCodes ? 'Generate new recovery codes' : 'Generate recovery codes'}
      </button>
      {state.error && <p className={ui.error}>{state.error}</p>}
      {state.codes && (
        <div className={ui.notice} role="status">
          <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono" id="recovery-codes">
            {state.codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p className={ui.p}>
            <strong>Save these now</strong> somewhere safe, such as a password manager. Each code
            signs you in once. They will not be shown again.
          </p>
        </div>
      )}
    </div>
  );
}
