import type { CSSProperties } from 'react';

/** Shown while Genie works and has not said anything yet. */
export const Cooking = () => (
  <div className="cooking" role="status">
    <svg viewBox="0 0 60 60" aria-hidden="true">
      <path className="steam" d="M22 18c-4-5 4-7 0-13" /><path className="steam" d="M30 18c-4-5 4-7 0-13" /><path className="steam" d="M38 18c-4-5 4-7 0-13" />
      <path className="lid" d="M13 27h34M30 27v-4" /><path d="M16 31h28v12a8 8 0 0 1-8 8H24a8 8 0 0 1-8-8zM16 37H9M44 37h7" />
    </svg>
    <span>Checking the kitchens…</span>
  </div>
);

const BITS = Array.from({ length: 18 }, (_, i) => i);
/** A one-off burst when an order is placed. Decorative only. */
export const Burst = () => (
  <span className="burst" aria-hidden="true">
    {BITS.map((i) => <i key={i} style={{ '--a': `${(360 / BITS.length) * i}deg`, '--d': `${70 + (i % 3) * 30}px` } as CSSProperties} />)}
  </span>
);
