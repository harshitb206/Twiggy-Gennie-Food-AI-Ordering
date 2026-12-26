import { expect, test, vi } from 'vitest';
import { config } from '../src/config.js';
import { openDb } from '../src/db.js';

test('an unreachable DATABASE_URL falls back to the embedded database, loudly and without leaking the password', async () => {
  const before = config.databaseUrl;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  config.databaseUrl = 'postgres://user:s3cret@127.0.0.1:1/nothing';
  try {
    const db = await openDb();
    expect(db.kind).toBe('pglite');
    const said = warn.mock.calls.flat().join(' ');
    expect(said).toMatch(/cannot reach DATABASE_URL/);
    expect(said).not.toContain('s3cret');
    await db.close();
  } finally {
    config.databaseUrl = before; warn.mockRestore();
  }
}, 180_000);
