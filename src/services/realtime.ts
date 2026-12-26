import { createRealtime, rawSql } from '@neon/realtime/server';
import { config } from '../config.js';

export interface OrderEvent { id: string; order_id: string; kind: 'placed' | 'cancelled'; restaurant_name: string; total_inr: string; created_at: Date }

/** Live queries need Neon Realtime to be configured; without it the rest of the app is unaffected. */
export const realtimeConfigured = () => Boolean(config.realtime.url && config.realtime.secret && config.databaseUrl);

/**
 * The signed-in user's latest order events. The user id is bound on the server and sealed, so the
 * browser can subscribe to this result but cannot change whose rows it returns.
 */
export const orderEventsQuery = (userId: string) =>
  rawSql<OrderEvent>(
    'SELECT id, order_id, kind, restaurant_name, total_inr, created_at FROM order_events WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 8',
    [userId],
  );

export async function sealOrderEvents(userId: string) {
  const db = decodeURIComponent(new URL(config.databaseUrl!).pathname.slice(1));
  const realtime = createRealtime({ secret: config.realtime.secret, db });
  return { url: config.realtime.url, query: await realtime.seal({ query: orderEventsQuery(userId) }) };
}
