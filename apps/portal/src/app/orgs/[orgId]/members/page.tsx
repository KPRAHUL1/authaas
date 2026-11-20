import { changeMemberRole, inviteMember, removeMember, revokeInvitation } from '@/app/actions';
import { ConfirmButton } from '@/components/forms';
import { PageHeader, ReadOnlyNote } from '@/components/page';
import { StepUpNotice } from '@/components/step-up';
import { InviteForm, RemoveMemberButton, RoleSelect } from '@/components/team-forms';
import { api, getMe, getOrg, type Invitation, type Member, type Role } from '@/lib/api';
import { ui } from '@/lib/ui';

export default async function MembersPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const [org, members, me] = await Promise.all([
    getOrg(orgId),
    api<Member[]>(`/v1/organizations/${orgId}/members`),
    getMe(),
  ]);
  const role = org.role as Role;
  const isOwner = role === 'OWNER';
  const canManage = role !== 'MEMBER';
  const invitations = canManage
    ? await api<Invitation[]>(`/v1/organizations/${orgId}/invitations`)
    : [];
  // Admins may assign Member/Admin; only owners may assign Owner.
  const assignable: Role[] = isOwner ? ['MEMBER', 'ADMIN', 'OWNER'] : ['MEMBER', 'ADMIN'];

  return (
    <>
      <PageHeader
        title="Team"
        description="People who can see this organization in the portal. Owners and admins change apps and invite people; members have read-only access."
      />
      {!canManage && (
        <ReadOnlyNote>
          You have read-only access. Ask an admin or owner to invite people or change roles.
        </ReadOnlyNote>
      )}

      {canManage && (
        <StepUpNotice returnTo={`/orgs/${orgId}/members`}>
          Changing roles and inviting admins or owners needs a fresh check with your passkey.
        </StepUpNotice>
      )}

      <section className={ui.cardStack}>
        <h2 className={ui.h2}>Members</h2>
        {members.length === 1 && (
          <p className={ui.muted}>
            It’s just you so far.{canManage && ' Invite a teammate below.'}
          </p>
        )}
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.th}>Name</th>
              <th className={ui.th}>Email</th>
              <th className={ui.th}>Role</th>
              <th className={ui.th}>Joined</th>
              <th className={ui.th} />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const self = m.userId === me.id;
              // Admins cannot change or remove owners.
              const editable = canManage && !self && (isOwner || m.role !== 'OWNER');
              return (
                <tr key={m.id}>
                  <td className={ui.td}>
                    {m.displayName ?? 'Unnamed'}
                    {self && <span className={ui.muted}> (you)</span>}
                  </td>
                  <td className={ui.td}>{m.email ?? <span className={ui.muted}>—</span>}</td>
                  <td className={ui.td}>
                    {editable ? (
                      <RoleSelect
                        action={changeMemberRole.bind(null, orgId, m.id)}
                        role={m.role}
                        roles={assignable}
                        label={`Role for ${m.displayName ?? 'member'}`}
                      />
                    ) : (
                      <span className={ui.badge}>{m.role.toLowerCase()}</span>
                    )}
                  </td>
                  <td className={ui.td}>{new Date(m.joinedAt).toLocaleDateString()}</td>
                  <td className={ui.td}>
                    {self ? (
                      <RemoveMemberButton
                        action={removeMember.bind(null, orgId, m.id, true)}
                        label="Leave"
                        confirm={`Leave ${org.name}? You will lose access.`}
                      />
                    ) : (
                      editable && (
                        <RemoveMemberButton
                          action={removeMember.bind(null, orgId, m.id, false)}
                          label="Remove"
                          confirm={`Remove ${m.displayName ?? 'this member'} from ${org.name}?`}
                        />
                      )
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {canManage && (
        <section className={ui.cardStack}>
          <h2 className={ui.h2}>Invite someone</h2>
          <p className={ui.muted}>
            They accept by signing in to Authora with this email verified on their account. Links
            expire after 7 days and work once.
          </p>
          <InviteForm action={inviteMember.bind(null, orgId)} roles={assignable} />

          {invitations.length > 0 && (
            <table className={ui.table}>
              <thead>
                <tr>
                  <th className={ui.th}>Pending invitation</th>
                  <th className={ui.th}>Role</th>
                  <th className={ui.th}>Expires</th>
                  <th className={ui.th} />
                </tr>
              </thead>
              <tbody>
                {invitations.map((i) => (
                  <tr key={i.id}>
                    <td className={ui.td}>{i.email}</td>
                    <td className={ui.td}>
                      <span className={ui.badge}>{i.role.toLowerCase()}</span>
                    </td>
                    <td className={ui.td}>{new Date(i.expiresAt).toLocaleDateString()}</td>
                    <td className={ui.td}>
                      <ConfirmButton
                        action={revokeInvitation.bind(null, orgId, i.id)}
                        label="Revoke"
                        confirm={`Revoke the invitation for ${i.email}?`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}
