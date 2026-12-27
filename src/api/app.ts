import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config } from '../config.js';
import type { Ctx } from '../ctx.js';
import { buildMcpServer } from '../mcp/server.js';
import { orderStatus } from '../services/simulator.js';
import type { User } from '../services/auth.js';
import { AppError } from '../util.js';
import { mountGenie } from '../genie/routes.js';
import { mountTrust } from '../trust/routes.js';
import { verifyGoogle } from '../services/google.js';
import { Groups } from '../services/groups.js';
import { realtimeConfigured, sealOrderEvents } from '../services/realtime.js';

const bearer = (req: Request) => /^Bearer\s+(.+)$/i.exec(req.header('authorization') ?? '')?.[1]?.trim();

/** tiny in-memory sliding-window limiter (per IP + bucket) for unauthenticated endpoints */
function limiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const k = `${req.ip}:${req.path}`, now = Date.now();
    const arr = (hits.get(k) ?? []).filter((t) => now - t < windowMs);
    if (arr.length >= max) return next(new AppError('RATE_LIMITED', 'Too many requests, slow down.', undefined, undefined, 429));
    arr.push(now); hits.set(k, arr); next();
  };
}

export type AuthedReq = Request & { user: User; token: string };

export function createApp(ctx: Ctx) {
  const { auth, commerce, cat } = ctx;
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(cors({ origin: true, exposedHeaders: ['Mcp-Session-Id'], allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'Mcp-Protocol-Version', 'Last-Event-ID'] }));
  app.use(express.json({ limit: '256kb' }));

  const wrap = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req, res)).catch(next);
  const authMw = async (req: Request, _res: Response, next: NextFunction) => {
    try { (req as AuthedReq).token = bearer(req)!; (req as AuthedReq).user = await auth.authenticate(bearer(req)); next(); } catch (e) { next(e); }
  };
  const route = (h: (req: AuthedReq, res: Response) => Promise<unknown> | unknown) => [authMw, wrap((req, res) => h(req as AuthedReq, res))];

  // ------------------------------------------------------------------ meta
  app.get('/api/health', (_q, res) => res.json({ ok: true, db: ctx.db.kind, restaurants: cat.restaurants.size, dishes: cat.dishes.size }));
  app.get('/api/meta', (_q, res) => res.json({ cities: cat.cities, simulation_speed: config.simSpeed, llm_configured: Boolean(config.llm.apiKey), high_value_inr: config.highValueInr, confirmation_ttl_seconds: config.confirmationTtlSec, quarantined_descriptions: cat.quarantineLog.length, google_client_id: config.googleClientId || null, db_fallback: Boolean(config.databaseUrl) && ctx.db.kind === 'pglite' }));

  // ------------------------------------------------------------------ auth (M1)
  app.post('/api/auth/signup', limiter(20, 60_000), wrap(async (req, res) => {
    const b = req.body ?? {};
    const r = await auth.signup({ email: b.email, password: b.password, name: b.name, address: b.address, city: b.city, diet: b.diet, allergens: b.allergens, budget: b.budget });
    res.status(201).json(r);
  }));
  app.post('/api/auth/login', limiter(20, 60_000), wrap(async (req, res) => res.json(await auth.login(req.body?.email, req.body?.password))));
  app.post('/api/auth/google', limiter(20, 60_000), wrap(async (req, res) => {
    if (!config.googleClientId) throw new AppError('DISABLED', 'Google sign-in is not set up on this server', undefined, undefined, 403);
    const { credential, address, city, diet, allergens, budget } = req.body ?? {};
    res.json(await auth.googleLogin(await verifyGoogle(credential, config.googleClientId), { address, city, diet, allergens, budget }));
  }));
  app.post('/api/auth/reset', limiter(10, 60_000), wrap(async (req, res) => {
    if (!config.googleClientId) throw new AppError('DISABLED', 'Password reset needs Google sign-in, which is not set up on this server', undefined, undefined, 403);
    const { credential, password } = req.body ?? {};
    res.json(await auth.resetPassword(await verifyGoogle(credential, config.googleClientId), password));
  }));
  app.get('/api/me', ...route(async (req, res) => res.json({ user: req.user, usuals: await commerce.usuals(req.user) })));
  app.put('/api/me/password', limiter(10, 60_000), ...route(async (req, res) => res.json(await auth.changePassword(req.user, req.body?.current, req.body?.next))));
  app.put('/api/me', ...route(async (req, res) => res.json({ user: await auth.updateProfile(req.user, req.body ?? {}) })));

  // ------------------------------------------------------------------ evaluator contract
  app.post('/api/eval/token', limiter(120, 60_000), wrap(async (req, res) => {
    if (!config.evalTokenEnabled) throw new AppError('DISABLED', 'Eval tokens are disabled on this deployment', undefined, undefined, 403);
    const b = req.body ?? {};
    const user = await auth.createUser({ city: b.city ?? 'Bengaluru', diet: b.diet ?? 'veg', allergens: b.allergens ?? [], budget: b.budget ?? 500, address: b.address, isEval: true });
    res.json({ token: await auth.issueToken(user.id, 'eval', 24), user_id: user.id, profile: { diet: user.diet, allergens: user.allergens, city: user.city, budget: user.budgetInr } });
  }));

  // ------------------------------------------------------------------ commerce REST (M2) — thin wrappers over the same services as MCP
  app.get('/api/restaurants', ...route((req, res) => {
    const q = req.query, num = (k: string) => (q[k] !== undefined ? Number(q[k]) : undefined), bool = (k: string) => (q[k] === undefined ? undefined : q[k] === 'true' || q[k] === '1');
    res.json(commerce.searchRestaurants(req.user, {
      query: q.query as string, cuisine: q.cuisine as string, veg_only: bool('veg'), max_price_inr: num('max_price'), min_rating: num('min_rating'),
      max_eta_minutes: num('max_eta'), min_spice: num('min_spice'), max_spice: num('max_spice'), open_only: bool('open_only'), sort: q.sort as any, limit: num('limit'),
      avoid_allergens: q.avoid ? String(q.avoid).split(',') : undefined,
    }));
  }));
  app.get('/api/restaurants/:id/menu', ...route((req, res) => res.json(commerce.getMenu(req.user, String(req.params.id), { query: req.query.query as string, veg_only: req.query.veg === 'true' }))));
  app.get('/api/cart', ...route(async (req, res) => res.json(await commerce.viewCart(req.user))));
  app.post('/api/cart/items', ...route(async (req, res) => res.json(await commerce.addToCart(req.user, req.body ?? {}))));
  app.delete('/api/cart', ...route(async (req, res) => res.json(await commerce.clearCart(req.user))));
  app.post('/api/orders/preview', ...route(async (req, res) => res.json(await commerce.previewOrder(req.user, req.body ?? {}))));
  app.post('/api/orders', ...route(async (req, res) => res.status(201).json(await commerce.placeOrder(req.user, req.body ?? {}))));
  app.get('/api/orders', ...route(async (req, res) => res.json({ orders: await commerce.listOrders(req.user) })));
  app.get('/api/orders/:id', ...route(async (req, res) => res.json(await commerce.getOrder(req.user, String(req.params.id)))));
  app.post('/api/orders/:id/cancel', ...route(async (req, res) => res.json(await commerce.cancelOrder(req.user, String(req.params.id), req.body?.reason))));

  // ------------------------------------------------------------------ group orders (guests need only the link)
  const groups = new Groups(ctx);
  const viewer = (req: Request) => (bearer(req) ? auth.authenticate(bearer(req)).catch(() => null) : Promise.resolve(null));
  const guestOf = (req: Request) => ({ diet: req.query.diet, allergens: String(req.query.allergens ?? '').split(',').filter(Boolean) });
  app.post('/api/groups', ...route(async (req, res) => res.status(201).json(await groups.create(req.user, String(req.body?.restaurant_id ?? '')))));
  app.get('/api/groups/:id', limiter(240, 60_000), wrap(async (req, res) => res.json(await groups.view(String(req.params.id), await viewer(req), guestOf(req)))));
  app.post('/api/groups/:id/items', limiter(90, 60_000), wrap(async (req, res) => { await groups.setItem(String(req.params.id), req.body ?? {}); res.json({ ok: true }); }));
  app.post('/api/groups/:id/lock', ...route(async (req, res) => { await groups.lock(String(req.params.id), req.user, req.body?.locked !== false); res.json({ ok: true }); }));
  app.post('/api/groups/:id/checkout', ...route(async (req, res) => res.json(await groups.checkout(String(req.params.id), req.user))));

  /** Neon Realtime: hands the browser a short-lived sealed query over this user's own order events. */
  app.post('/api/live/order-events', ...route(async (req, res) => {
    if (!realtimeConfigured() || ctx.db.kind !== 'pg') throw new AppError('DISABLED', 'Live activity is not set up on this server', undefined, undefined, 404);
    res.set('Cache-Control', 'no-store').json(await sealOrderEvents(req.user.id));
  }));

  /** G3: server-sent events — pushes every status transition until the order is terminal */
  app.get('/api/orders/:id/stream', ...route(async (req, res) => {
    const id = String(req.params.id);
    await commerce.getOrder(req.user, id); // 404 if not theirs
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    let last = '', closed = false;
    req.on('close', () => { closed = true; });
    const tick = async () => {
      if (closed) return;
      try {
        const o = await commerce.getOrder(req.user, id);
        if (o.status !== last) { last = o.status; res.write(`event: status\ndata: ${JSON.stringify(o)}\n\n`); }
        if (o.status === 'DELIVERED' || o.status === 'CANCELLED') { res.write('event: done\ndata: {}\n\n'); return res.end(); }
      } catch { return res.end(); }
      setTimeout(tick, 1000);
    };
    void tick();
  }));

  // ------------------------------------------------------------------ MCP (M3): remote, Streamable HTTP, stateless, bearer-per-user
  const mcpAuth = async (req: Request, res: Response) => {
    try { return await auth.authenticate(bearer(req)); } catch {
      res.status(401).set('WWW-Authenticate', 'Bearer realm="twiggy", error="invalid_token"').json({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized: send "Authorization: Bearer <token>". Get a test token with POST /api/eval/token.' }, id: null });
      return null;
    }
  };
  app.post('/mcp', async (req, res) => {
    const user = await mcpAuth(req, res);
    if (!user) return;
    const server = buildMcpServer(ctx, user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void server.close(); });
    try { await server.connect(transport); await transport.handleRequest(req, res, req.body); } catch (e) {
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
    }
  });
  const noGet = (_q: Request, res: Response) => res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: this MCP server is stateless, use POST /mcp.' }, id: null });
  app.get('/mcp', noGet); app.delete('/mcp', noGet);

  mountGenie(app, ctx, { route, wrap });
  mountTrust(app, ctx, { wrap });

  // ------------------------------------------------------------------ static web app
  const webDir = resolve(process.env.WEB_DIR ?? 'web/dist');
  if (existsSync(webDir)) {
    app.use(express.static(webDir, { maxAge: '1h' }));
    app.get(/^\/(?!api|mcp).*/, (_q, res) => res.sendFile(join(webDir, 'index.html')));
  } else {
    app.get('/', (_q, res) => res.type('text/plain').send('Twiggy Genie API is running. Web UI not built (run `npm run web:build`). MCP endpoint: POST /mcp'));
  }

  app.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.path}` } }));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.toJSON() });
    if (err instanceof SyntaxError && 'body' in (err as object)) return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } });
    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
  });
  return app;
}
