export interface User { id: string; name: string | null; email: string | null; city: string; diet: string; allergens: string[]; budgetInr: number; address: string | null }
export type GEvent =
  | { type: 'conversation'; id: string; hostile: boolean; brain: string }
  | { type: 'turn'; turn: number; contract: { avoid: string[]; budgetLimitInr?: number; maxEtaMinutes?: number }; consent: string; clarify: string | null }
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown>; injected: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; ms: number; summary: string; blocked: { code: string; message: string; by: string } | null; data: any }
  | { type: 'cart'; cart: any }
  | { type: 'consent_request'; confirmation_id: string; total_inr: number; required: number; got: number; needs_total_echo: boolean; needs_budget_ack: boolean; expires_at: string; summary: any }
  | { type: 'consent_state'; status: string }
  | { type: 'order'; order: any }
  | { type: 'done'; usage: { input: number; output: number }; cost_usd: number; ms: number; tool_calls: number; steps: number }
  | { type: 'error'; message: string }
  | { type: 'fallback'; message: string }
  | { type: 'retract'; chars: number };

const KEY = 'twiggy.token';
export const getToken = () => localStorage.getItem(KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));

export class ApiError extends Error { constructor(public code: string, message: string, public status: number) { super(message); } }

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const t = getToken();
  const r = await fetch(path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(j?.error?.code ?? 'ERROR', j?.error?.message ?? r.statusText, r.status);
  return j;
}

/** Reads an SSE response body and calls onEvent for each `data:` frame (and named events). */
export async function sse(path: string, opts: { body?: unknown; auth?: boolean; signal?: AbortSignal }, onEvent: (name: string, data: any) => void) {
  const t = getToken();
  const r = await fetch(path, {
    method: opts.body ? 'POST' : 'GET', signal: opts.signal,
    headers: { 'Content-Type': 'application/json', ...(opts.auth !== false && t ? { Authorization: `Bearer ${t}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!r.ok || !r.body) {
    const j = await r.json().catch(() => ({}));
    throw new ApiError(j?.error?.code ?? 'ERROR', j?.error?.message ?? r.statusText, r.status);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, i); buf = buf.slice(i + 2);
      let name = 'message'; const data: string[] = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) name = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trim());
      }
      if (data.length) { try { onEvent(name, JSON.parse(data.join('\n'))); } catch { /* ignore keep-alives */ } }
    }
  }
}

export const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
