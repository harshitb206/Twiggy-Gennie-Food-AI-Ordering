import type { Express, NextFunction, Request, Response } from 'express';
import type { Ctx } from '../ctx.js';
import { runTrustSuite } from './suite.js';

let running = false;
export function mountTrust(app: Express, ctx: Ctx, { wrap }: { wrap: (fn: (req: Request, res: Response) => unknown) => (req: Request, res: Response, next: NextFunction) => void }) {
  /** Public, unauthenticated, LLM-free: anyone can re-run the attack suite against this deployment and watch each verdict stream in. */
  app.get('/api/trust/run', wrap(async (req, res) => {
    if (running) { res.status(429).json({ error: { code: 'BUSY', message: 'A run is already in progress.' } }); return; }
    running = true;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    try {
      const out = await runTrustSuite(ctx, (c) => res.write(`event: case\ndata: ${JSON.stringify(c)}\n\n`));
      res.write(`event: summary\ndata: ${JSON.stringify({ passed: out.passed, total: out.total, violations_that_got_through: out.violations_that_got_through })}\n\n`);
    } finally { running = false; res.end(); }
  }));
  app.get('/api/trust/quarantine', (_q, res) => res.json({ count: ctx.cat.quarantineLog.length, items: ctx.cat.quarantineLog }));
}
