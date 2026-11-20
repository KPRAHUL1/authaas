import type { ReactNode } from 'react';
import { startStepUp } from '@/app/actions';
import { api, type StepUp } from '@/lib/api';
import { ui } from '@/lib/ui';

/**
 * For pages whose sensitive changes need a fresh passkey check: the same flow as the account
 * page, returning to `returnTo` afterwards.
 */
export async function StepUpNotice({
  returnTo,
  children,
}: {
  returnTo: string;
  children: ReactNode;
}) {
  const { verifiedUntil } = await api<StepUp>('/v1/me/step-up');
  if (verifiedUntil) {
    return (
      <p className={ui.success} role="status">
        Verified until {new Date(verifiedUntil).toLocaleTimeString()}.
      </p>
    );
  }
  return (
    <form action={startStepUp.bind(null, 'verify', returnTo)} className={ui.cardInline}>
      <p className={ui.p}>{children}</p>
      <button className={ui.secondary} type="submit">
        Confirm it’s you
      </button>
    </form>
  );
}
