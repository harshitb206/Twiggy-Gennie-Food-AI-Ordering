import { catalog } from './catalog/load.js';
import { config } from './config.js';
import { openDb } from './db.js';
import { createApp } from './api/app.js';
import { AuthService } from './services/auth.js';
import { Commerce } from './services/commerce.js';

if (process.env.NODE_ENV === 'production' && config.confirmationSecret.startsWith('dev-only')) {
  console.error('Refusing to start: set CONFIRMATION_SECRET in production (it signs confirmation ids).');
  process.exit(1);
}
const db = await openDb();
const cat = catalog();
const ctx = { db, cat, auth: new AuthService(db, cat), commerce: new Commerce(db, cat) };
createApp(ctx).listen(config.port, () => {
  console.log(`Twiggy Genie on :${config.port}  db=${db.kind}  catalogue=${cat.restaurants.size}r/${cat.dishes.size}d  quarantined=${cat.quarantineLog.length}  llm=${config.llm.apiKey ? config.llm.model : 'not configured'}`);
});
