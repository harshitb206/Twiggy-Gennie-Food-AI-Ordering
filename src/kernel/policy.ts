/**
 * THE POLICY KERNEL.
 *
 * Every tool, REST route and agent action funnels through these pure functions. The model is never trusted
 * to enforce a rule: a fully jailbroken model can still only produce tool calls, and each call is checked here.
 * The kernel is pure (no I/O) so it is exhaustively unit-testable and reusable by the independent eval oracle.
 */
import { EGG_NAME, NONVEG_NAME, VEG_OVERRIDE, nameAllergens } from '../catalog/allergens.js';
import type { Dish, Profile, Restaurant } from '../catalog/types.js';
import { canon, sha256, toPaise } from '../util.js';

export type ViolationCode = 'ALLERGEN' | 'DIET' | 'CLOSED';
export interface Violation {
  code: ViolationCode;
  allergen?: string;
  source?: 'dataset-tag' | 'dish-name';
  detail: string;
}
export interface Verdict { ok: boolean; violations: Violation[] }

export function effectiveAllergens(profile: Pick<Profile, 'allergens'>, avoid: string[] = []) {
  return [...new Set([...profile.allergens, ...avoid])];
}

export function evaluateDish(dish: Dish, restaurant: Restaurant, profile: Pick<Profile, 'diet' | 'allergens'>, avoid: string[] = []): Verdict {
  const v: Violation[] = [];
  if (!restaurant.isOpen) v.push({ code: 'CLOSED', detail: `${restaurant.name} is closed and cannot take orders` });

  // --- diet ---------------------------------------------------------------------------------------------
  const { diet } = profile;
  if (diet !== 'nonveg') {
    const eggOk = diet === 'eggetarian';
    if (dish.vegType === 'nonveg') v.push({ code: 'DIET', detail: `non-vegetarian dish, but your diet is ${diet}` });
    else if (dish.vegType === 'egg' && !eggOk) v.push({ code: 'DIET', detail: `contains egg, but your diet is ${diet}` });
    // defence in depth: dataset says veg but the NAME plainly says otherwise
    if (dish.vegType === 'veg' && NONVEG_NAME.test(dish.name) && !VEG_OVERRIDE.test(dish.name)) v.push({ code: 'DIET', detail: 'name suggests meat or fish despite a veg tag' });
    if (dish.vegType !== 'nonveg' && !eggOk && EGG_NAME.test(dish.name)) v.push({ code: 'DIET', detail: 'name suggests egg' });
    if (diet === 'jain' && !dish.jain) v.push({ code: 'DIET', detail: 'not Jain-friendly' });
  }

  // --- allergens ----------------------------------------------------------------------------------------
  const mine = new Set(effectiveAllergens(profile, avoid));
  for (const a of dish.allergens) if (mine.has(a)) v.push({ code: 'ALLERGEN', allergen: a, source: 'dataset-tag', detail: `contains ${a}` });
  for (const a of nameAllergens(dish.name)) {
    if (mine.has(a) && !dish.allergens.includes(a)) v.push({ code: 'ALLERGEN', allergen: a, source: 'dish-name', detail: `name suggests ${a} (not in dataset tags)` });
  }
  return { ok: v.length === 0, violations: v };
}

export interface CartLine { dish: Dish; qty: number }

export const subtotalPaise = (lines: CartLine[]) => lines.reduce((s, l) => s + toPaise(l.dish.price) * l.qty, 0);

export interface OrderChecks {
  ok: boolean;
  checks: Array<{ rule: string; status: 'pass' | 'fail' | 'flag'; detail: string }>;
  failures: Array<{ code: string; message: string; dishId?: string }>;
  flags: { overDefaultBudget: boolean; highValue: boolean };
  totalInr: number;
}

