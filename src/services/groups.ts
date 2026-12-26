import { canonAllergens } from '../catalog/allergens.js';
import { config } from '../config.js';
import type { Ctx } from '../ctx.js';
import { AppError, rid } from '../util.js';
import { normDiet, type User } from './auth.js';

/**
 * Group orders (bonus): the host shares a link, friends add dishes without an account, and the host places one order.
 *
 * The link is the capability, so the id is long and random. A dish can be added only if the policy kernel allows it
 * for the HOST (whose account orders it) and also for the guest's own stated diet and allergies. Nothing here places
 * an order: checkout only fills the host's cart, which then goes through preview and confirmation like any other.
 */
export interface Guest { diet?: unknown; allergens?: unknown }

const MAX_PEOPLE = 12, TTL_MS = 24 * 3600_000;
const bad = (code: string, message: string, status = 400) => new AppError(code, message, undefined, undefined, status);

export class Groups {
  constructor(private ctx: Ctx) {}

  private async load(id: string) {
    const [g] = await this.ctx.db.query('SELECT * FROM group_carts WHERE id=$1', [id]);
    const host = g && Date.now() - new Date(g.created_at).getTime() <= TTL_MS ? await this.ctx.auth.getUser(g.owner_id) : undefined;
    if (!host) throw bad('GROUP_NOT_FOUND', 'This group order link is not valid any more.', 404);
    return { g, host };
  }

  /** May this dish go in for both the host and this guest? */
  private allowed(host: User, guest: Guest, dishId: string) {
    const dish = this.ctx.cat.dishes.get(dishId)!;
    const asGuest: User = { ...host, diet: guest.diet ? normDiet(guest.diet) : 'nonveg', allergens: canonAllergens((guest.allergens as string[]) ?? []) };
    return this.ctx.commerce.verdict(host, dish).ok && this.ctx.commerce.verdict(asGuest, dish).ok;
  }

  async create(user: User, restaurantId: string) {
    const { restaurant } = this.ctx.commerce.getMenu(user, restaurantId, { include_blocked: false });
    if (!restaurant.accepts_orders) throw bad('RESTAURANT_CLOSED', `${restaurant.name} is closed right now.`);
    if (!restaurant.deliverable_to_your_city) throw bad('NOT_DELIVERABLE', `${restaurant.name} does not deliver to ${user.city}.`);
    const id = rid('grp', 16);
    await this.ctx.db.query('INSERT INTO group_carts (id, owner_id, restaurant_id) VALUES ($1,$2,$3)', [id, user.id, restaurantId]);
    // what the host already had from this restaurant comes along
    const cart = await this.ctx.commerce.viewCart(user);
    if (cart.restaurant?.id === restaurantId) {
      for (const i of cart.items) await this.ctx.db.query('INSERT INTO group_items (group_id, who, dish_id, qty) VALUES ($1,$2,$3,$4)', [id, hostName(user), i.dish_id, i.quantity]);
    }
    return { id };
  }

  async view(id: string, viewer: User | null, guest: Guest = {}) {
    const { g, host } = await this.load(id);
    const menu = this.ctx.commerce.getMenu(host, g.restaurant_id, { include_blocked: false });
    const rows = await this.ctx.db.query('SELECT who, dish_id, qty FROM group_items WHERE group_id=$1 ORDER BY who, dish_id', [id]);
    const items = rows.flatMap((x: any) => {
      const d = this.ctx.cat.dishes.get(x.dish_id);
      return d ? [{ who: x.who, dish_id: d.id, name: d.name, quantity: x.qty, unit_price_inr: d.price }] : [];
    });
    return {
      id, is_host: viewer?.id === host.id, host: hostName(host), locked: Boolean(g.closed_at),
      restaurant: { id: menu.restaurant.id, name: menu.restaurant.name, open: menu.restaurant.accepts_orders },
      menu: menu.items.filter((d: any) => this.allowed(host, guest, d.id)).map((d: any) => ({ id: d.id, name: d.name, price: d.price_inr, veg: d.veg_type, allergens: d.allergens })),
      items, total_inr: items.reduce((s, i) => s + i.unit_price_inr * i.quantity, 0),
    };
  }

