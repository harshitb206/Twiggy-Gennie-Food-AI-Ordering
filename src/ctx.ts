import type { Catalog } from './catalog/load.js';
import type { Db } from './db.js';
import type { AuthService } from './services/auth.js';
import type { Commerce } from './services/commerce.js';

export interface Ctx { db: Db; cat: Catalog; auth: AuthService; commerce: Commerce }
