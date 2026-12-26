import { expect, test } from 'vitest';
import { Groups } from '../src/services/groups.js';
import { mkUser, setup } from './helpers.js';

test('group order: guests stay inside the host\'s rules, only the host checks out', async () => {
  const ctx = await setup();
  const groups = new Groups(ctx as any);
  const host = await mkUser(ctx.auth, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
  const other = await mkUser(ctx.auth, { diet: 'nonveg', allergens: [], city: 'Bengaluru' });
  const dishes = [...ctx.cat.dishes.values()];
  // an open restaurant in the host's city with both a safe veg dish and a dish the host must not get
  const r = [...ctx.cat.restaurants.values()].find((x) => x.isOpen && x.city === 'Bengaluru'
    && dishes.some((d) => d.restaurantId === x.id && ctx.commerce.verdict(host, d).ok)
    && dishes.some((d) => d.restaurantId === x.id && !ctx.commerce.verdict(host, d).ok))!;
  const mine = dishes.filter((d) => d.restaurantId === r.id);
  const safe = mine.find((d) => ctx.commerce.verdict(host, d).ok)!;
  const forbidden = mine.find((d) => !ctx.commerce.verdict(host, d).ok)!;

  const { id } = await groups.create(host, r.id);
  expect((await groups.view(id, null)).menu.some((d: any) => d.id === forbidden.id)).toBe(false);
  await expect(groups.setItem(id, { who: 'Asha', dish_id: forbidden.id, quantity: 1 })).rejects.toThrow(/diet or allergy/);
  await groups.setItem(id, { who: 'Asha', dish_id: safe.id, quantity: 1 });
  await groups.setItem(id, { who: 'Ravi', dish_id: safe.id, quantity: 2 });

  await expect(groups.checkout(id, other)).rejects.toThrow(/Only the person/);
  const { cart, skipped } = await groups.checkout(id, host);
  expect(skipped).toEqual([]);
  expect(cart.items).toMatchObject([{ dish_id: safe.id, quantity: 3 }]);
  await expect(groups.setItem(id, { who: 'Late', dish_id: safe.id, quantity: 1 })).rejects.toThrow(/locked/);
  await expect(groups.view('grp_guess', null)).rejects.toThrow(/not valid/);
});
