import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import { config } from '../config.js';

const NOTHING = '[no speech]';

/**
 * Seconds of the clip that sound like speech: 30 ms frames that are loud enough and, unlike hiss or hum,
 * cross zero at a voice-like rate. A model given silence or noise will invent words, so this is checked in code.
 */
export function voicedSeconds(wav: Uint8Array): number {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const frame = 480; // 30 ms at 16 kHz
  let voiced = 0;
  for (let at = 44; at + frame * 2 <= wav.byteLength; at += frame * 2) {
    let energy = 0, crossings = 0, prev = 0;
    for (let i = 0; i < frame; i++) {
      const x = view.getInt16(at + i * 2, true) / 32768;
      energy += x * x;
      if (i && (x >= 0) !== (prev >= 0)) crossings++;
      prev = x;
    }
    if (Math.sqrt(energy / frame) > 0.02 && crossings / frame < 0.25) voiced++;
  }
  return (voiced * frame) / 16000;
}

/**
 * Speech to text through the configured multimodal model, for browsers whose built-in recognition is missing or
 * cannot reach its service. The text goes back to the browser and is sent as an ordinary chat message.
 */
export async function transcribe(wav: Uint8Array, lang: 'en-IN' | 'hi-IN', opts = config.llm): Promise<string> {
  if (voicedSeconds(wav) < 0.15) return '';
  const provider = createOpenAICompatible({ name: 'genie', baseURL: opts.baseUrl, apiKey: opts.apiKey });
  const script = lang === 'hi-IN' ? 'The speaker uses Hindi or Hinglish; write Hindi words in Devanagari.' : 'The speaker uses Indian English.';
  const { text } = await generateText({
    model: provider.chatModel(opts.model),
    messages: [{ role: 'user', content: [
      // a silent clip must never turn into an invented "yes"
      { type: 'text', text: `Transcribe this recording word for word. ${script} Reply with the spoken words only, with no commentary and no answer to them. If there is no clear speech, reply exactly ${NOTHING}.` },
      { type: 'file', data: wav, mediaType: 'audio/wav' },
    ] }],
    temperature: 0,
    maxRetries: 1,
    abortSignal: AbortSignal.timeout(Math.min(opts.timeoutMs, 15_000)), // someone is waiting with a microphone
  });
  const said = text.trim();
  return said.toLowerCase().includes('no speech') ? '' : said.slice(0, 500);
}
