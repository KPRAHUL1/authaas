/** Shared Tailwind class strings for the developer portal. White theme, ink + cobalt. */

const focus =
  'focus-visible:ring-2 focus-visible:ring-cobalt/40 focus-visible:ring-offset-2 focus-visible:outline-none';
const control =
  'rounded-xl border border-line bg-white px-3 py-2.5 text-[15px] text-ink shadow-[0_1px_0_rgb(11_13_18/0.03)] transition placeholder:text-ink-soft/50 hover:border-ink/20 focus:border-cobalt focus:ring-4 focus:ring-cobalt/10 focus:outline-none';
const surface =
  'rounded-2xl border border-line bg-white shadow-[0_1px_2px_rgb(11_13_18/0.04),0_8px_24px_-12px_rgb(11_13_18/0.08)]';

export const ui = {
  body: 'bg-white font-sans leading-normal text-ink antialiased',
  topbar:
    'sticky top-0 z-30 flex flex-wrap items-center justify-between gap-4 border-b border-line bg-white/85 px-6 py-3 backdrop-blur-xl',
  brand:
    'group flex items-center gap-2.5 font-display text-[18px] font-semibold tracking-tight text-ink',
  nav: 'flex items-center gap-1',
  navLink:
    'rounded-full px-3.5 py-1.5 text-[15px] text-ink-soft transition-colors hover:bg-cobalt-wash hover:text-ink',
  container: 'stagger mx-auto max-w-6xl px-4 pt-8 pb-20 sm:px-6',
  hero: 'relative flex flex-col items-center gap-6 overflow-hidden px-4 py-24 text-center',

  h1: 'mt-2 mb-5 flex flex-wrap items-center gap-3 font-display text-[32px] leading-tight font-semibold tracking-tight',
  h2: 'font-display text-[18px] font-semibold tracking-tight',
  p: 'leading-relaxed',
  a: 'font-medium text-cobalt underline-offset-4 hover:underline',
  muted: 'text-ink-soft',
  crumbs: 'font-mono text-xs tracking-wide text-ink-soft/80 uppercase',
  code: 'rounded-md bg-cobalt-wash/70 px-1.5 py-0.5 font-mono text-[0.85em] break-all text-ink',
  pre: 'overflow-x-auto rounded-xl bg-ink p-4 font-mono text-[13px] leading-relaxed text-slate-200',

  card: `my-5 p-6 ${surface}`,
  stack: 'flex flex-col gap-3',
  cardStack: `my-5 flex flex-col gap-4 p-6 transition-shadow hover:shadow-[0_1px_2px_rgb(11_13_18/0.04),0_16px_40px_-16px_rgb(11_13_18/0.14)] ${surface}`,
  cardInline: `my-5 flex flex-wrap items-end gap-3 p-6 ${surface}`,
  row: 'flex flex-wrap gap-3 [&>*]:min-w-[200px] [&>*]:flex-1',
  inlineForm: 'flex flex-wrap items-end gap-3',

  label: 'flex flex-col gap-1.5 text-sm font-medium text-ink',
  input: control,
  textarea: control + ' font-mono text-[13px]',

  primary:
    'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-ink px-5 py-2.5 font-medium text-white no-underline shadow-[0_8px_20px_-10px_rgb(11_13_18/0.6)] transition hover:-translate-y-px hover:bg-cobalt hover:shadow-[0_12px_28px_-10px_rgb(31_75_255/0.6)] active:translate-y-0 disabled:cursor-default disabled:opacity-60 disabled:hover:translate-y-0 ' +
    focus,
  secondary:
    'cursor-pointer self-start rounded-full border border-line bg-white px-5 py-2.5 font-medium text-ink transition hover:border-ink/25 disabled:opacity-60 ' +
    focus,
  danger:
    'cursor-pointer rounded-full border border-red-200 bg-white px-3 py-1 text-[13px] font-medium text-red-700 transition hover:border-red-400 hover:bg-red-50 disabled:opacity-60 ' +
    focus,
  linkButton:
    'cursor-pointer rounded-full px-3.5 py-1.5 text-[15px] text-ink-soft transition-colors hover:bg-cobalt-wash hover:text-ink',

  help: 'text-[13px] leading-relaxed font-normal text-ink-soft',
  error: 'text-sm font-medium text-red-700',
  success: 'text-sm font-medium text-emerald-700',
  warning: 'rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-[15px] text-ink',
  notice: 'rounded-xl border border-amber/40 bg-amber/10 p-4 text-[15px]',

  list: 'm-0 list-none p-0',
  listItem: 'flex items-center gap-3 border-b border-line py-3 last:border-0',
  badge:
    'inline-flex items-center rounded-full bg-cobalt-wash px-2.5 py-0.5 font-mono text-[11px] font-medium tracking-wide text-cobalt uppercase',
  badgeBad:
    'inline-flex items-center rounded-full bg-red-50 px-2.5 py-0.5 font-mono text-[11px] font-medium tracking-wide text-red-700 uppercase',

  tabs: 'mb-6 flex gap-1 rounded-full border border-line bg-white p-1 shadow-[0_1px_2px_rgb(11_13_18/0.04)] sm:w-max',
  tab: 'rounded-full px-4 py-1.5 text-[15px] text-ink-soft transition-colors hover:text-ink',
  tabActive: 'rounded-full bg-ink px-4 py-1.5 text-[15px] font-medium text-white',

  // Sidebar, menus and choice cards.
  sideLink:
    'shrink-0 rounded-lg px-3 py-2 text-[15px] whitespace-nowrap text-ink-soft transition-colors hover:bg-cobalt-wash hover:text-ink ' +
    focus,
  sideLinkActive:
    'shrink-0 rounded-lg bg-cobalt-wash px-3 py-2 text-[15px] font-medium whitespace-nowrap text-cobalt ' +
    focus,
  menuButton:
    'flex cursor-pointer list-none items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-[15px] transition hover:border-ink/20 [&::-webkit-details-marker]:hidden ' +
    focus,
  menuPanel: `absolute z-40 mt-2 flex min-w-60 flex-col p-1.5 ${surface}`,
  menuItem:
    'flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[15px] text-ink transition-colors hover:bg-cobalt-wash ' +
    focus,
  choice: `flex flex-col gap-1.5 p-5 text-ink no-underline transition hover:border-cobalt/50 hover:shadow-[0_18px_40px_-20px_rgb(31_75_255/0.45)] ${surface} ${focus}`,

  table: 'block w-full overflow-x-auto text-[15px] sm:table sm:border-collapse',
  th: 'border-b border-line px-2 py-2.5 text-left align-top font-mono text-[11px] font-medium tracking-wider text-ink-soft/80 uppercase',
  td: 'border-b border-line px-2 py-3 text-left align-top',
  kv: 'm-0 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2.5',
  dt: 'text-ink-soft',
  dd: 'm-0',
} as const;
