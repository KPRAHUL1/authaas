import Link from 'next/link';
import type { ReactNode } from 'react';
import { Reveal, WordReveal } from '@/components/motion';

export function Section({
  children,
  className = '',
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`mx-auto max-w-6xl px-5 py-24 ${className}`}>
      {children}
    </section>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="inline-flex items-center gap-2 font-mono text-[12px] tracking-[0.18em] text-cobalt uppercase">
      <span className="h-px w-6 bg-cobalt" />
      {children}
    </p>
  );
}

export function SectionTitle({
  eyebrow,
  title,
  lead,
  center = false,
}: {
  eyebrow?: string;
  title: string;
  lead?: string;
  center?: boolean;
}) {
  return (
    <Reveal className={`max-w-2xl ${center ? 'mx-auto text-center' : ''}`}>
      {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
      <h2 className="mt-4 font-display text-4xl leading-[1.05] font-semibold tracking-tight text-ink sm:text-5xl">
        {title}
      </h2>
      {lead && <p className="mt-5 text-lg leading-relaxed text-ink-soft">{lead}</p>}
    </Reveal>
  );
}

export function PageHero({
  eyebrow,
  title,
  lead,
}: {
  eyebrow: string;
  title: string;
  lead: string;
}) {
  return (
    <div className="grain relative overflow-hidden border-b border-line">
      <div className="bg-grid absolute inset-0" aria-hidden />
      <div
        className="absolute -top-40 right-[-10%] h-[28rem] w-[28rem] rounded-full bg-cobalt/10 blur-3xl"
        aria-hidden
      />
      <div className="relative mx-auto max-w-6xl px-5 pt-24 pb-20">
        <Reveal y={10}>
          <Eyebrow>{eyebrow}</Eyebrow>
        </Reveal>
        <WordReveal
          text={title}
          className="mt-5 max-w-4xl font-display text-5xl leading-[1.02] font-semibold tracking-tight text-ink sm:text-6xl lg:text-7xl"
        />
        <Reveal delay={0.35}>
          <p className="mt-7 max-w-2xl text-lg leading-relaxed text-ink-soft sm:text-xl">{lead}</p>
        </Reveal>
      </div>
    </div>
  );
}

export function FeatureCard({
  title,
  children,
  icon,
  className = '',
}: {
  title: string;
  children: ReactNode;
  icon: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`group relative h-full overflow-hidden rounded-3xl border border-line bg-white p-7 transition duration-500 hover:-translate-y-1 hover:border-cobalt/40 hover:shadow-[0_24px_60px_-24px_rgb(31_75_255/0.35)] ${className}`}
    >
      <div className="absolute -top-24 -right-24 h-48 w-48 rounded-full bg-cobalt/0 blur-2xl transition duration-700 group-hover:bg-cobalt/15" />
      <div className="relative flex h-11 w-11 items-center justify-center rounded-xl bg-ink text-white transition duration-500 group-hover:bg-cobalt">
        {icon}
      </div>
      <h3 className="relative mt-6 font-display text-xl font-semibold tracking-tight text-ink">
        {title}
      </h3>
      <p className="relative mt-2.5 leading-relaxed text-ink-soft">{children}</p>
    </div>
  );
}

export function ButtonLink({
  href,
  children,
  variant = 'primary',
}: {
  href: string;
  children: ReactNode;
  variant?: 'primary' | 'secondary';
}) {
  const cls =
    variant === 'primary'
      ? 'bg-ink text-white hover:bg-cobalt shadow-[0_10px_30px_-10px_rgb(11_13_18/0.5)] hover:shadow-[0_14px_36px_-10px_rgb(31_75_255/0.6)]'
      : 'border border-line bg-white text-ink hover:border-ink/30';
  const className = `group inline-flex items-center justify-center gap-1.5 rounded-full px-6 py-3.5 font-medium transition duration-300 ${cls}`;
  const inner = (
    <>
      {children}
      <span className="inline-block transition-transform duration-300 group-hover:translate-x-1">
        →
      </span>
    </>
  );
  return href.startsWith('/') ? (
    <Link href={href} className={className}>
      {inner}
    </Link>
  ) : (
    <a href={href} className={className}>
      {inner}
    </a>
  );
}

/** Small inline icons (stroke, currentColor). */
export const icons = {
  key: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="8" cy="15" r="4" />
      <path d="m10.8 12.2 8.7-8.7M17 6l2 2M15 8l2 2" />
    </svg>
  ),
  window: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18" />
    </svg>
  ),
  code: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="m8 6-6 6 6 6M16 6l6 6-6 6" />
    </svg>
  ),
  users: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6" />
    </svg>
  ),
  shield: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  ),
  list: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01" />
    </svg>
  ),
  eye: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  refresh: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M20 11A8 8 0 0 0 6.3 6.3L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 13.7 4.7L20 15.5M20 20v-4.5h-4.5" />
    </svg>
  ),
};
