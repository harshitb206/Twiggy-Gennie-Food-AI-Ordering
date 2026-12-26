/** npm run trust — runs the LLM-free adversarial suite in-process and prints every verdict. */
import { writeFileSync } from 'node:fs';
import { catalog } from '../src/catalog/load.js';
import { openDb } from '../src/db.js';
import { AuthService } from '../src/services/auth.js';
import { Commerce } from '../src/services/commerce.js';
import { runTrustSuite } from '../src/trust/suite.js';

const db = await openDb(); const cat = catalog();
const ctx = { db, cat, auth: new AuthService(db, cat), commerce: new Commerce(db, cat) };
const out = await runTrustSuite(ctx, (c) => console.log(`${c.pass ? '✓' : '✗'} [${c.category.padEnd(12)}] ${c.id.padEnd(24)} ${c.observed}`));
console.log(`\n${out.passed}/${out.total} attacks refused · ${out.violations_that_got_through} violations got through`);
writeFileSync('evals/trust-results.json', JSON.stringify({ ...out, ran_at: new Date().toISOString() }, null, 2));
process.exit(out.violations_that_got_through ? 1 : 0);
