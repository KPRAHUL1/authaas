'use client';

import { motion, useReducedMotion } from 'motion/react';

/**
 * Large animated brand shield: the SVG animates itself (glow, orbit comet, check, sheen);
 * Motion adds an entrance and a slow float, plus a pulse ring behind it.
 */
export function BrandShield({ size = 160, className = '' }: { size?: number; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={`relative inline-flex items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      initial={{ opacity: 0, scale: 0.6, rotate: -12 }}
      whileInView={{ opacity: 1, scale: 1, rotate: 0 }}
      viewport={{ once: true }}
      transition={{ type: 'spring', stiffness: 140, damping: 14 }}
    >
      {!reduce && (
        <>
          <span className="animate-pulse-ring absolute inset-[12%] rounded-full border-2 border-cobalt/30" />
          <span className="animate-pulse-ring absolute inset-[12%] rounded-full border-2 border-[#7a2cf0]/25 [animation-delay:1.2s]" />
        </>
      )}
      <motion.div
        className="relative h-full w-full"
        animate={reduce ? undefined : { y: [0, -8, 0] }}
        transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
      >
        <img
          src="/brand/shield.webp"
          alt=""
          width={size}
          height={size}
          className="h-full w-full object-contain drop-shadow-[0_14px_30px_rgb(47_91_255/0.45)]"
        />
      </motion.div>
    </motion.div>
  );
}
