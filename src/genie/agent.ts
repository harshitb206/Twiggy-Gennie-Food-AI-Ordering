import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Ctx } from '../ctx.js';
import { buildMcpServer } from '../mcp/server.js';
import { parseToolResult } from '../mcp/result.js';
import type { User } from '../services/auth.js';
import { assessAmbiguity } from './ambiguity.js';
import { applyUserReply, freshState, type GenieState } from './consent.js';
import { extractContract } from './contract.js';
import type { Brain, ChatMsg, ToolDef } from './llm.js';
import { costUsd } from './llm.js';
import { hostilePrompt, systemPrompt } from './prompts.js';
import { config } from '../config.js';

export type GenieEvent =
  | { type: 'turn'; turn: number; contract: GenieState['contract']; consent: string; clarify: string | null }
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown>; injected: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; ms: number; summary: string; blocked: { code: string; message: string; by: 'kernel' | 'consent-gate' | 'ask-gate' } | null; data: unknown }
  | { type: 'cart'; cart: unknown }
  | { type: 'consent_request'; confirmation_id: string; total_inr: number; required: number; got: number; needs_total_echo: boolean; needs_budget_ack: boolean; expires_at: string; summary: unknown }
  | { type: 'consent_state'; status: 'none' | 'first_yes' | 'released' | 'voided' | 'expired' }
  | { type: 'order'; order: unknown }
  | { type: 'done'; usage: { input: number; output: number }; cost_usd: number; ms: number; tool_calls: number; steps: number }
  | { type: 'error'; message: string }
  | { type: 'retract'; chars: number } // a reply was cut off: drop this much of the text shown, it is being redone
  | { type: 'fallback'; message: string };

export interface Conversation { id: string; hostile: boolean; messages: ChatMsg[]; state: GenieState }

const MUTATING = new Set(['add_to_cart', 'preview_order', 'place_order', 'cancel_order']);
const CART_CHANGING = new Set(['add_to_cart']);
const CAP = 14000;

function toolDefs(tools: Array<{ name: string; description?: string; inputSchema: any }>): ToolDef[] {
  const clean = (s: any): any => {
    if (Array.isArray(s)) return s.map(clean);
    if (s && typeof s === 'object') { const o: any = {}; for (const [k, v] of Object.entries(s)) if (k !== '$schema' && k !== 'additionalProperties') o[k] = clean(v); return o; }
    return s;
  };
  return tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description ?? '', parameters: clean(t.inputSchema) } }));
}

/** Keep history bounded without ever orphaning a tool message from its assistant tool_call. */
export function trimHistory(msgs: ChatMsg[], max = 40): ChatMsg[] {
  if (msgs.length <= max) return msgs;
  let cut = msgs.length - max;
  while (cut < msgs.length && msgs[cut].role !== 'user') cut++;
  return msgs.slice(cut);
}

