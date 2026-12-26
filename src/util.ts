import { createHash, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';

export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
    public hint?: string,
    public status = 400,
  ) {
    super(message);
  }
  toJSON() {
    return { code: this.code, message: this.message, details: this.details, hint: this.hint };
  }
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const rid = (prefix: string, bytes = 9) => `${prefix}_${randomBytes(bytes).toString('base64url')}`;
export const b64u = (s: string) => Buffer.from(s).toString('base64url');
export const unb64u = (s: string) => Buffer.from(s, 'base64url').toString();

export function hmac(secret: string, data: string) {
  return createHmac('sha256', secret).update(data).digest('base64url');
}
export function safeEqual(a: string, b: string) {
  const A = Buffer.from(a), B = Buffer.from(b);
  return A.length === B.length && timingSafeEqual(A, B);
}

/** Canonical JSON (sorted keys) so hashes are stable. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as any)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Money is whole/decimal rupees; arithmetic goes through paise to avoid float drift. */
export const toPaise = (rs: number) => Math.round(rs * 100);
export const fromPaise = (p: number) => p / 100;
export const round1 = (n: number) => Math.round(n * 10) / 10;
