import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/page';
import { api, type OrgUserPage } from '@/lib/api';
import { ui } from '@/lib/ui';

const FILTERS = ['q', 'status', 'createdFrom', 'createdTo', 'lastSeenFrom', 'lastSeenTo'] as const;
type Filters = Partial<Record<(typeof FILTERS)[number] | 'offset', string>>;

export default async function UsersPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string }>;
  searchParams: Promise<Filters>;
}) {
  const { orgId } = await params;
  const filters = await searchParams;
  const query = new URLSearchParams();
  for (const key of [...FILTERS, 'offset'] as const) {
    const value = filters[key];
    if (typeof value === 'string' && value.trim()) query.set(key, value.trim());
  }
  const filtered = FILTERS.some((k) => query.has(k));
  const { users, nextOffset } = await api<OrgUserPage>(`/v1/organizations/${orgId}/users?${query}`);
  const next = new URLSearchParams(query);
  if (nextOffset !== null) next.set('offset', String(nextOffset));

  return (
    <>
      <PageHeader
        title="Users"
        description="People who signed in to your applications, most recent first. Each is identified by a subject (sub) that is unique to your organization; use it as the key in your own user table."
      />
      <form className={`${ui.cardInline} mt-0`} method="get" role="search">
        <label className={`${ui.label} min-w-60 flex-1`}>
          Subject or email
          <input
            className={ui.input}
            name="q"
            defaultValue={filters.q}
            placeholder="Start of a sub, or part of an email"
          />
        </label>
        <label className={ui.label}>
          Status
          <select className={ui.input} name="status" defaultValue={filters.status ?? ''}>
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="blocked">Blocked</option>
          </select>
        </label>
        <label className={ui.label}>
          First sign-in from
          <input
            className={ui.input}
            type="date"
            name="createdFrom"
            defaultValue={filters.createdFrom}
          />
        </label>
        <label className={ui.label}>
          Last sign-in from
          <input
            className={ui.input}
            type="date"
            name="lastSeenFrom"
            defaultValue={filters.lastSeenFrom}
          />
        </label>
        <button className={ui.primary} type="submit">
          Search
        </button>
        {filtered && (
          <Link className={ui.linkButton} href={`/orgs/${orgId}/users`}>
            Clear
          </Link>
        )}
        <p className={`${ui.help} w-full`}>
          Emails appear only for users who allowed one of your apps to see their email address.
        </p>
      </form>

      {users.length === 0 ? (
        filtered ? (
          <EmptyState title="No matching users">
            <p>Try a shorter part of the subject or email, or clear the filters.</p>
          </EmptyState>
        ) : (
          <EmptyState title="No users yet">
            <p>
              No one has signed in yet. Run the getting-started snippet and sign in once to see
              users here.
            </p>
            <Link className={ui.secondary + ' self-center'} href={`/orgs/${orgId}/apps`}>
              Go to your applications
            </Link>
          </EmptyState>
        )
      ) : (
        <>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>Subject (sub)</th>
                <th className={ui.th}>Email</th>
                <th className={ui.th}>First seen</th>
                <th className={ui.th}>Last seen</th>
                <th className={ui.th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.subject}>
                  <td className={ui.td}>
                    <Link
                      className={ui.a}
                      href={`/orgs/${orgId}/users/${encodeURIComponent(u.subject)}`}
                    >
                      <code className={ui.code}>{u.subject}</code>
                    </Link>
                  </td>
                  <td className={ui.td}>{u.email ?? <span className={ui.muted}>—</span>}</td>
                  <td className={ui.td}>{new Date(u.firstSeenAt).toLocaleString()}</td>
                  <td className={ui.td}>{new Date(u.lastSeenAt).toLocaleString()}</td>
                  <td className={ui.td}>
                    {u.blockedAt ? (
                      <span className={ui.badgeBad}>blocked</span>
                    ) : (
                      <span className={ui.badge}>active</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {nextOffset !== null && (
            <Link className={`${ui.secondary} mt-4 inline-block`} href={`?${next}`}>
              Next page
            </Link>
          )}
        </>
      )}
    </>
  );
}
