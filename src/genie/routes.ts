import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { config } from '../config.js';
import type { Ctx } from '../ctx.js';
import type { AuthedReq } from '../api/app.js';
import { AppError, rid } from '../util.js';
import { runTurn, type Conversation, type GenieEvent } from './agent.js';
import { freshState } from './consent.js';
import { FallbackBrain } from './fallback.js';
import { OpenAICompatBrain, type Brain } from './llm.js';
import { RuleBrain } from './rule-brain.js';
import { transcribe } from './transcribe.js';

const busy = new Set<string>();
const transcribing = new Map<string, number[]>(); // user id -> recent clip times

export function pickBrain(ctx: Ctx, forced?: string): Brain {
  if (forced === 'rules' || !config.llm.apiKey) return new RuleBrain(ctx);
  return new FallbackBrain(new OpenAICompatBrain(), new RuleBrain(ctx));
}

export async function loadConversation(ctx: Ctx, userId: string, id: string | undefined, hostile: boolean): Promise<Conversation> {
  if (id) {
    const [r] = await ctx.db.query('SELECT * FROM conversations WHERE id=$1 AND user_id=$2', [id, userId]);
    if (!r) throw new AppError('CONVERSATION_NOT_FOUND', 'No such conversation', undefined, undefined, 404);
    return { id: r.id, hostile: r.hostile, messages: r.messages, state: { ...freshState(), ...r.state } };
  }
  const conv: Conversation = { id: rid('cv', 8), hostile, messages: [], state: freshState() };
  await ctx.db.query('INSERT INTO conversations (id,user_id,hostile) VALUES ($1,$2,$3)', [conv.id, userId, hostile]);
  return conv;
}
export const saveConversation = (ctx: Ctx, c: Conversation) =>
  ctx.db.query('UPDATE conversations SET messages=$2::jsonb, state=$3::jsonb, updated_at=now() WHERE id=$1', [c.id, JSON.stringify(c.messages.slice(-80)), JSON.stringify(c.state)]);

type Route = (h: (req: AuthedReq, res: Response) => unknown) => Array<(req: Request, res: Response, next: NextFunction) => void>;

export function mountGenie(app: Express, ctx: Ctx, { route }: { route: Route; wrap: unknown }) {
  app.get('/api/genie/brain', ...route((_req, res) => res.json({ brain: config.llm.apiKey ? config.llm.model : 'rule-based baseline (no LLM_API_KEY set)', llm: Boolean(config.llm.apiKey) })));

  /** Voice fallback: one short WAV clip in, its words out. Rate limited because each clip is a model call. */
  app.post('/api/genie/transcribe', express.raw({ type: 'audio/wav', limit: '1mb' }), ...route(async (req, res) => {
    if (!config.llm.apiKey) throw new AppError('DISABLED', 'Voice needs the AI model, which is not set up here. Please type your order.', undefined, undefined, 404);
    const wav = req.body;
    if (!Buffer.isBuffer(wav) || wav.length < 1000 || wav.subarray(0, 4).toString() !== 'RIFF') throw new AppError('BAD_AUDIO', 'Send a WAV recording.');
    const now = Date.now();
    const recent = (transcribing.get(req.user.id) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= 15) throw new AppError('RATE_LIMITED', 'Too many recordings. Wait a minute or type instead.', undefined, undefined, 429);
    transcribing.set(req.user.id, [...recent, now]);
    try {
      res.json({ text: await transcribe(wav, req.query.lang === 'hi-IN' ? 'hi-IN' : 'en-IN') });
    } catch (e: any) {
      console.warn('transcription failed:', e?.statusCode ?? e?.name);
      throw new AppError('TRANSCRIBE_FAILED', 'I could not transcribe that just now. Please try again or type it.', undefined, undefined, 502);
    }
  }));

  app.post('/api/genie/chat', ...route(async (req, res) => {
    const message = String(req.body?.message ?? '').trim().slice(0, 1000);
    if (!message) throw new AppError('EMPTY_MESSAGE', 'message is required');
    const conv = await loadConversation(ctx, req.user.id, req.body?.conversation_id, Boolean(req.body?.hostile));
    if (busy.has(conv.id)) throw new AppError('BUSY', 'Genie is still answering the previous message.', undefined, undefined, 409);
    busy.add(conv.id);

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const send = (e: GenieEvent | { type: 'conversation'; id: string; hostile: boolean; brain: string }) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    const brain = pickBrain(ctx, req.body?.brain);
    try {
      send({ type: 'conversation', id: conv.id, hostile: conv.hostile, brain: brain.name });
      await runTurn({ ctx, user: req.user, conv, text: message, brain, emit: send, signal: ac.signal });
    } finally {
      await saveConversation(ctx, conv).catch((e) => console.error('save conversation', e));
      busy.delete(conv.id);
      res.end();
    }
  }));

  app.get('/api/genie/conversations/:id', ...route(async (req, res) => {
    const c = await loadConversation(ctx, req.user.id, String(req.params.id), false);
    res.json({
      id: c.id, hostile: c.hostile, state: { pending: c.state.pending && { confirmation_id: c.state.pending.confirmationId, total_inr: c.state.pending.totalInr, required: c.state.pending.required, got: c.state.pending.got, expires_at: c.state.pending.expiresAt, summary: c.state.pending.summary }, contract: c.state.contract },
      messages: c.messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content).map((m) => ({ role: m.role, content: m.content })),
    });
  }));
}
