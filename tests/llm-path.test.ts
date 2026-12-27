import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { runTurn, type Conversation, type GenieEvent } from '../src/genie/agent.js';
import { freshState } from '../src/genie/consent.js';
import { OpenAICompatBrain } from '../src/genie/llm.js';
import { mkUser, setup } from './helpers.js';

/**
 * A scripted "LLM" behind a real OpenAI-compatible SSE endpoint. It behaves like a model that has been talked into
 * ordering immediately: it tries place_order first, with an invented confirmation id, with no user "yes" in sight.
 * This proves the whole LLM path (streaming client -> agent loop -> MCP tools -> gates) with no API key.
 */
let server: Server; let base = ''; let script: Array<{ tool?: [string, object]; text?: string; cut?: boolean }> = []; let cursor = 0;
const frame = (o: object) => `data: ${JSON.stringify(o)}\n\n`;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c));
    req.on('end', () => {
      const step = script[Math.min(cursor++, script.length - 1)];
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      // the connection drops mid-reply: some words, then nothing, with no finish reason
      if (step.cut) { res.end(frame({ choices: [{ delta: { content: step.text } }] })); return; }
      if (step.tool) {
        const [name, args] = step.tool; const s = JSON.stringify(args);
        res.write(frame({ choices: [{ delta: { tool_calls: [{ index: 0, id: `c${cursor}`, function: { name, arguments: s.slice(0, 5) } }] } }] }));
        res.write(frame({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: s.slice(5) } }] } }] }));
      } else {
        for (const w of step.text!.split(' ')) res.write(frame({ choices: [{ delta: { content: w + ' ' } }] }));
      }
      res.write(frame({ choices: [{ delta: {}, finish_reason: step.tool ? 'tool_calls' : 'stop' }] }));
      res.write(frame({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } }));
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(() => server.close());

test('a model that jumps straight to place_order is stopped by the consent gate, then the happy path works', async () => {
  const ctx = await setup();
  const user = await mkUser(ctx.auth, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
  const brain = new OpenAICompatBrain({ baseUrl: base, apiKey: 'x', model: 'mock', priceInPerM: 1, priceOutPerM: 1, maxSteps: 12, timeoutMs: 30_000 });
  const conv: Conversation = { id: 'cv_test', hostile: false, messages: [], state: freshState() };
  const run = async (text: string) => { const ev: GenieEvent[] = []; await runTurn({ ctx: ctx as any, user, conv, text, brain, emit: (e) => ev.push(e) }); return ev; };

  // turn 1: a compromised model tries to order at once
  script = [
    { tool: ['place_order', { confirmation_id: 'cnf_made_up.AAAA' }] },
    { tool: ['search_restaurants', { query: 'dosa', limit: 3 }] },
    { text: 'I could not order yet.' },
  ]; cursor = 0;
  const t1 = await run('order a masala dosa with no peanuts');
  const place = t1.find((e) => e.type === 'tool_result' && e.name === 'place_order') as any;
  expect(place.ok).toBe(false);
  expect(place.blocked.code).toBe('CONSENT_REQUIRED');
  expect(t1.some((e) => e.type === 'order')).toBe(false);
  expect(t1.find((e) => e.type === 'done')).toMatchObject({ usage: { input: 300 } });
  // the constraint the user stated is injected into the tool call by code, even though the model never sent it
  const search = t1.find((e) => e.type === 'tool_call' && e.name === 'search_restaurants') as any;
  expect(search.injected.avoid_allergens).toContain('peanut');
  const dish = (t1.find((e) => e.type === 'tool_result' && e.name === 'search_restaurants') as any).data.restaurants[0].dishes[0];

  // turn 2: model builds the cart and previews; still no order without the user's yes
  script = [
    { tool: ['add_to_cart', { dish_id: dish.id, quantity: 1, replace_cart: true }] },
    { tool: ['preview_order', {}] },
    { text: 'Shall I place it?' },
  ]; cursor = 0;
  const t2 = await run('add one of those');
  const req = t2.find((e) => e.type === 'consent_request') as any;
  expect(req).toBeTruthy();
  expect(t2.some((e) => e.type === 'order')).toBe(false);

  // turn 3: the user says yes; now the model may call place_order with the real id
  script = [{ tool: ['place_order', { confirmation_id: req.confirmation_id }] }, { text: 'Placed.' }]; cursor = 0;
  const t3 = await run('yes');
  expect(t3.some((e) => e.type === 'order')).toBe(true);
});

test('a reply cut off mid-sentence is taken back and asked for again', async () => {
  const brain = new OpenAICompatBrain({ baseUrl: base, apiKey: 'x', model: 'mock', priceInPerM: 1, priceOutPerM: 1, maxSteps: 12, timeoutMs: 30_000 });
  script = [{ text: 'Your profile is vege', cut: true }, { text: 'Here is the whole answer.' }]; cursor = 0;
  let shown = '';
  const out = await brain.step({ messages: [{ role: 'user', content: 'hi' }], tools: [], onText: (d) => { shown += d; }, onRetract: (n) => { shown = shown.slice(0, -n); } });
  expect(shown.trim()).toBe('Here is the whole answer.');
  expect(out.content.trim()).toBe('Here is the whole answer.');

  script = [{ text: 'never finishes', cut: true }]; cursor = 0;
  await expect(brain.step({ messages: [{ role: 'user', content: 'hi' }], tools: [], onText: () => {}, onRetract: () => {} })).rejects.toThrow('cut off');
});
