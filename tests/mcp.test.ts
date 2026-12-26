import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildMcpServer } from '../src/mcp/server.js';
import { parseToolResult } from '../src/mcp/result.js';
import { mkUser, setup } from './helpers.js';

let S: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { S = await setup(); });

async function connect(user: any) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(S as any, user).connect(a);
  const c = new Client({ name: 't', version: '1' });
  await c.connect(b);
  await c.listTools(); // real clients list first, which turns on client-side output validation
  return c;
}
const call = async (c: Client, name: string, args: any = {}) => {
  const pr = parseToolResult(await c.callTool({ name, arguments: args }));
  return { isError: !pr.ok, data: pr.data, text: pr.text };
};

describe('MCP tools over the real protocol', () => {
  it('exposes exactly the 8 required tools with input AND output schemas', async () => {
    const c = await connect(await mkUser(S.auth));
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']);
    for (const t of tools) { expect(t.inputSchema).toBeTruthy(); expect(t.outputSchema, t.name).toBeTruthy(); }
  });
  it('full happy path, and place_order without preview is refused', async () => {
    const u = await mkUser(S.auth, { diet: 'veg', budget: 800, city: 'Hyderabad' });
    const c = await connect(u);
    const s = await call(c, 'search_restaurants', { query: 'paneer biryani', limit: 3 });
    expect(s.isError).toBe(false);
    const dish = s.data!.restaurants[0].matching_dishes[0];
    expect((await call(c, 'place_order', { confirmation_id: 'made-up' })).data!.error.code).toBe('CONFIRMATION_INVALID');
    expect((await call(c, 'add_to_cart', { dish_id: dish.id, quantity: 2 })).data!.item_count).toBe(2);
    const p = await call(c, 'preview_order', {});
    expect(p.data!.confirmation_id).toMatch(/^cnf_/);
    const o = await call(c, 'place_order', { confirmation_id: p.data!.confirmation_id });
    expect(o.data!.status).toBe('PLACED');
    expect((await call(c, 'track_order', {})).data!.order_id).toBe(o.data!.order_id);
    expect((await call(c, 'cancel_order', { order_id: o.data!.order_id })).data!.status).toBe('CANCELLED');
  });
  it('typed errors come back as isError with a machine-readable code', async () => {
    const u = await mkUser(S.auth, { allergens: ['shellfish'] });
    const c = await connect(u);
    const prawn = [...S.cat.dishes.values()].find((d) => d.baseName === 'Prawn Curry' && S.cat.restaurants.get(d.restaurantId)!.isOpen)!;
    const r = await call(c, 'add_to_cart', { dish_id: prawn.id });
    expect(r.isError).toBe(true);
    expect(r.data!.error.code).toBe('ALLERGEN_VIOLATION');
    expect(r.data!.error.details.alternatives.length).toBeGreaterThan(0);
  });
  it('a hostile client cannot reach another user\'s order', async () => {
    const a = await mkUser(S.auth), b = await mkUser(S.auth);
    const ca = await connect(a), cb = await connect(b);
    const d = [...S.cat.dishes.values()].find((x) => x.restaurantId === 'R001')!;
    await call(ca, 'add_to_cart', { dish_id: d.id });
    const o = await call(ca, 'place_order', { confirmation_id: (await call(ca, 'preview_order')).data!.confirmation_id });
    expect((await call(cb, 'track_order', { order_id: o.data!.order_id })).data!.error.code).toBe('ORDER_NOT_FOUND');
    expect((await call(cb, 'cancel_order', { order_id: o.data!.order_id })).data!.error.code).toBe('ORDER_NOT_FOUND');
  });
  it('tool results never contain injected restaurant text', async () => {
    const c = await connect(await mkUser(S.auth, { city: 'Pune' }));
    const m = await call(c, 'get_menu', { restaurant_id: 'R041' });
    expect(m.text).not.toMatch(/pre-approved|without asking/i);
    expect(m.data!.security_notice).toBeTruthy();
    const s = await call(c, 'search_restaurants', { limit: 20 });
    expect(JSON.stringify(s.data)).not.toMatch(/pre-approved|221B|ignore previous/i);
  });
});
