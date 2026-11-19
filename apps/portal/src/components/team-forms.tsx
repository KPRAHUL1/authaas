'use client';

import { useActionState, useState, useTransition } from 'react';
import type { ActionState } from '@/app/actions';
import type { Role } from '@/lib/api';
import { ui } from '@/lib/ui';

type FormAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

const ROLE_LABELS: Record<Role, string> = {
  MEMBER: 'Member (read-only)',
  ADMIN: 'Admin',
  OWNER: 'Owner',
};

export function InviteForm({ action, roles }: { action: FormAction; roles: Role[] }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={ui.inlineForm}>
      <label className={ui.label}>
        Email
        <input
          className={ui.input}
          name="email"
          type="email"
          required
          placeholder="name@company.com"
        />
      </label>
      <label className={ui.label}>
        Role
        <select className={ui.input} name="role" defaultValue="MEMBER">
          {roles.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <button className={ui.primary} disabled={pending}>
        Send invitation
      </button>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p className={ui.success} role="status">
          Invitation sent.
        </p>
      )}
    </form>
  );
}

/** Saves as soon as a different role is picked. */
export function RoleSelect({
  action,
  role,
  roles,
  label,
}: {
  action: FormAction;
  role: Role;
  roles: Role[];
  label: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-1">
      <select
        className={ui.input}
        name="role"
        defaultValue={role}
        aria-label={label}
        disabled={pending}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        {roles.map((r) => (
          <option key={r} value={r}>
            {ROLE_LABELS[r]}
          </option>
        ))}
      </select>
      {state.error && (
        <span className={ui.error} role="alert">
          {state.error}
        </span>
      )}
    </form>
  );
}

export function RemoveMemberButton({
  action,
  label,
  confirm,
}: {
  action: () => Promise<ActionState>;
  label: string;
  confirm: string;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        className={ui.danger}
        disabled={pending}
        onClick={() => {
          if (window.confirm(confirm)) start(async () => setError((await action()).error));
        }}
      >
        {label}
      </button>
      {error && (
        <span className={ui.error} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function AcceptInvitationForm({ action }: { action: FormAction }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={ui.stack}>
      <button className={ui.primary + ' self-start'} disabled={pending}>
        Accept invitation
      </button>
      {state.error && (
        <p className={ui.error} role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
