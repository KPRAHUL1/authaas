'use client';

import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';

const NODES = [
  { label: 'Browser', sub: 'your user' },
  { label: 'AuthaaS', sub: 'hosted login' },
  { label: 'Your app', sub: 'backend' },
];

/** The six hops of a sign-in: [from node, to node, what travels]. */
const HOPS: [number, number, string][] = [
  [0, 1, 'redirect + PKCE challenge'],
  [1, 1, 'passkey ceremony'],
  [1, 0, 'one-time code'],
  [0, 2, 'code → callback'],
  [2, 1, 'code + verifier'],
  [1, 2, 'signed ID token'],
];

const X = [12, 50, 88]; // node centres, % of width

/** Animated walk through the authorization-code flow: a packet travels between nodes. */
export function FlowDiagram() {
  const reduce = useReducedMotion();
  const [hop, setHop] = useState(0);

  useEffect(() => {
    if (reduce) return;
    const t = setInterval(() => setHop((h) => (h + 1) % HOPS.length), 1700);
    return () => clearInterval(t);
  }, [reduce]);

  const [from, to, label] = HOPS[hop]!;
  return (
    <div className="relative rounded-3xl border border-line bg-white p-6 sm:p-10">
      <div className="relative h-48">
        {/* Rail */}
        <div className="absolute top-1/2 right-[12%] left-[12%] h-px -translate-y-1/2 bg-[repeating-linear-gradient(90deg,var(--color-line)_0_8px,transparent_8px_14px)]" />

        {NODES.map((n, i) => {
          const active = i === from || i === to;
          return (
            <div
              key={n.label}
              className="absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
              style={{ left: `${X[i]}%` }}
            >
              <motion.div
                animate={{
                  scale: active ? 1.06 : 1,
                  borderColor: active ? 'var(--color-cobalt)' : 'var(--color-line)',
                }}
                transition={{ duration: 0.35 }}
                className="flex h-16 w-16 items-center justify-center rounded-2xl border-2 bg-white font-display text-sm font-semibold text-ink shadow-sm sm:h-20 sm:w-28"
              >
                {n.label}
              </motion.div>
              <span className="mt-2 text-xs text-ink-soft/70">{n.sub}</span>
            </div>
          );
        })}

        {/* Packet */}
        {!reduce && (
          <motion.div
            key={hop}
            className="absolute top-1/2 z-10 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber shadow-[0_0_0_6px_rgb(255_176_32/0.25)]"
            initial={{ left: `${X[from]}%`, scale: 0.6 }}
            animate={{
              left: from === to ? [`${X[from]}%`, `${X[from]}%`] : `${X[to]}%`,
              scale: from === to ? [0.6, 1.6, 0.6] : 1,
            }}
            transition={{ duration: 1.1, ease: [0.65, 0, 0.35, 1] }}
          />
        )}
      </div>

      <div className="mt-2 flex items-center justify-center gap-3 text-sm">
        <span className="rounded-full bg-cobalt-wash px-2.5 py-0.5 font-mono text-xs font-medium text-cobalt">
          {hop + 1}/{HOPS.length}
        </span>
        <motion.span
          key={label}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className="font-medium text-ink"
        >
          {label}
        </motion.span>
      </div>
    </div>
  );
}
