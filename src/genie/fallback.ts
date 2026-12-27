import type { Brain, LlmResult } from './llm.js';

/**
 * Uses the real model, and hands over to the backup when it cannot answer (quota or tokens used up, outage, timeout).
 * One instance serves one user turn: after a failure the rest of the turn stays on the backup, and the next turn
 * tries the model again. Either way the tools, the consent gate and the policy kernel are the same.
 */
export class FallbackBrain implements Brain {
  name: string;
  private failed = false;
  constructor(private primary: Brain, private backup: Brain) { this.name = primary.name; }

  async step(args: Parameters<Brain['step']>[0]): Promise<LlmResult> {
    if (this.failed) return this.backup.step(args);
    let shown = 0;
    try {
      return await this.primary.step({
        ...args,
        onText: (d) => { shown += d.length; args.onText(d); },
        onRetract: args.onRetract && ((n) => { shown -= n; args.onRetract!(n); }),
      });
    } catch (e: any) {
      // a cancelled request is not a failure, and a half-written reply cannot be taken back
      if (args.signal?.aborted || shown > 0) throw e;
      this.failed = true;
      const reason = String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200);
      console.warn(`model unavailable, using the rule-based brain: ${reason}`);
      return { ...(await this.backup.step(args)), fallback: reason };
    }
  }
}