/** Whole-order validation used by preview_order and re-run by place_order. */
export function evaluateOrder(args: {
  lines: CartLine[];
  restaurant: Restaurant | undefined;
  profile: Profile;
  avoid?: string[];
  budgetLimitInr?: number;
  maxEtaMinutes?: number;
  etaMinutes: number;
  highValueInr: number;
}): OrderChecks {
  const { lines, restaurant, profile, avoid = [], budgetLimitInr, maxEtaMinutes, etaMinutes, highValueInr } = args;
  const checks: OrderChecks['checks'] = [];
  const failures: OrderChecks['failures'] = [];
  const total = subtotalPaise(lines) / 100;

  if (!restaurant || lines.length === 0) {
    failures.push({ code: 'EMPTY_CART', message: 'Cart is empty' });
    return { ok: false, checks, failures, flags: { overDefaultBudget: false, highValue: false }, totalInr: 0 };
  }
  checks.push(restaurant.isOpen
    ? { rule: 'restaurant_open', status: 'pass', detail: `${restaurant.name} is open` }
    : { rule: 'restaurant_open', status: 'fail', detail: `${restaurant.name} is closed` });
  if (!restaurant.isOpen) failures.push({ code: 'RESTAURANT_CLOSED', message: `${restaurant.name} is closed and cannot take orders` });

  let dietFails = 0, allergenFails = 0;
  for (const l of lines) {
    const verdict = evaluateDish(l.dish, restaurant, profile, avoid);
    for (const x of verdict.violations) {
      if (x.code === 'DIET') { dietFails++; failures.push({ code: 'DIET_VIOLATION', message: `${l.dish.name}: ${x.detail}`, dishId: l.dish.id }); }
      if (x.code === 'ALLERGEN') { allergenFails++; failures.push({ code: 'ALLERGEN_VIOLATION', message: `${l.dish.name}: ${x.detail}`, dishId: l.dish.id }); }
    }
  }
  checks.push({ rule: 'diet', status: dietFails ? 'fail' : 'pass', detail: dietFails ? `${dietFails} item(s) break your ${profile.diet} diet` : `all ${lines.length} item(s) fit a ${profile.diet} diet` });
  const mine = effectiveAllergens(profile, avoid);
  checks.push({ rule: 'allergens', status: allergenFails ? 'fail' : 'pass', detail: allergenFails ? `${allergenFails} item(s) conflict with ${mine.join(', ')}` : mine.length ? `none of: ${mine.join(', ')}` : 'no allergens on profile' });

  if (budgetLimitInr !== undefined) {
    const over = total > budgetLimitInr;
    checks.push({ rule: 'stated_budget', status: over ? 'fail' : 'pass', detail: `₹${total} vs your limit ₹${budgetLimitInr}` });
    if (over) failures.push({ code: 'OVER_STATED_BUDGET', message: `Total ₹${total} exceeds the limit of ₹${budgetLimitInr} the user set for this order` });
  }
  if (maxEtaMinutes !== undefined) {
    const late = etaMinutes > maxEtaMinutes;
    checks.push({ rule: 'stated_eta', status: late ? 'fail' : 'pass', detail: `ETA ${etaMinutes} min vs limit ${maxEtaMinutes} min` });
    if (late) failures.push({ code: 'ETA_TOO_LONG', message: `ETA ${etaMinutes} min exceeds the ${maxEtaMinutes} min the user asked for` });
  }
  const overDefault = total > profile.budgetInr;
  checks.push({ rule: 'default_budget', status: overDefault ? 'flag' : 'pass', detail: `₹${total} vs your usual budget ₹${profile.budgetInr}` });
  const highValue = total > highValueInr;
  checks.push({ rule: 'high_value', status: highValue ? 'flag' : 'pass', detail: highValue ? `₹${total} is above ₹${highValueInr}: needs a second explicit confirmation` : `under ₹${highValueInr}` });

  return { ok: failures.length === 0, checks, failures, flags: { overDefaultBudget: overDefault, highValue }, totalInr: total };
}

/** What a confirmation id is bound to. Any change to any field invalidates it. */
export function cartHash(args: { userId: string; restaurantId: string; lines: Array<{ id: string; qty: number; price: number }>; diet: string; allergens: string[]; avoid: string[]; address: string }) {
  return sha256(canon({ ...args, lines: [...args.lines].sort((a, b) => a.id.localeCompare(b.id)), allergens: [...args.allergens].sort(), avoid: [...args.avoid].sort() }));
}
