/** A ramen bowl whose steam curls up like a genie, with chopsticks and a spark. */
export const Mark = ({ size = 40 }: { size?: number }) => (
  <svg className="mark" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
    <rect width="48" height="48" rx="14" className="mark-bg" />
    <path className="wisp" d="M22 25c-7-3 1-8 3-11 2-3-1-6-4-5" />
    <path className="chop" d="M29 24 42 9M34 25l9-11" />
    <path className="noodle" d="M12 27c2-4 5-4 7 0s5 4 7 0 5-4 7 0" />
    <path className="bowl-shape" d="M9 27h30c0 9-7 14-15 14S9 36 9 27z" />
    <path className="bowl-band" d="M13 33h22" />
    <path className="spark" d="M13 9l1.400 3.600L18 14l-3.600 1.400L13 19l-1.400-3.600L8 14l3.600-1.400z" />
  </svg>
);

export const Logo = ({ onHome }: { onHome: () => void }) => (
  <button type="button" className="logo" onClick={onHome} aria-label="Twiggy Genie, go to home">
    <Mark />
    <span aria-hidden="true">Twiggy <em>Genie</em></span>
  </button>
);
