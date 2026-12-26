const n = (v: string | undefined, d: number) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  port: n(process.env.PORT, 8787),
  databaseUrl: process.env.DATABASE_URL, // postgres://… (Neon/Supabase). Unset → embedded Postgres (PGlite)
  pglitePath: process.env.PGLITE_PATH, // optional dir for persistent embedded DB
  dataDir: process.env.DATA_DIR ?? 'data/twiggy',
  /** Secret that signs confirmation ids. MUST be set in production. */
  confirmationSecret: process.env.CONFIRMATION_SECRET ?? 'dev-only-secret-change-me-in-production',
  confirmationTtlSec: n(process.env.CONFIRMATION_TTL_SEC, 300),
  /** Orders above this need a second, explicit confirmation. */
  highValueInr: n(process.env.HIGH_VALUE_INR, 2000),
  /** Order simulator speed: 30 → one real second = 30 simulated seconds (a 30 min order lands in ~1 min). */
  simSpeed: n(process.env.SIM_SPEED, 30),
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '', // public OAuth client id; unset hides the Google button
  /** Neon Realtime (optional): powers the live order activity feed. The URL is public, the secret is not. */
  realtime: { url: process.env.NEON_REALTIME_URL ?? '', secret: process.env.NEON_REALTIME_SECRET ?? '' },
  maxQtyPerLine: 20,
  maxTotalQty: 50,
  evalTokenEnabled: process.env.ENABLE_EVAL_TOKEN !== 'false',
  llm: {
    baseUrl: (process.env.LLM_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, ''),
    apiKey: process.env.LLM_API_KEY ?? '',
    model: process.env.LLM_MODEL ?? 'gemini-3.5-flash-lite',
    priceInPerM: n(process.env.LLM_PRICE_IN_PER_M, 0.1), // USD per 1M input tokens (for eval cost report)
    priceOutPerM: n(process.env.LLM_PRICE_OUT_PER_M, 0.4),
    maxSteps: n(process.env.LLM_MAX_STEPS, 12),
    timeoutMs: n(process.env.LLM_TIMEOUT_MS, 30_000), // give up when the model sends nothing for this long
  },
};
