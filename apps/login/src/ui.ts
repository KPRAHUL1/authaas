/** Shared Tailwind class strings for the hosted login UI. White theme, ink + cobalt. */
export const ui = {
  page: 'relative grid min-h-screen place-items-center overflow-hidden bg-white p-4 font-sans text-ink',
  card: 'animate-card relative flex w-full max-w-[400px] flex-col gap-3 rounded-[1.75rem] border border-line bg-white px-8 pt-9 pb-6 shadow-[0_30px_80px_-24px_rgb(11_13_18/0.22)]',
  title: 'font-display text-[25px] leading-tight font-semibold tracking-tight',
  subtitle: 'mt-1 text-sm text-ink-soft',
  text: 'text-[15px] leading-relaxed text-ink-soft',
  hint: 'text-[13px] text-ink-soft/80',
  form: 'flex flex-col gap-3',
  label: 'flex flex-col gap-1.5 text-sm font-medium',
  input:
    'rounded-xl border border-line bg-white px-3.5 py-3 text-base transition outline-none hover:border-ink/20 focus:border-cobalt focus:ring-4 focus:ring-cobalt/10',
  primary:
    'group relative overflow-hidden rounded-xl bg-ink px-4 py-3.5 font-semibold text-white shadow-[0_12px_28px_-12px_rgb(11_13_18/0.7)] transition duration-300 hover:-translate-y-px hover:bg-cobalt hover:shadow-[0_16px_34px_-12px_rgb(31_75_255/0.65)] focus-visible:ring-2 focus-visible:ring-cobalt/50 focus-visible:ring-offset-2 focus-visible:outline-none active:translate-y-0 disabled:cursor-default disabled:opacity-60 disabled:hover:translate-y-0',
  secondary:
    'rounded-xl border border-line bg-white px-4 py-3.5 font-medium transition hover:border-ink/25 focus-visible:ring-2 focus-visible:ring-cobalt/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-60',
  link: 'rounded py-1 text-sm font-medium text-cobalt underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-cobalt/50 focus-visible:outline-none disabled:opacity-60',
  links: 'flex justify-between gap-2',
  error: 'rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 empty:hidden',
  tabs: 'flex gap-1 rounded-xl border border-line p-1',
  tab: 'flex-1 rounded-lg px-2 py-2 text-ink-soft transition hover:text-ink',
  tabActive: 'flex-1 rounded-lg bg-ink px-2 py-2 font-semibold text-white',
  scopes:
    'flex list-none flex-col gap-2.5 rounded-xl border border-line bg-cobalt-wash/40 p-4 text-[15px] [&>li]:flex [&>li]:items-center [&>li]:gap-2.5 [&>li]:before:h-1.5 [&>li]:before:w-1.5 [&>li]:before:shrink-0 [&>li]:before:rounded-full [&>li]:before:bg-cobalt [&>li]:before:content-[""]',
  added: 'text-sm font-medium text-emerald-700',
  /** Numbered "what you can do" list on help and error pages. */
  steps:
    'list-decimal space-y-2 pl-5 text-[15px] leading-relaxed text-ink-soft marker:font-semibold marker:text-cobalt',
  reference: 'font-mono text-ink select-all',
  footer:
    'mt-4 flex items-center justify-center gap-1.5 border-t border-line pt-4 text-xs text-ink-soft/80',
} as const;
