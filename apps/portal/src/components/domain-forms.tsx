'use client';

import { useActionState, useState, useTransition } from 'react';
import type { ActionState } from '@/app/actions';
import { ui } from '@/lib/ui';

type FormAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export function AddDomainForm({ action }: { action: FormAction }) {
  const [state, formAction, pending] = useActionState(action, {});
  const error = state.fieldErrors?.domain;
  return (
    <form action={formAction} className={ui.inlineForm} noValidate>
      <label className={ui.label}>
        Domain
        <input
          className={ui.input}
          name="domain"
          required
          maxLength={253}
          placeholder="example.com"
          defaultValue={state.values?.domain}
          spellCheck={false}
          autoCapitalize="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'domain-error' : undefined}
        />
      </label>
      <button className={ui.primary} type="submit" disabled={pending}>
        Add domain
      </button>
      {(error ?? state.error) && (
        <p id="domain-error" className={`${ui.error} basis-full`} role="alert">
          {error ?? state.error}
        </p>
      )}
    </form>
  );
}

/** Asks the API to look up the TXT record now. */
export function VerifyDomainButton({
  action,
  domain,
}: {
  action: () => Promise<ActionState>;
  domain: string;
}) {
  const [state, setState] = useState<ActionState>({});
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        className={ui.secondary}
        disabled={pending}
        aria-label={`Verify ${domain}`}
        onClick={() => start(async () => setState(await action()))}
      >
        {pending ? 'Checking DNS…' : 'Verify'}
      </button>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
    </div>
  );
}
