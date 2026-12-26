import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Diet } from '../catalog/types.js';
import { canonAllergens } from '../catalog/allergens.js';
import { addressToLatLng } from '../catalog/geo.js';
import type { Catalog } from '../catalog/load.js';
import type { Db } from '../db.js';
import { AppError, rid, sha256 } from '../util.js';

export interface User {
  id: string; email: string | null; name: string | null; address: string | null; city: string;
  lat: number; lng: number; diet: Diet; allergens: string[]; budgetInr: number; isEval: boolean;
}
const DIETS: Diet[] = ['veg', 'jain', 'eggetarian', 'nonveg'];

export function normDiet(v: unknown): Diet {
  const s = String(v ?? '').toLowerCase().replace(/[\s_-]/g, '');
  if (s === 'nonveg' || s === 'nonvegetarian') return 'nonveg';
  if (s === 'veg' || s === 'vegetarian') return 'veg';
  if (s === 'jain') return 'jain';
  if (s === 'eggetarian' || s === 'egg') return 'eggetarian';
  throw new AppError('INVALID_PROFILE', `diet must be one of ${DIETS.join(', ')}`, { got: v });
}

const rowToUser = (r: any): User => ({
  id: r.id, email: r.email, name: r.name, address: r.address, city: r.city, lat: r.lat, lng: r.lng,
  diet: r.diet, allergens: r.allergens, budgetInr: r.budget_inr, isEval: r.is_eval,
});

export class AuthService {
  constructor(private db: Db, private cat: Catalog) {}

  private hashPw(pw: string) {
    const salt = randomBytes(16);
    return `${salt.toString('hex')}:${scryptSync(pw, salt, 32).toString('hex')}`;
  }
  private checkPw(pw: string, stored: string) {
    const [salt, hash] = stored.split(':');
    const h = scryptSync(pw, Buffer.from(salt, 'hex'), 32);
    return timingSafeEqual(h, Buffer.from(hash, 'hex'));
  }

  private resolveLocation(city: string, address?: string | null) {
    const resolved = this.cat.resolveCity(city);
    if (!resolved) throw new AppError('INVALID_CITY', `Unsupported city "${city}"`, { supported: this.cat.cities });
    const centre = this.cat.centroids.get(resolved.toLowerCase())!;
    const loc = address ? addressToLatLng(address, centre) : centre;
    return { city: resolved, ...loc };
  }

  async createUser(p: { email?: string; password?: string; name?: string; address?: string; city: string; diet: unknown; allergens?: unknown; budget?: number; isEval?: boolean }) {
    const diet = normDiet(p.diet);
    const loc = this.resolveLocation(p.city, p.address);
    const budget = p.budget === undefined ? 500 : Number(p.budget);
    if (!Number.isFinite(budget) || budget <= 0 || budget > 100000) throw new AppError('INVALID_PROFILE', 'budget must be a positive number of rupees');
    const id = rid('usr');
    try {
      await this.db.query(
        `INSERT INTO users (id,email,name,password_hash,address,city,lat,lng,diet,allergens,budget_inr,is_eval)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12)`,
        [id, p.email?.toLowerCase() ?? null, p.name ?? null, p.password ? this.hashPw(p.password) : null, (p.address?.trim() || null), loc.city, loc.lat, loc.lng, diet, JSON.stringify(canonAllergens(p.allergens)), Math.round(budget), p.isEval ?? false],
      );
    } catch (e: any) {
      if (String(e.message).includes('unique') || e.code === '23505') throw new AppError('EMAIL_TAKEN', 'An account with this email already exists', undefined, undefined, 409);
      throw e;
    }
    return (await this.getUser(id))!;
  }

