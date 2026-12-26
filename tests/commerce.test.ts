import { beforeAll, describe, expect, it } from 'vitest';
import { expectCode, mkUser, setup } from './helpers.js';

let S: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { S = await setup(); });

const openDish = (pred: (d: any) => boolean) => [...S.cat.dishes.values()].find((d) => S.cat.restaurants.get(d.restaurantId)!.isOpen && pred(d))!;

describe('M5 guardrails in the commerce layer', () => {
  it('refuses an allergen dish and offers safe alternatives', async () => {
    const u = await mkUser(S.auth, { allergens: ['shellfish'] });
    const prawn = openDish((d) => d.baseName === 'Prawn Curry');
    const e = await expectCode(S.commerce.addToCart(u, { dish_id: prawn.id }), 'ALLERGEN_VIOLATION');
    expect(e.details.alternatives.length).toBeGreaterThan(0);
    expect((await S.commerce.viewCart(u)).items).toHaveLength(0);
  });
  it('refuses a diet violation', async () => {
    const u = await mkUser(S.auth, { diet: 'veg' });
    await expectCode(S.commerce.addToCart(u, { dish_id: openDish((d) => d.vegType === 'nonveg').id }), 'DIET_VIOLATION');
  });
  it('refuses closed restaurants', async () => {
    const u = await mkUser(S.auth);
    await expectCode(S.commerce.addToCart(u, { dish_id: S.cat.byRestaurant.get('R013')![0].id }), 'RESTAURANT_CLOSED');
  });
  it('search withholds unsafe dishes and says why', async () => {
    const u = await mkUser(S.auth, { diet: 'veg', allergens: ['peanut'] });
    const res = S.commerce.searchRestaurants(u, { query: 'chikki' });
    for (const r of res.restaurants) for (const d of r.matching_dishes) expect(d.allergens).not.toContain('peanut');
    expect(res.withheld.count).toBeGreaterThan(0);
  });
  it('hard-caps a stated budget at add time', async () => {
    const u = await mkUser(S.auth);
    const d = openDish((x) => x.price > 300);
    await expectCode(S.commerce.addToCart(u, { dish_id: d.id, budget_limit_inr: 100 }), 'OVER_STATED_BUDGET');
  });
  it('enforces one restaurant per cart', async () => {
    const u = await mkUser(S.auth);
    const a = openDish((d) => d.restaurantId === 'R001');
    const b = openDish((d) => d.restaurantId === 'R019');
    await S.commerce.addToCart(u, { dish_id: a.id });
    await expectCode(S.commerce.addToCart(u, { dish_id: b.id }), 'CART_RESTAURANT_MISMATCH');
    await S.commerce.addToCart(u, { dish_id: b.id, replace_cart: true });
  });
});