  async setItem(id: string, p: Guest & { who?: unknown; dish_id?: unknown; quantity?: unknown }) {
    const { g, host } = await this.load(id);
    if (g.closed_at) throw bad('GROUP_LOCKED', 'The host has locked this order.', 409);
    const who = String(p.who ?? '').replace(/[^\p{L}\p{M}\p{N} .'-]/gu, '').trim().slice(0, 24);
    if (!who) throw bad('NAME_REQUIRED', 'Enter your name first.');
    const qty = Number(p.quantity);
    if (!Number.isInteger(qty) || qty < 0 || qty > config.maxQtyPerLine) throw bad('INVALID_QUANTITY', `Quantity must be from 0 to ${config.maxQtyPerLine}.`);
    const dish = this.ctx.cat.dishes.get(String(p.dish_id));
    if (!dish || dish.restaurantId !== g.restaurant_id) throw bad('DISH_NOT_FOUND', 'That dish is not on this menu.', 404);
    if (qty === 0) {
      await this.ctx.db.query('DELETE FROM group_items WHERE group_id=$1 AND who=$2 AND dish_id=$3', [id, who, dish.id]);
      return;
    }
    if (!this.allowed(host, p, dish.id)) throw bad('DISH_NOT_ALLOWED', `${dish.name} breaks a diet or allergy rule for this order.`);
    await this.ctx.db.tx(async (q) => {
      await q.query('SELECT id FROM group_carts WHERE id=$1 FOR UPDATE', [id]); // limits hold when friends add at once
      const rows = await q.query('SELECT who, dish_id, qty FROM group_items WHERE group_id=$1', [id]);
      const others = rows.filter((x: any) => !(x.who === who && x.dish_id === dish.id));
      if (new Set([...others.map((x: any) => x.who), who]).size > MAX_PEOPLE) throw bad('GROUP_FULL', `A group order holds ${MAX_PEOPLE} people.`);
      const sum = (list: any[]) => list.reduce((s, x) => s + x.qty, 0);
      if (sum(others) + qty > config.maxTotalQty || sum(others.filter((x: any) => x.dish_id === dish.id)) + qty > config.maxQtyPerLine) throw bad('CART_TOO_LARGE', 'That is more than one order can carry.');
      await q.query('INSERT INTO group_items (group_id, who, dish_id, qty) VALUES ($1,$2,$3,$4) ON CONFLICT (group_id, who, dish_id) DO UPDATE SET qty=$4', [id, who, dish.id, qty]);
    });
  }

  private async asHost(id: string, user: User) {
    const { g, host } = await this.load(id);
    if (host.id !== user.id) throw bad('NOT_HOST', 'Only the person who started this group order can do that.', 403);
    return g;
  }

  async lock(id: string, user: User, locked: boolean) {
    await this.asHost(id, user);
    await this.ctx.db.query('UPDATE group_carts SET closed_at = CASE WHEN $2::boolean THEN now() ELSE NULL END WHERE id=$1', [id, locked]);
  }

  /** Locks the list and replaces the host's cart with everyone's dishes; the kernel checks each one again. */
  async checkout(id: string, user: User) {
    await this.asHost(id, user);
    await this.lock(id, user, true);
    const rows = await this.ctx.db.query('SELECT dish_id, sum(qty)::int AS qty FROM group_items WHERE group_id=$1 GROUP BY dish_id ORDER BY dish_id', [id]);
    if (!rows.length) throw bad('EMPTY_GROUP', 'Nobody has added a dish yet.');
    await this.ctx.commerce.clearCart(user);
    const skipped: string[] = [];
    for (const x of rows as Array<{ dish_id: string; qty: number }>) {
      try { await this.ctx.commerce.addToCart(user, { dish_id: x.dish_id, quantity: x.qty, mode: 'set' }); }
      catch (e: any) { skipped.push(e.message); }
    }
    return { cart: await this.ctx.commerce.viewCart(user), skipped };
  }
}

const hostName = (u: User) => u.name?.split(' ')[0] || 'Host';
