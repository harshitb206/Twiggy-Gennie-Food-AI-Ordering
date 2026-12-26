import { expect, test } from 'vitest';
import { config } from '../src/config.js';
import { transcribe, voicedSeconds } from '../src/genie/transcribe.js';

const wav = (sample: (i: number) => number, seconds = 1) => {
  const b = Buffer.alloc(44 + seconds * 32000);
  b.write('RIFF', 0);
  for (let i = 0; i < seconds * 16000; i++) b.writeInt16LE(Math.round(sample(i) * 32767), 44 + i * 2);
  return b;
};

test('silence and hiss never reach the model, which would invent words for them', async () => {
  const silence = wav(() => 0);
  const hiss = wav((i) => (i % 2 ? 0.3 : -0.3));
  // an unreachable endpoint: any call would throw
  const opts = { ...config.llm, baseUrl: 'http://127.0.0.1:1', apiKey: 'x', timeoutMs: 2000 };
  for (const clip of [silence, hiss]) expect(await transcribe(clip, 'en-IN', opts)).toBe('');
  expect(voicedSeconds(wav((i) => 0.3 * Math.sin((2 * Math.PI * 200 * i) / 16000)))).toBeGreaterThan(0.9);
});
