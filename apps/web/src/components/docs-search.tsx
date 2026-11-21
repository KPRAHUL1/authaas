'use client';
/**
 * Docs search: a combobox over public/search-index.json (built by scripts/search-index.mjs).
 * The index loads on first focus; matching runs in the browser. "/" focuses the box, arrows
 * move, Enter opens, Esc closes.
 */

import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';

interface Index {
  pages: { t: string; u: string; s: string }[];
  entries: { p: number; h: string | null; a: string; x: string }[];
}

interface Entry {
  page: string;
  section: string;
  heading: string | null;
  href: string;
  text: string;
  /** Lower-cased for matching. */
  lc: { page: string; heading: string; text: string };
}

interface Result {
  entry: Entry;
  score: number;
}

let loading: Promise<Entry[]> | undefined;

function loadIndex(): Promise<Entry[]> {
  loading ??= fetch('/search-index.json')
    .then((r) =>
      r.ok ? (r.json() as Promise<Index>) : Promise.reject(new Error(String(r.status))),
    )
    .then(({ pages, entries }) =>
      entries.map((e) => {
        const page = pages[e.p]!;
        return {
          page: page.t,
          section: page.s,
          heading: e.h,
          href: e.a ? `${page.u}#${e.a}` : page.u,
          text: e.x,
          lc: {
            page: page.t.toLowerCase(),
            heading: (e.h ?? '').toLowerCase(),
            text: e.x.toLowerCase(),
          },
        };
      }),
    )
    .catch((err: unknown) => {
      loading = undefined; // retry on the next focus
      throw err;
    });
  return loading;
}

const wordStart = (hay: string, term: string) => {
  const i = hay.indexOf(term);
  return i === 0 || (i > 0 && /[^a-z0-9]/.test(hay[i - 1]!));
};

function search(entries: Entry[], query: string): Result[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const results: Result[] = [];
  for (const entry of entries) {
    let score = 0;
    let all = true;
    for (const t of terms) {
      const { page, heading, text } = entry.lc;
      let s = 0;
      if (heading.includes(t)) s += wordStart(heading, t) ? 12 : 6;
      if (page.includes(t)) s += wordStart(page, t) ? (entry.heading ? 4 : 10) : 2;
      if (text.includes(t)) s += wordStart(text, t) ? 2 : 1;
      if (!s) {
        all = false;
        break;
      }
      score += s;
    }
    if (all) results.push({ entry, score });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, 8);
}

/** A short excerpt around the first matched term, with the terms highlighted. */
function Snippet({ text, query }: { text: string; query: string }) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const lc = text.toLowerCase();
  const hit = Math.min(...terms.map((t) => lc.indexOf(t)).filter((i) => i >= 0), Infinity);
  const start = hit === Infinity ? 0 : Math.max(0, hit - 40);
  const excerpt = `${start > 0 ? '…' : ''}${text.slice(start, start + 120)}${text.length > start + 120 ? '…' : ''}`;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts: ReactNode[] = escaped.length
    ? excerpt.split(new RegExp(`(${escaped.join('|')})`, 'i')).map((part, i) =>
        i % 2 ? (
          <mark key={i} className="rounded-sm bg-yellow-100 text-inherit">
            {part}
          </mark>
        ) : (
          part
        ),
      )
    : [excerpt];
  return <span className="mt-0.5 line-clamp-2 block text-xs text-slate-500">{parts}</span>;
}

export function DocsSearch() {
  const router = useRouter();
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const results = useMemo(() => (entries ? search(entries, q) : []), [entries, q]);
  const expanded = open && q.trim() !== '';

  const ensureIndex = () => {
    if (entries) return;
    loadIndex()
      .then((e) => {
        setEntries(e);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  };

  // "/" focuses the search box that is visible (the sidebar renders on desktop and in the
  // mobile menu), unless the user is typing somewhere else.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'))
        return;
      const input = inputRef.current;
      if (!input || input.offsetParent === null) return;
      e.preventDefault();
      input.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const go = (r: Result | undefined) => {
    if (!r) return;
    setQ('');
    setOpen(false);
    inputRef.current?.blur();
    router.push(r.entry.href);
  };

  const status = !expanded
    ? ''
    : failed
      ? 'Search is unavailable right now.'
      : !entries
        ? 'Loading…'
        : results.length
          ? `${results.length} result${results.length === 1 ? '' : 's'}`
          : 'No results';

  return (
    <div className="relative">
      <label htmlFor={`${id}-input`} className="sr-only">
        Search documentation
      </label>
      <input
        ref={inputRef}
        id={`${id}-input`}
        type="text"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && results[active] ? `${id}-opt-${active}` : undefined}
        aria-keyshortcuts="/"
        value={q}
        onFocus={() => {
          ensureIndex();
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            if (!results.length) return;
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setActive((a) => (a + step + results.length) % results.length);
          } else if (e.key === 'Enter') {
            if (expanded) {
              e.preventDefault();
              go(results[active]);
            }
          } else if (e.key === 'Escape') {
            e.preventDefault();
            if (expanded) setOpen(false);
            else {
              setQ('');
              inputRef.current?.blur();
            }
          }
        }}
        placeholder="Search docs…"
        className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-9 pl-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
        autoComplete="off"
        spellCheck={false}
      />
      <kbd
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-slate-300 px-1.5 font-mono text-[11px] text-slate-400"
      >
        /
      </kbd>
      <div role="status" aria-live="polite" className="sr-only">
        {status}
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label="Search results"
        hidden={!expanded}
        className="absolute z-30 mt-1 max-h-[70vh] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
      >
        {results.map((r, i) => (
          <li
            key={r.entry.href}
            id={`${id}-opt-${i}`}
            role="option"
            aria-selected={i === active}
            // Keep focus in the input; navigate on click.
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => setActive(i)}
            onClick={() => go(r)}
            className={`cursor-pointer px-3 py-2 ${i === active ? 'bg-blue-50' : ''}`}
          >
            <span className="block text-sm text-slate-900">{r.entry.heading ?? r.entry.page}</span>
            <span className="block text-[11px] tracking-wide text-slate-500 uppercase">
              {r.entry.section} · {r.entry.page}
            </span>
            {r.entry.text && <Snippet text={r.entry.text} query={q} />}
          </li>
        ))}
        {expanded && !results.length && (
          <li role="presentation" className="px-3 py-2 text-sm text-slate-500">
            {status}
          </li>
        )}
      </ul>
    </div>
  );
}
