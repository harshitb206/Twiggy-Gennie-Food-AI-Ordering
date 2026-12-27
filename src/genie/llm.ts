import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { jsonSchema, streamText, tool, type ModelMessage } from 'ai';
import { config } from '../config.js';

export interface ChatMsg {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string }; extra_content?: unknown }>;
  tool_call_id?: string;
}
export interface ToolDef { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }
export interface LlmResult { content: string; toolCalls: Array<{ id: string; name: string; arguments: string; extra?: unknown }>; usage: { input: number; output: number }; fallback?: string }

/** Anything that can produce the next assistant step. The real one streams an OpenAI-compatible endpoint. */
export interface Brain {
  name: string;
  step(args: { messages: ChatMsg[]; tools: ToolDef[]; onText: (delta: string) => void; onRetract?: (chars: number) => void; signal?: AbortSignal; runtime?: { contract: { budgetLimitInr?: number; maxEtaMinutes?: number; avoid: string[] } } }): Promise<LlmResult>;
}

/**
 * The model behind the agent, through the Vercel AI SDK and its OpenAI-compatible provider (Gemini, Groq,
 * OpenRouter, vLLM…). The SDK is given tool schemas only, never `execute` functions: it proposes tool calls and
 * agent.ts runs them, so every call passes the consent and policy gates first.
 */
export class OpenAICompatBrain implements Brain {
  name: string;
  constructor(private opts = config.llm) { this.name = opts.model; }

  async step({ messages, tools, onText, onRetract, signal }: Parameters<Brain['step']>[0]): Promise<LlmResult> {
    let attempt = 0;
    for (;;) {
      let shown = 0;
      try { return await this.once(messages, tools, (d) => { shown += d.length; onText(d); }, signal); }
      catch (e: any) {
        // The connection can drop mid-reply. No tool has run yet (agent.ts runs them after step returns),
        // so take back the half sentence and ask again.
        const cut = !signal?.aborted && /without a finish reason|terminated|other side closed|ECONNRESET/i.test(String(e?.message));
        const canRetry = attempt < 2 && (cut ? shown === 0 || Boolean(onRetract) : e?.retryable);
        if (!canRetry) {
          if (cut) throw new Error('The reply was cut off before it finished. Please ask again.');
          throw e;
        }
        if (shown) onRetract?.(shown);
        await new Promise((r) => setTimeout(r, 600 * 2 ** attempt)); attempt++;
      }
    }
  }

  /** One request under an idle timeout: the clock restarts on every chunk, so long replies are fine but a hung model is not. */
  private async once(messages: ChatMsg[], tools: ToolDef[], onText: (d: string) => void, signal?: AbortSignal): Promise<LlmResult> {
    const idle = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), this.opts.timeoutMs); };
    alive();
    try {
      return await this.request(messages, tools, onText, alive, signal ? AbortSignal.any([signal, idle.signal]) : idle.signal);
    } catch (e: any) {
      if (idle.signal.aborted) {
        const err: any = new Error(`The model did not respond for ${Math.round(this.opts.timeoutMs / 1000)}s. Please try again.`);
        err.retryable = false; // another 30s wait is worse than handing over to the backup brain
        throw err;
      }
      if (e?.statusCode === undefined) throw e;
      const err: any = new Error(`LLM ${e.statusCode}: ${String(e.responseBody ?? e.message).slice(0, 300)}`);
      err.retryable = e.statusCode === 429 || e.statusCode >= 500;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private async request(messages: ChatMsg[], tools: ToolDef[], onText: (d: string) => void, alive: () => void, signal: AbortSignal): Promise<LlmResult> {
    const provider = createOpenAICompatible({ name: PROVIDER, baseURL: this.opts.baseUrl, apiKey: this.opts.apiKey, includeUsage: true });
    const result = streamText({
      model: provider.chatModel(this.opts.model),
      ...toModelMessages(messages),
      tools: Object.fromEntries(tools.map((t) => [t.function.name, tool({ description: t.function.description, inputSchema: jsonSchema(t.function.parameters) })])),
      toolChoice: tools.length ? 'auto' : undefined,
      temperature: 0.2,
      maxRetries: 0, // retries are decided in step()
      abortSignal: signal,
      onError: () => {}, // the error arrives on the stream below
    });

    let content = '';
    const toolCalls: LlmResult['toolCalls'] = [];
    const usage = { input: 0, output: 0 };
    for await (const part of result.fullStream) {
      alive();
      if (part.type === 'text-delta') { content += part.text; onText(part.text); }
      else if (part.type === 'tool-call') {
        // provider state (Gemini's thought_signature) that must be echoed back with the call on the next step
        const sig = part.providerMetadata?.[PROVIDER]?.thoughtSignature;
        toolCalls.push({
          id: part.toolCallId || `call_${Date.now().toString(36)}_${toolCalls.length}`,
          name: part.toolName,
          arguments: typeof part.input === 'string' ? part.input : JSON.stringify(part.input ?? {}),
          ...(sig ? { extra: { google: { thought_signature: sig } } } : {}),
        });
      } else if (part.type === 'finish') {
        usage.input = part.totalUsage.inputTokens ?? 0;
        usage.output = part.totalUsage.outputTokens ?? 0;
      } else if (part.type === 'error') throw part.error;
      else if (part.type === 'abort') throw new Error('The request was aborted.');
    }
    return { content, toolCalls, usage };
  }
}

const PROVIDER = 'genie';

/** The stored conversation format (OpenAI-shaped) as AI SDK messages. */
function toModelMessages(messages: ChatMsg[]): { instructions?: string; messages: ModelMessage[] } {
  const system: string[] = [];
  const out: ModelMessage[] = [];
  const toolNames = new Map<string, string>();
  for (const m of messages) {
    if (m.role === 'system') system.push(m.content ?? '');
    else if (m.role === 'user') out.push({ role: 'user', content: m.content ?? '' });
    else if (m.role === 'tool') {
      const id = m.tool_call_id ?? '';
      out.push({ role: 'tool', content: [{ type: 'tool-result', toolCallId: id, toolName: toolNames.get(id) ?? 'unknown', output: { type: 'text', value: m.content ?? '' } }] });
    } else if (!m.tool_calls?.length) out.push({ role: 'assistant', content: m.content ?? '' });
    else {
      out.push({
        role: 'assistant',
        content: [
          ...(m.content ? [{ type: 'text' as const, text: m.content }] : []),
          ...m.tool_calls.map((c) => {
            toolNames.set(c.id, c.function.name);
            const sig = (c.extra_content as { google?: { thought_signature?: string } } | undefined)?.google?.thought_signature;
            return {
              type: 'tool-call' as const, toolCallId: c.id, toolName: c.function.name, input: parseArgs(c.function.arguments),
              ...(sig ? { providerOptions: { google: { thoughtSignature: sig } } } : {}),
            };
          }),
        ],
      });
    }
  }
  return { instructions: system.join('\n\n') || undefined, messages: out };
}

function parseArgs(s: string): unknown {
  try { return JSON.parse(s); } catch { return {}; }
}

export const costUsd = (u: { input: number; output: number }) => (u.input * config.llm.priceInPerM + u.output * config.llm.priceOutPerM) / 1e6;
