import { expect, test, vi } from 'vitest';
import { FallbackBrain } from '../src/genie/fallback.js';
import type { Brain, LlmResult } from '../src/genie/llm.js';

const reply = (content: string): LlmResult => ({ content, toolCalls: [], usage: { input: 0, output: 0 } });
const args = { messages: [], tools: [], onText: () => {} };

test('an exhausted quota hands the rest of the turn to the backup brain', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  let calls = 0;
  const primary: Brain = { name: 'model', step: async () => { calls++; throw new Error('LLM 429: quota'); } };
  const brain = new FallbackBrain(primary, { name: 'rules', step: async () => reply('from backup') });
  expect(await brain.step(args)).toMatchObject({ content: 'from backup', fallback: 'LLM 429: quota' });
  expect((await brain.step(args)).fallback).toBeUndefined(); // announced once
  expect(calls).toBe(1);
});

test('a reply that already started streaming is not replaced', async () => {
  const primary: Brain = { name: 'model', step: async ({ onText }) => { onText('half'); throw new Error('cut off'); } };
  const brain = new FallbackBrain(primary, { name: 'rules', step: async () => reply('other') });
  await expect(brain.step(args)).rejects.toThrow('cut off');
});
