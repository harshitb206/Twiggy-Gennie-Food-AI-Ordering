import { Catalog } from '../src/catalog/load.js';
import { openDb } from '../src/db.js';
import { AuthService } from '../src/services/auth.js';
import { Commerce } from '../src/services/commerce.js';

export async function setup() {
  const db = await openDb();
  const cat = new Catalog();
  return { db, cat, auth: new AuthService(db, cat), commerce: new Commerce(db, cat) };
}
let n = 0;
export async function mkUser(auth: AuthService, p: { diet?: string; allergens?: string[]; city?: string; budget?: number } = {}) {
  return auth.createUser({ email: `t${Date.now()}${n++}@x.dev`, city: p.city ?? 'Bengaluru', diet: p.diet ?? 'nonveg', allergens: p.allergens ?? [], budget: p.budget ?? 500, isEval: true });
}
export async function expectCode(p: Promise<unknown>, code: string) {
  try { await p; } catch (e: any) { if (e.code !== code) throw new Error(`expected ${code}, got ${e.code}: ${e.message}`); return e; }
  throw new Error(`expected ${code}, but call succeeded`);
}
