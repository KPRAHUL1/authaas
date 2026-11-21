'use client';

import { useActionState, useState, useTransition } from 'react';
import type { ActionState } from '@/app/actions';
import { ui } from '@/lib/ui';

type FormAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export function RenameOrganizationForm({ action, name }: { action: FormAction; name: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={ui.inlineForm}>
      <label className={ui.label}>
        Organization name
        <input
          className={ui.input}
          name="name"
          defaultValue={state.values?.name ?? name}
          required
          minLength={2}
          maxLength={100}
          aria-describedby={state.fieldErrors?.name ? 'org-name-error' : undefined}
        />
      </label>
      <button className={ui.secondary} type="submit" disabled={pending}>
        Rename
      </button>
      {state.fieldErrors?.name && (
        <p className={ui.error} id="org-name-error">
          {state.fieldErrors.name}
        </p>
      )}
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p className={ui.success} role="status">
          Renamed.
        </p>
      )}
    </form>
  );
}

/**
 * A destructive action confirmed by typing `expected` (an organization's name, or DELETE).
 * The button stays disabled until the text matches; the API checks it again.
 */
export function TypedConfirmForm({
  action,
  expected,
  field,
  label,
  button,
}: {
  action: FormAction;
  expected: string;
  field: string;
  label: string;
  button: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [typed, setTyped] = useState('');
  return (
    <form action={formAction} className={ui.inlineForm}>
      <label className={ui.label}>
        {label}
        <input
          className={ui.input}
          name={field}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          required
        />
      </label>
      <button
        className={ui.danger + ' px-5 py-2.5 text-[15px]'}
        type="submit"
        disabled={pending || typed !== expected}
      >
        {button}
      </button>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}

/** "Sign out everywhere else": one button, with the API's answer (e.g. step-up needed). */
export function SignOutOthersButton({ action }: { action: () => Promise<ActionState> }) {
  const [state, setState] = useState<ActionState>({});
  const [pending, start] = useTransition();
  return (
    <div className={ui.stack}>
      <button
        className={ui.secondary}
        disabled={pending}
        onClick={() => {
          if (window.confirm('Sign out of Authora on every other device and browser?')) {
            start(async () => setState(await action()));
          }
        }}
      >
        Sign out everywhere else
      </button>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p className={ui.success} role="status">
          Signed out everywhere else.
        </p>
      )}
    </div>
  );
}
