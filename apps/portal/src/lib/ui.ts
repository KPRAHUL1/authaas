/** Shared Tailwind class strings for the developer portal. Dark mode follows the OS. */

const focus =
  'focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 focus-visible:outline-none dark:focus-visible:ring-offset-slate-950';
const control =
  'rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[15px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 ' +
  focus;

export const ui = {
  body: 'bg-slate-50 leading-normal text-slate-900 antialiased dark:bg-slate-950 dark:text-slate-100',
  topbar:
    'flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3 dark:border-slate-800 dark:bg-slate-900',
  brand: 'font-bold text-slate-900 no-underline dark:text-slate-100',
  nav: 'flex items-center gap-4',
  navLink: 'text-slate-700 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white',
  container: 'mx-auto max-w-5xl px-4 pt-6 pb-16',
  hero: 'flex flex-col items-center gap-6 px-4 py-20 text-center',

  h1: 'mt-2 mb-4 text-[26px] font-semibold',
  h2: 'text-[17px] font-semibold',
  p: 'leading-relaxed',
  a: 'text-blue-600 hover:underline dark:text-blue-400',
  muted: 'text-slate-500 dark:text-slate-400',
  crumbs: 'text-sm text-slate-500 dark:text-slate-400',
  code: 'font-mono text-[0.9em] break-all',
  pre: 'overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[13px] dark:border-slate-800 dark:bg-slate-950',

  card: 'my-5 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900',
  stack: 'flex flex-col gap-3',
  cardStack:
    'my-5 flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900',
  cardInline:
    'my-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900',
  row: 'flex flex-wrap gap-3 [&>*]:min-w-[200px] [&>*]:flex-1',
  inlineForm: 'flex flex-wrap items-end gap-3',

  label: 'flex flex-col gap-1 text-sm font-medium',
  input: control,
  textarea: control + ' font-mono text-[13px]',

  primary:
    'inline-block cursor-pointer rounded-lg border border-blue-600 bg-blue-600 px-4 py-2 text-white no-underline hover:bg-blue-700 disabled:cursor-default disabled:opacity-60 dark:border-blue-500 dark:bg-blue-500 ' +
    focus,
  secondary:
    'cursor-pointer self-start rounded-lg border border-slate-300 bg-transparent px-4 py-2 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800 ' +
    focus,
  danger:
    'cursor-pointer rounded-lg border border-red-600 bg-transparent px-2.5 py-1 text-[13px] text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-red-400 dark:text-red-400 dark:hover:bg-red-950 ' +
    focus,
  linkButton:
    'cursor-pointer text-slate-700 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white',

  error: 'text-red-700 dark:text-red-400',
  success: 'text-green-700 dark:text-green-400',
  warning: 'rounded-lg bg-amber-100 px-3 py-2.5 dark:bg-amber-950',
  notice: 'rounded-lg bg-amber-100 p-3 dark:bg-amber-950',

  list: 'm-0 list-none p-0',
  listItem: 'flex items-center gap-3 border-b border-slate-200 py-2.5 dark:border-slate-800',
  badge:
    'rounded-full border border-slate-300 px-2 py-0.5 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400',
  badgeBad:
    'rounded-full border border-red-600 px-2 py-0.5 text-xs text-red-700 dark:border-red-400 dark:text-red-400',

  tabs: 'mb-4 flex gap-5 border-b border-slate-200 dark:border-slate-800',
  tab: 'py-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white',
  tabActive: 'border-b-2 border-blue-600 py-2 text-slate-900 dark:border-blue-400 dark:text-white',

  table: 'block w-full overflow-x-auto text-sm sm:table sm:border-collapse',
  th: 'border-b border-slate-200 px-1.5 py-2 text-left align-top font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400',
  td: 'border-b border-slate-200 px-1.5 py-2 text-left align-top dark:border-slate-800',
  kv: 'm-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5',
  dt: 'text-slate-500 dark:text-slate-400',
  dd: 'm-0',
} as const;
