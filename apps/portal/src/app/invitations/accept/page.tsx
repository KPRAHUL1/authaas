import Link from 'next/link';
import { redirect } from 'next/navigation';
import { acceptInvitation } from '@/app/actions';
import { AcceptInvitationForm } from '@/components/team-forms';
import { sessionStore } from '@/lib/session';
import { ui } from '@/lib/ui';

export default async function AcceptInvitationPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) {
    return (
      <section className={ui.cardStack}>
        <h1 className={ui.h1}>Invitation link is incomplete</h1>
        <p className={ui.muted}>Open the link from your invitation email again.</p>
      </section>
    );
  }
  // Sign in first, then come straight back here with the same token.
  if (!(await sessionStore.get())) {
    const here = `/invitations/accept?token=${encodeURIComponent(token)}`;
    redirect(`/auth/login?returnTo=${encodeURIComponent(here)}`);
  }

  return (
    <section className={ui.cardStack}>
      <h1 className={ui.h1}>Join an organization</h1>
      <p>
        You were invited to an organization on AuthaaS. Accepting works only if the invited email is
        verified on your account.
      </p>
      <AcceptInvitationForm action={acceptInvitation.bind(null, token)} />
      <p className={ui.muted}>
        Wrong account or email not verified yet? Add it under{' '}
        <Link className={ui.a} href="/account">
          Account → Recovery methods
        </Link>
        , then open the invitation link again.
      </p>
    </section>
  );
}
