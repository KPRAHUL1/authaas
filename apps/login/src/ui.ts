/** Shared Tailwind class strings for the hosted login UI. Dark mode follows the OS. */
export const ui = {
  page: 'grid min-h-screen place-items-center bg-slate-100 p-4 text-slate-900 dark:bg-slate-950 dark:text-slate-100',
  card: 'flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-7 pt-8 pb-5 shadow-sm dark:border-slate-800 dark:bg-slate-900',
  title: 'text-[22px] leading-tight font-semibold',
  subtitle: 'mt-1 text-sm text-slate-500 dark:text-slate-400',
  text: 'text-[15px] leading-relaxed text-slate-600 dark:text-slate-400',
  hint: 'text-[13px] text-slate-500 dark:text-slate-400',
  form: 'flex flex-col gap-3',
  label: 'flex flex-col gap-1.5 text-sm font-medium',
  input:
    'rounded-lg border border-slate-300 bg-transparent px-3 py-2.5 text-base outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-slate-700',
  primary:
    'rounded-lg border border-blue-600 bg-blue-600 px-4 py-2.5 font-semibold text-white hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-default disabled:opacity-60 dark:border-blue-500 dark:bg-blue-500 dark:focus-visible:ring-offset-slate-900',
  secondary:
    'rounded-lg border border-slate-300 bg-transparent px-4 py-2.5 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-none disabled:cursor-default disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800',
  link: 'py-1 text-sm text-blue-600 hover:underline focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-none disabled:opacity-60 dark:text-blue-400',
  links: 'flex justify-between gap-2',
  error: 'text-sm text-red-700 empty:hidden dark:text-red-400',
  tabs: 'flex gap-2',
  tab: 'flex-1 rounded-lg border border-slate-300 px-2 py-2 dark:border-slate-700',
  tabActive:
    'flex-1 rounded-lg border border-blue-600 px-2 py-2 font-semibold text-blue-600 dark:border-blue-400 dark:text-blue-400',
  scopes:
    'flex list-disc flex-col gap-1.5 rounded-lg border border-slate-200 py-3 pr-4 pl-8 text-[15px] dark:border-slate-700',
  added: 'text-sm',
  footer: 'mt-3 text-center text-xs text-slate-500 dark:text-slate-400',
} as const;
