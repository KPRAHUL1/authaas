/** Shared Tailwind class strings for the developer portal. White theme, no dark mode. */

const focus =
  'focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 focus-visible:outline-none';
const control =
  'rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[15px] text-slate-900 ' + focus;

export const ui = {
  body: 'bg-white leading-normal text-slate-900 antialiased',
  topbar:
    'flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3',
  brand: 'font-bold text-slate-900 no-underline',
  nav: 'flex items-center gap-4',
  navLink: 'text-slate-700 hover:text-slate-950',
  container: 'mx-auto max-w-5xl px-4 pt-6 pb-16',
  hero: 'flex flex-col items-center gap-6 px-4 py-20 text-center',

  h1: 'mt-2 mb-4 text-[26px] font-semibold',
  h2: 'text-[17px] font-semibold',
  p: 'leading-relaxed',
  a: 'text-blue-600 hover:underline',
  muted: 'text-slate-500',
  crumbs: 'text-sm text-slate-500',
  code: 'font-mono text-[0.9em] break-all',
  pre: 'overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[13px]',

  card: 'my-5 rounded-xl border border-slate-200 bg-white p-5',
  stack: 'flex flex-col gap-3',
  cardStack: 'my-5 flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5',
  cardInline: 'my-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-5',
  row: 'flex flex-wrap gap-3 [&>*]:min-w-[200px] [&>*]:flex-1',
  inlineForm: 'flex flex-wrap items-end gap-3',

  label: 'flex flex-col gap-1 text-sm font-medium',
  input: control,
  textarea: control + ' font-mono text-[13px]',

  primary:
    'inline-block cursor-pointer rounded-lg border border-blue-600 bg-blue-600 px-4 py-2 text-white no-underline hover:bg-blue-700 disabled:cursor-default disabled:opacity-60 ' +
    focus,
  secondary:
    'cursor-pointer self-start rounded-lg border border-slate-300 bg-transparent px-4 py-2 hover:bg-slate-100 disabled:opacity-60 ' +
    focus,
  danger:
    'cursor-pointer rounded-lg border border-red-600 bg-transparent px-2.5 py-1 text-[13px] text-red-700 hover:bg-red-50 disabled:opacity-60 ' +
    focus,
  linkButton: 'cursor-pointer text-slate-700 hover:text-slate-950',

  error: 'text-red-700',
  success: 'text-green-700',
  warning: 'rounded-lg bg-amber-100 px-3 py-2.5',
  notice: 'rounded-lg bg-amber-100 p-3',

  list: 'm-0 list-none p-0',
  listItem: 'flex items-center gap-3 border-b border-slate-200 py-2.5',
  badge: 'rounded-full border border-slate-300 px-2 py-0.5 text-xs text-slate-500',
  badgeBad: 'rounded-full border border-red-600 px-2 py-0.5 text-xs text-red-700',

  tabs: 'mb-4 flex gap-5 border-b border-slate-200',
  tab: 'py-2 text-slate-500 hover:text-slate-900',
  tabActive: 'border-b-2 border-blue-600 py-2 text-slate-900',

  table: 'block w-full overflow-x-auto text-sm sm:table sm:border-collapse',
  th: 'border-b border-slate-200 px-1.5 py-2 text-left align-top font-medium text-slate-500',
  td: 'border-b border-slate-200 px-1.5 py-2 text-left align-top',
  kv: 'm-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5',
  dt: 'text-slate-500',
  dd: 'm-0',
} as const;
