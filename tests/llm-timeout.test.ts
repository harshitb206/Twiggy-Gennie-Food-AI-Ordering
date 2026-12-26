import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { config } from '../src/config.js';
import { OpenAICompatBrain } from '../src/genie/llm.js';

test('a model that never answers times out instead of hanging the chat', async () => {
  let hits = 0;
  const server = createServer(() => { hits++; }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const brain = new OpenAICompatBrain({ ...config.llm, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, apiKey: 'test', timeoutMs: 3000 });
  try {
    await expect(brain.step({ messages: [{ role: 'user', content: 'hi' }], tools: [], onText: () => {} })).rejects.toThrow(/did not respond/);
    expect(hits).toBe(1); // no retry: a second long wait helps nobody
  } finally {
    server.closeAllConnections(); server.close();
  }
}, 20_000);