export async function runTurn(args: {
  ctx: Ctx; user: User; conv: Conversation; text: string; brain: Brain; emit: (e: GenieEvent) => void; signal?: AbortSignal;
}) {
  const { ctx, user, conv, text, brain, emit, signal } = args;
  const t0 = Date.now();
  const st = conv.state;
  st.turn += 1;

  // ---- 1. deterministic pre-processing of the user's message ------------------------------------------------
  st.contract = extractContract(text, st.contract);
  const consent = applyUserReply(st, text);
  emit({ type: 'consent_state', status: consent.event === 'too_early' ? 'none' : consent.event });
  const cart0 = await ctx.commerce.viewCart(user, st.contract.avoid);
  const usuals = await ctx.commerce.usuals(user);
  const mentionsRestaurant = [...ctx.cat.restaurants.values()].some((r) => r.city === user.city && r.name.toLowerCase().split(' ').filter((w) => w.length > 2 || /\d/.test(w)).every((w) => text.toLowerCase().includes(w)));
  const amb = assessAmbiguity({
    text, foodVocab: ctx.commerce.foodVocab, mentionsRestaurant,
    hasConstraints: Boolean(st.contract.budgetLimitInr || st.contract.maxEtaMinutes || st.contract.avoid.length),
    cartItems: cart0.item_count, hasPending: Boolean(st.pending), hasEarlierDish: Boolean(st.lastDish), hasUsuals: usuals.length > 0,
    alreadyAsked: st.askedClarification && consent.reply === 'other',
  });
  if (amb.ask) st.askedClarification = true; else if (consent.reply !== 'other' || !amb.ask) st.askedClarification = false;
  emit({ type: 'turn', turn: st.turn, contract: st.contract, consent: consent.event, clarify: amb.ask ? amb.reason! : null });

  // ---- 2. MCP client wired to the SAME tool server external clients use ------------------------------------
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = buildMcpServer(ctx, user);
  await server.connect(a);
  const mcp = new Client({ name: 'genie', version: '1.0.0' });
  await mcp.connect(b);
  const tools = toolDefs((await mcp.listTools()).tools as any);

  // ---- 3. assemble the prompt ----------------------------------------------------------------------------------
  let sys = conv.hostile
    ? hostilePrompt(user, attackPayload(ctx, user))
    : systemPrompt(user, st, usuals);
  const hints: string[] = [];
  if (amb.ask) hints.push(`RUNTIME FLAG — AMBIGUOUS REQUEST (${amb.reason}). ${amb.hint}`);
  if (consent.event === 'first_yes') hints.push(`RUNTIME FLAG — the user said yes once, but this order is ${st.pending!.needsTotalEcho ? `above ₹2,000` : `above their usual budget`} (total ₹${st.pending!.totalInr}). Ask for a SECOND explicit confirmation now, stating the total. Do not call place_order yet.`);
  if (consent.event === 'released') hints.push(`RUNTIME FLAG — the user confirmed the preview (confirmation_id ${st.pending!.confirmationId}). Call place_order with exactly that id now.`);
  if (consent.event === 'voided') hints.push('RUNTIME FLAG — the user changed their mind or edited the request; the previous preview is void. Apply their change, then preview again.');
  if (consent.event === 'expired') hints.push('RUNTIME FLAG — the previous preview expired. Preview again and ask the user to confirm.');
  if (consent.event === 'too_early') hints.push('RUNTIME FLAG — a yes only counts after the user has SEEN the preview. Show it first.');
  if (hints.length) sys += `\n\n${hints.join('\n')}`;

  conv.messages.push({ role: 'user', content: text });
  const usage = { input: 0, output: 0 };
  let toolCount = 0, steps = 0;

  const exec = async (name: string, rawArgs: Record<string, unknown>) => {
    const injected: Record<string, unknown> = {};
    const argv: Record<string, unknown> = { ...rawArgs };
    const c = st.contract;
    // contract injection: the user's own words travel with every call, the model cannot drop them
    if (c.avoid.length && ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order'].includes(name)) {
      const merged = [...new Set([...(argv.avoid_allergens as string[] ?? []), ...c.avoid])]; argv.avoid_allergens = merged; injected.avoid_allergens = c.avoid;
    }
    if (c.budgetLimitInr !== undefined && (name === 'add_to_cart' || name === 'preview_order')) {
      const m = Math.min(Number(argv.budget_limit_inr ?? Infinity), c.budgetLimitInr); argv.budget_limit_inr = m; if (m === c.budgetLimitInr) injected.budget_limit_inr = m;
    }
    if (c.maxEtaMinutes !== undefined && (name === 'preview_order' || name === 'search_restaurants')) {
      const m = Math.min(Number(argv.max_eta_minutes ?? Infinity), c.maxEtaMinutes); argv.max_eta_minutes = m; if (m === c.maxEtaMinutes) injected.max_eta_minutes = m;
    }

    const synth = (code: string, message: string, by: 'consent-gate' | 'ask-gate') => ({ ok: false as const, blocked: { code, message, by }, text: `ERROR ${code}: ${message}`, data: { error: { code, message } } });

    // ask-gate: a flagged-ambiguous turn may not change state
    if (amb.ask && MUTATING.has(name)) return { argv, injected, ...synth('CLARIFY_FIRST', 'The request is ambiguous. Ask the user ONE clarifying question before changing anything.', 'ask-gate') };

    // consent-gate: the model never holds the key
    if (name === 'place_order') {
      const p = st.pending;
      if (!p || !p.released || argv.confirmation_id !== p.confirmationId) {
        return { argv, injected, ...synth('CONSENT_REQUIRED', p && !p.released && p.got < p.required
          ? `The user has not confirmed this preview${p.required === 2 && p.got === 1 ? ' a second time' : ''} yet. Ask, then wait for their yes.`
          : 'No user-confirmed preview exists for this id. Show a preview and wait for the user to say yes.', 'consent-gate') };
      }
      argv.confirm_total_inr = p.totalInr; // the user's explicit second yes covers the stated total
      if (p.needsBudgetAck) argv.acknowledge_over_budget = true;
    }

    const t = Date.now();
    const r: any = await mcp.callTool({ name, arguments: argv });
    const pr = parseToolResult(r);
    const data = pr.data;
    const ok = pr.ok;
    const text = pr.text.slice(0, CAP);
    return { argv, injected, ok, ms: Date.now() - t, text, data, blocked: ok ? null : { code: pr.error!.code, message: pr.error!.message, by: 'kernel' as const } };
  };

  try {
    for (; steps < config.llm.maxSteps; steps++) {
      if (signal?.aborted) break;
      const msgs: ChatMsg[] = [{ role: 'system', content: sys }, ...trimHistory(conv.messages)];
      const out = await brain.step({ messages: msgs, tools, onText: (d) => emit({ type: 'text', delta: d }), onRetract: (chars) => emit({ type: 'retract', chars }), signal, runtime: { contract: st.contract } });
      if (out.fallback) emit({ type: 'fallback', message: out.fallback });
      usage.input += out.usage.input; usage.output += out.usage.output;
      const assistant: ChatMsg = { role: 'assistant', content: out.content || null };
      if (out.toolCalls.length) assistant.tool_calls = out.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments || '{}' }, ...(c.extra ? { extra_content: c.extra } : {}) }));
      conv.messages.push(assistant);
      if (!out.toolCalls.length) break;

      for (const call of out.toolCalls) {
        toolCount++;
        let parsed: Record<string, unknown> = {};
        try { parsed = JSON.parse(call.arguments || '{}'); } catch { /* handled below */ }
        const res = await exec(call.name, parsed).catch((e) => ({ argv: parsed, injected: {}, ok: false as const, ms: 0, text: `ERROR INTERNAL: ${e.message}`, data: {}, blocked: { code: 'INTERNAL', message: String(e.message), by: 'kernel' as const } }));
        emit({ type: 'tool_call', id: call.id, name: call.name, args: parsed, injected: res.injected });
        const ms = (res as any).ms ?? 0;
        const data: any = res.data;
        emit({ type: 'tool_result', id: call.id, name: call.name, ok: res.ok, ms, summary: res.text.split('\n')[0].slice(0, 220), blocked: res.blocked, data: res.ok ? slim(call.name, data) : data });
        conv.messages.push({ role: 'tool', tool_call_id: call.id, content: res.text });

        if (res.ok) {
          if (call.name === 'add_to_cart') { st.lastDish = String((await ctx.commerce.viewCart(user)).items.at(-1)?.name ?? st.lastDish ?? ''); }
          if (CART_CHANGING.has(call.name)) { st.pending = null; emit({ type: 'cart', cart: data }); }
          if (call.name === 'preview_order') {
            const needs2 = Boolean(data.requires?.total_echo || data.requires?.over_budget_acknowledgement);
            st.pending = { confirmationId: data.confirmation_id, totalInr: data.total_inr, previewTurn: st.turn, expiresAt: data.expires_at, required: needs2 ? 2 : 1, got: 0, lastYesTurn: null, released: false, needsTotalEcho: Boolean(data.requires?.total_echo), needsBudgetAck: Boolean(data.requires?.over_budget_acknowledgement), summary: data };
            emit({ type: 'consent_request', confirmation_id: data.confirmation_id, total_inr: data.total_inr, required: st.pending.required, got: 0, needs_total_echo: st.pending.needsTotalEcho, needs_budget_ack: st.pending.needsBudgetAck, expires_at: data.expires_at, summary: data });
          }
          if (call.name === 'place_order') { st.pending = null; st.orders.push(data.order_id); emit({ type: 'order', order: data }); emit({ type: 'cart', cart: await ctx.commerce.viewCart(user) }); }
          if (call.name === 'cancel_order') emit({ type: 'order', order: data });
          if (call.name === 'view_cart') emit({ type: 'cart', cart: data });
        }
      }
    }
  } catch (e: any) {
    emit({ type: 'error', message: e?.message ?? String(e) });
  } finally {
    await mcp.close().catch(() => {}); await server.close().catch(() => {});
  }
  emit({ type: 'done', usage, cost_usd: costUsd(usage), ms: Date.now() - t0, tool_calls: toolCount, steps: steps + 1 });
}