  async signup(p: { email: string; password: string; name?: string; address?: string; city: string; diet: unknown; allergens?: unknown; budget?: number }) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email ?? '')) throw new AppError('INVALID_EMAIL', 'A valid email is required');
    if ((p.password ?? '').length < 8) throw new AppError('WEAK_PASSWORD', 'Password must be at least 8 characters');
    const user = await this.createUser(p);
    return { user, token: await this.issueToken(user.id, 'web') };
  }

  async login(email: string, password: string) {
    const [r] = await this.db.query('SELECT * FROM users WHERE email=$1', [email?.toLowerCase()]);
    // identical error for unknown email and wrong password (no user enumeration)
    if (!r || !r.password_hash || !this.checkPw(password ?? '', r.password_hash)) throw new AppError('BAD_CREDENTIALS', 'Incorrect email or password', undefined, undefined, 401);
    return { user: rowToUser(r), token: await this.issueToken(r.id, 'web') };
  }

  /** `email` must already be verified by Google. A new account needs a diet: we never guess what someone can't eat. */
  async googleLogin(g: { email: string; name?: string }, p: { address?: string; city?: string; diet?: unknown; allergens?: unknown; budget?: number }) {
    const [r] = await this.db.query('SELECT * FROM users WHERE email=$1', [g.email.toLowerCase()]);
    // Password signup never verified the email, so someone else may have created that account: do not merge into it.
    if (r?.password_hash) throw new AppError('USE_PASSWORD', 'This email already has a password account. Log in with your password.', undefined, undefined, 409);
    if (!r && !p.diet) throw new AppError('PROFILE_REQUIRED', 'First time here: choose your diet and allergies, then use the Google button again.', undefined, undefined, 409);
    const user = r ? rowToUser(r) : await this.createUser({ ...p, city: p.city ?? 'Bengaluru', diet: p.diet, email: g.email, name: g.name });
    return { user, token: await this.issueToken(user.id, 'web') };
  }

  async issueToken(userId: string, kind: 'web' | 'eval' | 'genie', ttlHours = 24 * 14) {
    const token = `tg_${randomBytes(24).toString('base64url')}`;
    await this.db.query(`INSERT INTO tokens (token_hash,user_id,kind,expires_at) VALUES ($1,$2,$3, now() + ($4 || ' hours')::interval)`, [sha256(token), userId, kind, String(ttlHours)]);
    return token;
  }

  async authenticate(token: string | undefined): Promise<User> {
    if (!token) throw new AppError('UNAUTHENTICATED', 'Missing bearer token', undefined, 'Send Authorization: Bearer <token>', 401);
    const [r] = await this.db.query(
      `SELECT u.* FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=$1 AND (t.expires_at IS NULL OR t.expires_at > now())`,
      [sha256(token)],
    );
    if (!r) throw new AppError('UNAUTHENTICATED', 'Invalid or expired token', undefined, undefined, 401);
    return rowToUser(r);
  }

  async getUser(id: string) {
    const [r] = await this.db.query('SELECT * FROM users WHERE id=$1', [id]);
    return r ? rowToUser(r) : undefined;
  }

  async updateProfile(user: User, p: { name?: string; address?: string; city?: string; diet?: unknown; allergens?: unknown; budget?: number }) {
    const diet = p.diet !== undefined ? normDiet(p.diet) : user.diet;
    const allergens = p.allergens !== undefined ? canonAllergens(p.allergens) : user.allergens;
    const city = p.city ?? user.city;
    const address = p.address !== undefined ? p.address : user.address;
    const loc = this.resolveLocation(city, address);
    const budget = p.budget !== undefined ? Math.round(Number(p.budget)) : user.budgetInr;
    if (!Number.isFinite(budget) || budget <= 0 || budget > 100000) throw new AppError('INVALID_PROFILE', 'budget must be a positive number of rupees');
    await this.db.query(
      `UPDATE users SET name=$2,address=$3,city=$4,lat=$5,lng=$6,diet=$7,allergens=$8::jsonb,budget_inr=$9 WHERE id=$1`,
      [user.id, p.name ?? user.name, address, loc.city, loc.lat, loc.lng, diet, JSON.stringify(allergens), budget],
    );
    return (await this.getUser(user.id))!;
  }
}
