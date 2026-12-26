import { useState, type CSSProperties } from 'react';
import { tilt, untilt } from './tilt';

/** A thali drawn in single-line style. It leans toward the pointer; each bowl is a craving you can order by tapping. */
const BOWLS = [
  { id: 'dosa', label: 'South Indian', ask: 'a masala dosa', x: 50, y: 13, art: <><path d="M8 40 44 14c6-3 10 2 7 7L32 46c-6 6-20 1-24-6z" /><path d="M16 39c8-2 18-10 26-19M22 43c7-3 14-9 20-18" /></> },
  { id: 'spicy', label: 'Something spicy', ask: 'something spicy under ₹300', x: 86, y: 43, art: <><path d="M14 44c14 2 28-8 30-24-6-2-9 1-10 5-3 9-10 15-20 19z" /><path d="M39 19c0-5 3-8 8-9" /></> },
  { id: 'sweet', label: 'Dessert', ask: 'a dessert', x: 71, y: 82, art: <><circle cx="22" cy="36" r="10" /><circle cx="39" cy="38" r="10" /><circle cx="31" cy="23" r="10" /><path d="M27 19c2-3 6-3 8-1" /></> },
  { id: 'light', label: 'Light and healthy', ask: 'something light and healthy', x: 29, y: 82, art: <><path d="M30 50c-18-6-20-28-2-40 18 12 18 34 2 40z" /><path d="M30 50V20M30 34l-8-7M30 42l9-8" /></> },
  { id: 'meal', label: 'A full meal', ask: 'dinner for two', x: 14, y: 43, art: <><path d="M10 30h40a20 18 0 0 1-40 0z" /><path d="M14 30c2-12 30-12 32 0M24 16c-3-4 3-6 0-10M36 16c-3-4 3-6 0-10" /></> },
] as const;

export function FoodStage({ onPick, disabled }: { onPick: (ask: string) => void; disabled?: boolean }) {
  const [hover, setHover] = useState('');
  return (
    <div className="stage" onPointerMove={tilt} onPointerLeave={untilt}>
      <div className="thali">
        <svg className="rim" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="49" /><circle cx="50" cy="50" r="45" /><circle className="dash" cx="50" cy="50" r="17" /></svg>
        <div className="centre" aria-hidden="true">
          <svg viewBox="0 0 60 60"><path className="steam" d="M22 22c-5-6 5-9 0-16" /><path className="steam" d="M30 22c-5-6 5-9 0-16" /><path className="steam" d="M38 22c-5-6 5-9 0-16" /><path d="M10 30h40a20 20 0 0 1-40 0zM6 30h48M22 52h16" /></svg>
          <span>{hover || 'Tap a bowl'}</span>
        </div>
        {BOWLS.map((b, i) => (
          <button key={b.id} className="bowl" style={{ left: `${b.x}%`, top: `${b.y}%`, '--i': i } as CSSProperties} disabled={disabled}
            aria-label={`${b.label}: order ${b.ask}`} onClick={() => onPick(b.ask)}
            onPointerEnter={() => setHover(b.label)} onPointerLeave={() => setHover('')} onFocus={() => setHover(b.label)} onBlur={() => setHover('')}>
            <svg viewBox="0 0 60 60" aria-hidden="true">{b.art}</svg>
          </button>
        ))}
      </div>
    </div>
  );
}
