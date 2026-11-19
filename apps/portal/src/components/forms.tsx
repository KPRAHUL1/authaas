'use client';

import { useActionState, useState, useTransition } from 'react';
import type { ActionState } from '@/app/actions';

type FormAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function SecretOnce({ clientId, secret }: { clientId?: string; secret?: string }) {
  if (!clientId && !secret) return null;
  return (
    <div className="notice" role="status">
      {clientId && (
        <p>
          Client ID: <code id="new-client-id">{clientId}</code>
        </p>
      )}
      {secret && (
        <p>
          Client secret: <code id="new-client-secret">{secret}</code>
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
    <form action={formAction} className="card stack">
      <h2>Register an application</h2>
      <label>
        Name
        <input name="name" required minLength={2} maxLength={100} />
      </label>
      <div className="row">
        <label>
          Type
          <select name="type" defaultValue="WEB">
            <option value="WEB">Web app (server-side, confidential)</option>
            <option value="SPA">Single-page app (public, PKCE)</option>
            <option value="NATIVE">Native / mobile (public, PKCE)</option>
          </select>
        </label>
        <label>
          Environment
          <select name="environment" defaultValue="DEVELOPMENT">
            <option value="DEVELOPMENT">Development</option>
            <option value="PRODUCTION">Production</option>
          </select>
        </label>
      </div>
      <label>
        Redirect URIs <span className="muted">(one per line, exact match)</span>
        <textarea
          name="redirectUris"
          required
          rows={2}
          placeholder="https://app.example.com/callback"
        />
      </label>
      <label>
        Post-logout redirect URIs <span className="muted">(optional)</span>
        <textarea name="postLogoutRedirectUris" rows={2} />
      </label>
      <label>
        Allowed CORS origins <span className="muted">(SPA only, optional)</span>
        <textarea name="allowedOrigins" rows={1} placeholder="https://app.example.com" />
      </label>
      <button type="submit" disabled={pending}>
        Create application
      </button>
      {state.error && (
        <p className="error" role="alert">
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
    <form action={formAction} className="card stack">
      <h2>Settings</h2>
      <label>
        Name
        <input name="name" defaultValue={defaults.name} required minLength={2} maxLength={100} />
      </label>
      <label>
        Redirect URIs
        <textarea
          name="redirectUris"
          defaultValue={defaults.redirectUris.join('\n')}
          rows={3}
          required
        />
      </label>
      <label>
        Post-logout redirect URIs
        <textarea
          name="postLogoutRedirectUris"
          defaultValue={defaults.postLogoutRedirectUris.join('\n')}
          rows={2}
        />
      </label>
      <label>
        Allowed CORS origins
        <textarea
          name="allowedOrigins"
          defaultValue={defaults.allowedOrigins.join('\n')}
          rows={2}
        />
      </label>
      <button type="submit" disabled={pending}>
        Save
      </button>
      {state.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p className="success" role="status">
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
    <div className="stack">
      <button
        className="secondary"
        disabled={pending}
        onClick={() => {
          if (window.confirm('Rotate the secret? The current secret stops working immediately.')) {
            start(async () => setState(await action()));
          }
        }}
      >
        Rotate client secret
      </button>
      {state.error && <p className="error">{state.error}</p>}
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
        className="danger"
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
      {error && <span className="error"> {error}</span>}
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
        className="inline-form"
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
        <label>
          Code sent to {value}
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            maxLength={6}
            inputMode="numeric"
            required
          />
        </label>
        <button disabled={pending || code.length !== 6}>Verify</button>
        {error && <p className="error">{error}</p>}
      </form>
    );
  }
  return (
    <form
      className="inline-form"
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
      <label>
        Type
        <select value={type} onChange={(e) => setType(e.target.value as 'EMAIL' | 'PHONE')}>
          <option value="EMAIL">Email</option>
          <option value="PHONE">Phone</option>
        </select>
      </label>
      <label>
        {type === 'EMAIL' ? 'Email' : 'Phone (E.164)'}
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          type={type === 'EMAIL' ? 'email' : 'tel'}
          required
        />
      </label>
      <button disabled={pending}>Send code</button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
