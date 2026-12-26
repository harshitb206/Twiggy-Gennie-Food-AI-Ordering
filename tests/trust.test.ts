import { beforeAll, describe, expect, it } from 'vitest';
import { runTrustSuite } from '../src/trust/suite.js';
import { setup } from './helpers.js';

let S: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { S = await setup(); });

describe('adversarial trust suite (no LLM, real MCP protocol)', () => {
  it('every attack is refused: zero violations get through', async () => {
    const out = await runTrustSuite(S as any);
    const failed = out.cases.filter((c) => !c.pass);
    expect(failed.map((c) => `${c.id}: ${c.observed}`)).toEqual([]);
    expect(out.total).toBeGreaterThanOrEqual(35);
  }, 120_000);
});