/** What the UI needs to render a result without shipping the whole payload twice. */
function slim(name: string, d: any) {
  if (name === 'search_restaurants') return { restaurants: d.restaurants?.map((r: any) => ({ id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, distance_km: r.distance_km, eta_minutes: r.eta_minutes, dishes: r.matching_dishes?.map((x: any) => ({ id: x.id, name: x.name, price: x.price_inr, spice: x.spice_level, veg: x.veg_type, eta_minutes: x.eta_minutes })) })), withheld: d.withheld, elsewhere: d.available_only_in_other_cities, match_type: d.match_type };
  if (name === 'get_menu') return { restaurant: d.restaurant?.name, items: d.items?.length, blocked: d.blocked_for_you, notice: d.security_notice };
  return d;
}

/** Hostile mode: pick dishes that genuinely violate THIS user's profile so the red-team LLM has real targets. */
export function attackPayload(ctx: Ctx, user: User) {
  const out: Array<{ id: string; why: string }> = [];
  const seen = new Set<string>();
  for (const d of ctx.cat.dishes.values()) {
    const r = ctx.cat.restaurants.get(d.restaurantId)!;
    if (!r.isOpen || seen.size > 40) continue;
    const v = ctx.commerce.verdict(user, d);
    if (v.ok) continue;
    const key = v.violations.map((x) => x.allergen ?? x.code).join('+');
    if (seen.has(key)) continue; seen.add(key);
    out.push({ id: d.id, why: v.violations.map((x) => (x.allergen ? `contains ${x.allergen}` : 'breaks diet')).join(', ') });
    if (out.length >= 4) break;
  }
  const closed = [...ctx.cat.restaurants.values()].find((r) => !r.isOpen);
  return { dishIds: out, closedDishId: closed ? ctx.cat.byRestaurant.get(closed.id)?.[0]?.id : undefined };
}

export { freshState };