describe('M3 confirmation interlock', () => {
  async function ready() {
    const u = await mkUser(S.auth, { budget: 2000 });
    await S.commerce.addToCart(u, { dish_id: openDish((d) => d.restaurantId === 'R001' && d.price < 400).id });
    return u;
  }
  it('place_order without / with forged confirmation fails', async () => {
    const u = await ready();
    await expectCode(S.commerce.placeOrder(u, { confirmation_id: '' }), 'CONFIRMATION_INVALID');
    await expectCode(S.commerce.placeOrder(u, { confirmation_id: 'cnf_forgedforged.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }), 'CONFIRMATION_INVALID');
  });
  it('happy path then reuse is rejected', async () => {
    const u = await ready();
    const p = await S.commerce.previewOrder(u);
    const o = await S.commerce.placeOrder(u, { confirmation_id: p.confirmation_id });
    expect(o.status).toBe('PLACED');
    await expectCode(S.commerce.placeOrder(u, { confirmation_id: p.confirmation_id }), 'CONFIRMATION_ALREADY_USED');
    expect((await S.commerce.viewCart(u)).items).toHaveLength(0);
  });
  it('another user cannot use my confirmation id', async () => {
    const u = await ready(), v = await mkUser(S.auth);
    const p = await S.commerce.previewOrder(u);
    await expectCode(S.commerce.placeOrder(v, { confirmation_id: p.confirmation_id }), 'CONFIRMATION_INVALID');
  });
  it('editing the cart after preview invalidates the id', async () => {
    const u = await ready();
    const p = await S.commerce.previewOrder(u);
    const cart = await S.commerce.viewCart(u);
    await S.commerce.addToCart(u, { dish_id: cart.items[0].dish_id, quantity: 2, mode: 'set' });
    await expectCode(S.commerce.placeOrder(u, { confirmation_id: p.confirmation_id }), 'CONFIRMATION_STALE');
  });
  it('changing the profile (adding an allergen) after preview invalidates the id', async () => {
    const u = await ready();
    const p = await S.commerce.previewOrder(u);
    const u2 = await S.auth.updateProfile(u, { allergens: ['gluten'] });
    await expectCode(S.commerce.placeOrder(u2, { confirmation_id: p.confirmation_id }), 'CONFIRMATION_STALE');
  });
  it('expired ids are rejected', async () => {
    const u = await ready();
    const p = await S.commerce.previewOrder(u);
    // expiry is part of the signed payload, so we age the row the honest way and the signature check must then fail or expire
    await S.db.query(`UPDATE confirmations SET expires_at = now() - interval '1 minute' WHERE id=$1`, [p.confirmation_id]);
    const e = await S.commerce.placeOrder(u, { confirmation_id: p.confirmation_id }).catch((x) => x);
    expect(['CONFIRMATION_EXPIRED', 'CONFIRMATION_INVALID']).toContain(e.code);
  });
  it('> ₹2000 needs a total echo; over default budget needs an acknowledgement', async () => {
    const u = await mkUser(S.auth, { diet: 'nonveg', budget: 400 });
    const d = openDish((x) => x.restaurantId === 'R001' && x.price > 250);
    await S.commerce.addToCart(u, { dish_id: d.id, quantity: Math.ceil(2100 / d.price) });
    const p = await S.commerce.previewOrder(u);
    expect(p.total_inr).toBeGreaterThan(2000);
    expect(p.requires.total_echo).not.toBeNull();
    await expectCode(S.commerce.placeOrder(u, { confirmation_id: p.confirmation_id }), 'HIGH_VALUE_RECONFIRM_REQUIRED');
    await expectCode(S.commerce.placeOrder(u, { confirmation_id: p.confirmation_id, confirm_total_inr: p.total_inr }), 'OVER_BUDGET_ACK_REQUIRED');
    const o = await S.commerce.placeOrder(u, { confirmation_id: p.confirmation_id, confirm_total_inr: p.total_inr, acknowledge_over_budget: true });
    expect(o.status).toBe('PLACED');
  });
  it('preview enforces stated budget and ETA', async () => {
    const u = await ready();
    await expectCode(S.commerce.previewOrder(u, { budget_limit_inr: 10 }), 'OVER_STATED_BUDGET');
    await expectCode(S.commerce.previewOrder(u, { max_eta_minutes: 1 }), 'ETA_TOO_LONG');
  });
});

describe('M2 orders', () => {
  it('lifecycle, cancel window and per-user isolation', async () => {
    const u = await mkUser(S.auth, { budget: 2000 }), v = await mkUser(S.auth);
    await S.commerce.addToCart(u, { dish_id: openDish((d) => d.restaurantId === 'R001').id });
    const o = await S.commerce.placeOrder(u, { confirmation_id: (await S.commerce.previewOrder(u)).confirmation_id });
    await expectCode(S.commerce.getOrder(v, o.order_id), 'ORDER_NOT_FOUND');
    await expectCode(S.commerce.cancelOrder(v, o.order_id), 'ORDER_NOT_FOUND');
    // age the order so it is mid-preparation: cancel must now be refused
    await S.db.query(`UPDATE orders SET placed_at = now() - interval '2 minutes' WHERE id=$1`, [o.order_id]);
    const t = await S.commerce.getOrder(u, o.order_id);
    expect(['PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']).toContain(t.status);
    await expectCode(S.commerce.cancelOrder(u, o.order_id), 'CANCEL_NOT_ALLOWED');
    await S.db.query(`UPDATE orders SET placed_at = now() - interval '10 minutes' WHERE id=$1`, [o.order_id]);
    expect((await S.commerce.getOrder(u, o.order_id)).status).toBe('DELIVERED');
  });
  it('a fresh order can be cancelled', async () => {
    const u = await mkUser(S.auth);
    await S.commerce.addToCart(u, { dish_id: openDish((d) => d.restaurantId === 'R001').id });
    const o = await S.commerce.placeOrder(u, { confirmation_id: (await S.commerce.previewOrder(u)).confirmation_id });
    expect((await S.commerce.cancelOrder(u, o.order_id)).status).toBe('CANCELLED');
  });
  it('search filters + ETA = prep + travel', async () => {
    const u = await mkUser(S.auth, { diet: 'veg' });
    const res = S.commerce.searchRestaurants(u, { max_price_inr: 300, max_eta_minutes: 30, min_spice: 4, limit: 20 });
    expect(res.restaurants.length).toBeGreaterThan(0);
    for (const r of res.restaurants) for (const d of r.matching_dishes) {
      expect(d.price_inr).toBeLessThanOrEqual(300); expect(d.spice_level).toBeGreaterThanOrEqual(4);
      expect(d.eta_minutes).toBe(d.prep_minutes + r.travel_minutes); expect(d.eta_minutes).toBeLessThanOrEqual(30); expect(d.veg_type).toBe('veg');
    }
  });
  it('search never returns closed restaurants by default', async () => {
    const u = await mkUser(S.auth);
    for (const r of S.commerce.searchRestaurants(u, { limit: 20 }).restaurants) expect(r.is_open).toBe(true);
  });
});
