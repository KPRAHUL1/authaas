import type { ReactNode } from 'react';
import { ui } from '@/lib/ui';

/** Title, one plain sentence on what the page is for, and the page's main action. */
export function PageHeader({
  title,
  description,
  crumb,
  badge,
  actions,
}: {
  title: string;
  description: ReactNode;
  crumb?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {crumb && <p className={ui.crumbs}>{crumb}</p>}
        <h1 className={`${ui.h1} mb-2`}>
          {title} {badge}
        </h1>
        <p className={`${ui.muted} max-w-2xl`}>{description}</p>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-ink/15 px-6 py-10 text-center">
      <p className="font-display text-lg font-semibold">{title}</p>
      <div className={`mx-auto mt-2 flex max-w-md flex-col items-center gap-4 ${ui.muted}`}>
        {children}
      </div>
    </div>
  );
}

/** Shown to Members (read-only) where admins see write actions. */
export function ReadOnlyNote({ children }: { children: ReactNode }) {
  return (
    <p className="my-4 rounded-xl border border-line bg-cobalt-wash/50 px-4 py-3 text-[15px] text-ink">
      {children}
    </p>
  );
}
