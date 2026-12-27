// Set a new password for one account. Run it yourself:  node --env-file=.env scripts/reset-password.mjs you@example.com
import { randomBytes, scryptSync } from 'node:crypto';
import { createInterface } from 'node:readline';
import pg from 'pg';

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !process.env.DATABASE_URL) {
  console.error('Usage: node --env-file=.env scripts/reset-password.mjs you@example.com   (needs DATABASE_URL)');
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
const password = await new Promise((resolve) => {
  rl.question('New password (8+ characters, hidden): ', (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  rl._writeToOutput = () => {}; // do not echo what is typed
});
if (password.length < 8) { console.error('Too short. Nothing changed.'); process.exit(1); }

const salt = randomBytes(16);
const hash = `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`; // same format as src/services/auth.ts
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { rowCount } = await db.query('UPDATE users SET password_hash = $2 WHERE email = $1', [email, hash]);
await db.end();
console.log(rowCount ? `Password updated for ${email}.` : `No account with the email ${email}. Nothing changed.`);
