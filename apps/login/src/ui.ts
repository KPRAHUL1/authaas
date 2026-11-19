/** Shared Tailwind class strings for the hosted login UI. White theme, no dark mode. */
export const ui = {
  page: 'grid min-h-screen place-items-center bg-white p-4 text-slate-900',
  card: 'flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-7 pt-8 pb-5 shadow-[0_8px_30px_rgba(15,23,42,0.08)]',
  title: 'text-[22px] leading-tight font-semibold',
  subtitle: 'mt-1 text-sm text-slate-500',
  text: 'text-[15px] leading-relaxed text-slate-600',
  hint: 'text-[13px] text-slate-500',
  form: 'flex flex-col gap-3',
  label: 'flex flex-col gap-1.5 text-sm font-medium',
  input:
    'rounded-lg border border-slate-300 bg-transparent px-3 py-2.5 text-base outline-none focus-visible:ring-2 focus-visible:ring-blue-600',
  primary:
    'rounded-lg border border-blue-600 bg-blue-600 px-4 py-2.5 font-semibold text-white hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-default disabled:opacity-60',
  secondary:
    'rounded-lg border border-slate-300 bg-transparent px-4 py-2.5 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-none disabled:cursor-default disabled:opacity-60',
  link: 'py-1 text-sm text-blue-600 hover:underline focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-none disabled:opacity-60',
  links: 'flex justify-between gap-2',
  error: 'text-sm text-red-700 empty:hidden',
  tabs: 'flex gap-2',
  tab: 'flex-1 rounded-lg border border-slate-300 px-2 py-2',
  tabActive: 'flex-1 rounded-lg border border-blue-600 px-2 py-2 font-semibold text-blue-600',
  scopes:
    'flex list-disc flex-col gap-1.5 rounded-lg border border-slate-200 py-3 pr-4 pl-8 text-[15px]',
  added: 'text-sm',
  footer: 'mt-3 text-center text-xs text-slate-500',
} as const;
