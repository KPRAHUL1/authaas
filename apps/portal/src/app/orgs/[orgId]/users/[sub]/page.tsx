import Link from 'next/link';
import { notFound } from 'next/navigation';
import { manageOrgUser } from '@/app/actions';
import { ConfirmButton } from '@/components/forms';
import { PageHeader, ReadOnlyNote } from '@/components/page';
import { StepUpNotice } from '@/components/step-up';
import { api, ApiError, getOrg, type OrgUserDetail } from '@/lib/api';
import { env } from '@/lib/env';
import { ui } from '@/lib/ui';

const when = (d: string | null) => (d ? new Date(d).toLocaleString() : '—');
const SIGN_IN_LABELS: Record<string, string> = {
  'auth.passkey_login': 'Passkey sign-in',
  'auth.signup_login': 'Sign-up',
  'auth.recovery_login': 'Sign-in after recovery',
  'auth.blocked': 'Refused (blocked)',
};

/** One end user of the organization, by pairwise subject (ADR 0010). */
export default async function UserPage({
  params,
}: {
  params: Promise<{ orgId: string; sub: string }>;
}) {
  const { orgId, sub } = await params;
  const subject = decodeURIComponent(sub);
  const [org, user] = await Promise.all([
    getOrg(orgId),
    api<OrgUserDetail>(`/v1/organizations/${orgId}/users/${encodeURIComponent(subject)}`).catch(
      (err: unknown) => {
        if (err instanceof ApiError && err.status === 404) notFound();
        throw err;
      },
    ),
  ]);
  const canManage = org.role !== 'MEMBER';
  const act = (action: 'revoke' | 'block' | 'unblock' | 'remove') =>
    manageOrgUser.bind(null, orgId, subject, action);

  return (
    <>
      <PageHeader
        crumb={<Link href={`/orgs/${orgId}/users`}>Users</Link>}
        title="User"
        badge={
          user.blockedAt ? (
            <span className={ui.badgeBad}>blocked</span>
          ) : (
            <span className={ui.badge}>active</span>
          )
        }
        description={
          <>
            Authora identities are global and belong to the person. Your organization sees this user
            only by the subject below, and can sign them out of or block them from your apps, never
            delete their account.{' '}
            <a className={ui.a} href={`${env.docsUrl}/concepts/organizations/`}>
              About users and organizations
            </a>
          </>
        }
      />

      <section className={ui.cardStack}>
        <dl className={ui.kv}>
          <dt className={ui.dt}>Subject (sub)</dt>
          <dd className={ui.dd}>
            <code className={ui.code}>{user.subject}</code>
          </dd>
          <dt className={ui.dt}>Email</dt>
          <dd className={ui.dd}>{user.email ?? <span className={ui.muted}>Not shared</span>}</dd>
          <dt className={ui.dt}>First sign-in</dt>
          <dd className={ui.dd}>{when(user.firstSeenAt)}</dd>
          <dt className={ui.dt}>Last seen</dt>
          <dd className={ui.dd}>{when(user.lastSeenAt)}</dd>
          {user.blockedAt && (
            <>
              <dt className={ui.dt}>Blocked since</dt>
              <dd className={ui.dd}>{when(user.blockedAt)}</dd>
            </>
          )}
        </dl>
      </section>

      <section className={ui.cardStack}>
        <h2 className={ui.h2}>Applications</h2>
        {user.applications.length === 0 ? (
          <p className={ui.muted}>No consents or active sign-ins for your applications.</p>
        ) : (
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>Application</th>
                <th className={ui.th}>Allowed</th>
                <th className={ui.th}>Consented</th>
                <th className={ui.th}>Active grants</th>
              </tr>
            </thead>
            <tbody>
              {user.applications.map((a) => (
                <tr key={a.clientId}>
                  <td className={ui.td}>{a.name}</td>
                  <td className={ui.td}>{a.scopes.join(', ') || '—'}</td>
                  <td className={ui.td}>{when(a.consentedAt)}</td>
                  <td className={ui.td}>{a.activeGrants}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className={ui.cardStack}>
        <h2 className={ui.h2}>Recent sign-ins</h2>
        {user.recentSignIns.length === 0 ? (
          <p className={ui.muted}>No hosted-login sign-ins recorded for your applications.</p>
        ) : (
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>When</th>
                <th className={ui.th}>Event</th>
                <th className={ui.th}>Application</th>
                {canManage && <th className={ui.th}>IP</th>}
              </tr>
            </thead>
            <tbody>
              {user.recentSignIns.map((e) => (
                <tr key={e.id}>
                  <td className={ui.td}>{when(e.occurredAt)}</td>
                  <td className={ui.td}>{SIGN_IN_LABELS[e.action] ?? e.action}</td>
                  <td className={ui.td}>
                    {e.clientId ? <code className={ui.code}>{e.clientId}</code> : '—'}
                  </td>
                  {canManage && <td className={ui.td}>{e.ip ?? '—'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {canManage ? (
        <section className={ui.cardStack}>
          <h2 className={ui.h2}>Access to your applications</h2>
          <StepUpNotice returnTo={`/orgs/${orgId}/users/${encodeURIComponent(subject)}`}>
            Signing out, blocking and removing users need a fresh check with your passkey.
          </StepUpNotice>
          <div className="flex flex-wrap items-center gap-3">
            <ConfirmButton
              action={act('revoke')}
              label="Sign out of our apps"
              confirm="Sign this user out of your organization’s apps? Their refresh tokens stop working; they can sign in again."
            />
            {user.blockedAt ? (
              <ConfirmButton
                action={act('unblock')}
                label="Unblock"
                confirm="Unblock this user? They can sign in to your apps again."
              />
            ) : (
              <ConfirmButton
                action={act('block')}
                label="Block"
                confirm="Block this user from your organization’s apps? They are signed out and cannot sign in until unblocked. Their Authora account and other apps are not affected."
              />
            )}
            <ConfirmButton
              action={act('remove')}
              label="Remove from organization"
              confirm="Remove this user from your organization? They are signed out, their consents to your apps are deleted and they are blocked. Their Authora account is not deleted."
            />
          </div>
          <p className={ui.help}>
            Access tokens your apps already hold for an API stay valid until they expire (at most 15
            minutes); refresh tokens and UserInfo stop at once.
          </p>
        </section>
      ) : (
        <ReadOnlyNote>
          You have read-only access. Ask an admin or owner to sign out or block users.
        </ReadOnlyNote>
      )}
    </>
  );
}
