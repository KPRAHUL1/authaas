'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';

const PHASES = ['prompt', 'scan', 'verified', 'token'] as const;
type Phase = (typeof PHASES)[number];
const DURATION: Record<Phase, number> = { prompt: 1600, scan: 2000, verified: 1400, token: 2600 };
const ease = [0.22, 1, 0.36, 1] as const;

function Fingerprint({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
    >
      <path d="M14 10.5A17 17 0 0 1 41 24" />
      <path d="M7 24a17 17 0 0 1 3.2-10" />
      <path d="M12.5 33A12 12 0 0 1 12 24a12 12 0 0 1 24 0v2" />
      <path d="M18 38c-1.5-3.6-2-7-2-14a8 8 0 0 1 16 0c0 4-.4 7.5-1.4 10.7" />
      <path d="M24 24c0 6.5-.8 11-2.6 16" />
      <path d="M28.5 41c1.6-3.2 2.6-7 3-11" />
      <path d="M36 32.5c-.4 2.2-1 4.3-1.8 6.3" />
    </svg>
  );
}

/** Looping, self-explanatory animation of a passkey sign-in on hosted login. */
export function PasskeyDemo() {
  const reduce = useReducedMotion();
  const [i, setI] = useState(0);
  const phase: Phase = reduce ? 'token' : PHASES[i]!;

  useEffect(() => {
    if (reduce) return;
    const t = setTimeout(() => setI((n) => (n + 1) % PHASES.length), DURATION[PHASES[i]!]);
    return () => clearTimeout(t);
  }, [i, reduce]);

  return (
    <div className="relative">
      {/* Glow */}
      <div className="absolute -inset-10 -z-10 rounded-[3rem] bg-[radial-gradient(closest-side,rgb(31_75_255/0.22),transparent)] blur-2xl" />
      <motion.div
        initial={{ opacity: 0, y: 30, rotate: -1.5 }}
        animate={{ opacity: 1, y: 0, rotate: 0 }}
        transition={{ duration: 0.9, delay: 0.35, ease }}
        className="animate-float relative mx-auto w-full max-w-sm rounded-[1.75rem] border border-line bg-white p-7 shadow-[0_30px_80px_-20px_rgb(11_13_18/0.25)]"
      >
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] tracking-wider text-ink-soft/70 uppercase">
            auth.acme.dev
          </span>
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-600">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Secure
          </span>
        </div>
        <h3 className="mt-4 font-display text-[22px] font-semibold tracking-tight text-ink">
          Sign in to Acme Notes
        </h3>
        <p className="text-sm text-ink-soft/70">by Acme Inc.</p>

        <div className="relative mt-7 flex h-44 items-center justify-center">
          <AnimatePresence mode="wait">
            {phase === 'prompt' && (
              <motion.button
                key="prompt"
                type="button"
                tabIndex={-1}
                aria-hidden
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: [1, 0.97, 1] }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.5, scale: { delay: 1, duration: 0.35 } }}
                className="w-full rounded-xl bg-cobalt py-3.5 font-semibold text-white shadow-[0_10px_30px_-8px_rgb(31_75_255/0.7)]"
              >
                Sign in with a passkey
              </motion.button>
            )}

            {phase === 'scan' && (
              <motion.div
                key="scan"
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.1 }}
                transition={{ duration: 0.4, ease }}
                className="relative flex h-32 w-32 items-center justify-center"
              >
                <span className="animate-pulse-ring absolute inset-0 rounded-full border-2 border-cobalt/50" />
                <span className="animate-pulse-ring absolute inset-0 rounded-full border-2 border-cobalt/40 [animation-delay:0.8s]" />
                <div className="relative flex h-24 w-24 items-center justify-center overflow-hidden rounded-full bg-cobalt-wash text-cobalt">
                  <Fingerprint className="h-14 w-14" />
                  <motion.span
                    className="absolute inset-x-0 h-8 bg-gradient-to-b from-transparent via-cobalt/25 to-transparent"
                    initial={{ top: '-30%' }}
                    animate={{ top: ['-30%', '100%', '-30%'] }}
                    transition={{ duration: 1.8, ease: 'easeInOut' }}
                  />
                </div>
              </motion.div>
            )}

            {phase === 'verified' && (
              <motion.div
                key="verified"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                className="flex flex-col items-center gap-3"
              >
                <div className="flex h-20 w-20 items-center justify-center rounded-full bg-amber shadow-[0_12px_40px_-8px_rgb(255_176_32/0.8)]">
                  <svg
                    viewBox="0 0 24 24"
                    className="h-10 w-10 text-ink"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.6"
                  >
                    <motion.path
                      d="m5 12.5 4.5 4.5L19 7.5"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.45, delay: 0.15 }}
                    />
                  </svg>
                </div>
                <p className="font-display text-lg font-semibold text-ink">Passkey verified</p>
              </motion.div>
            )}

            {phase === 'token' && (
              <motion.div
                key="token"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="w-full rounded-xl bg-ink p-4 font-mono text-[11.5px] leading-relaxed text-slate-300"
              >
                {[
                  ['iss', '"https://auth.acme.dev/oidc"'],
                  ['sub', '"Jx8m2Qa…pairwise"'],
                  ['aud', '"app_notes"'],
                  ['nonce', '"n-8f2c41…"'],
                ].map(([k, v], n) => (
                  <motion.div
                    key={k}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: reduce ? 0 : 0.12 * n }}
                  >
                    <span className="text-amber">{k}</span>: <span className="text-white">{v}</span>
                  </motion.div>
                ))}
                <motion.p
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: reduce ? 0 : 0.6 }}
                  className="mt-2 text-emerald-400"
                >
                  ✓ id_token issued · no password
                </motion.p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Progress */}
        <div className="mt-6 flex gap-1.5" aria-hidden>
          {PHASES.map((p) => (
            <span
              key={p}
              className={`h-1 flex-1 rounded-full transition-colors duration-500 ${
                PHASES.indexOf(p) <= PHASES.indexOf(phase) ? 'bg-cobalt' : 'bg-line'
              }`}
            />
          ))}
        </div>
      </motion.div>
    </div>
  );
}
