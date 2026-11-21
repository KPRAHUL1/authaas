import { deleteOrganization, renameOrganization } from '@/app/actions';
import { PageHeader, ReadOnlyNote } from '@/components/page';
import { RenameOrganizationForm, TypedConfirmForm } from '@/components/settings-forms';
import { StepUpNotice } from '@/components/step-up';
import { getOrg } from '@/lib/api';
import { ui } from '@/lib/ui';

/** Rename, export and delete the organization (ADR 0010). */
export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string }>;
  searchParams: Promise<{ export?: string }>;
}) {
  const { orgId } = await params;
  const { export: exported } = await searchParams;
  const org = await getOrg(orgId);
  const canManage = org.role !== 'MEMBER';
  const isOwner = org.role === 'OWNER';

  return (
    <>
      <PageHeader title="Settings" description="Your organization’s name, data and lifecycle." />
      {!canManage && (
        <ReadOnlyNote>
          You have read-only access. Ask an admin or owner to change these settings.
        </ReadOnlyNote>
      )}

      {canManage && (
        <section className={ui.cardStack}>
          <h2 className={ui.h2}>Name</h2>
          <RenameOrganizationForm action={renameOrganization.bind(null, orgId)} name={org.name} />
          <p className={ui.help}>
            Users see this name on the sign-in and consent screens of your apps.
          </p>
        </section>
      )}

      {canManage && (
        <section className={ui.cardStack}>
          <h2 className={ui.h2}>Export data</h2>
          <p className={ui.p}>
            Download your applications, members, domains, users (by subject) and the full audit log
            as one JSON file. Client secrets are never included.
          </p>
          <a className={ui.secondary} href={`/orgs/${orgId}/settings/export`} download>
            Download JSON
          </a>
          {exported === 'failed' && (
            <p className={ui.error} role="alert">
              The export could not be created. You can export up to 10 times an hour.
            </p>
          )}
        </section>
      )}

      {isOwner && (
        <section className={`${ui.cardStack} border-red-200`}>
          <h2 className={ui.h2}>Delete organization</h2>
          <p className={ui.p}>
            Deletes <strong>{org.name}</strong> with all its applications, APIs, domains,
            invitations and memberships, and signs every user out of its apps at once. Users keep
            their Authora accounts. This cannot be undone; export your data first if you need it.
          </p>
          <StepUpNotice returnTo={`/orgs/${orgId}/settings`}>
            Deleting the organization needs a fresh check with your passkey.
          </StepUpNotice>
          <TypedConfirmForm
            action={deleteOrganization.bind(null, orgId)}
            expected={org.name}
            field="confirmName"
            label={`Type “${org.name}” to confirm`}
            button="Delete organization"
          />
        </section>
      )}
    </>
  );
}
