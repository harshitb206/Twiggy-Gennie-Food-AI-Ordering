import { createRealtimeClient, type SealedLiveQuery } from '@neon/realtime/client';
import { RealtimeProvider, useLiveQuery } from '@neon/realtime-react';
import { useCallback, useEffect, useState } from 'react';
import { api, inr } from './api';

interface OrderEvent { id: string; order_id: string; kind: string; restaurant_name: string; total_inr: string; created_at: Date }
type Sealed = { url: string; query: SealedLiveQuery<OrderEvent> };
type Client = ReturnType<typeof createRealtimeClient>;

const fetchSealed = () => api<Sealed>('/api/live/order-events', { method: 'POST' });

let shared: Client | undefined; // one WebSocket for the whole app

function Feed({ sealed }: { sealed: Sealed['query'] }) {
  const refreshQuery = useCallback(async () => (await fetchSealed()).query, []);
  const { data, status } = useLiveQuery(sealed, { refreshQuery });
  if (status === 'error') return <div className="activity"><h4>Activity</h4><p>Live updates stopped. Reload to reconnect.</p></div>;
  return (
    <div className="activity">
      <h4>Activity <span className={status === 'live' ? 'dot on' : 'dot'} title={status} /></h4>
      {data?.length === 0 && <p>Orders you place or cancel appear here as they happen.</p>}
      <ul>
        {data?.map((e) => (
          <li key={e.id}>
            <span>{e.kind === 'placed' ? 'Ordered' : 'Cancelled'} · {e.restaurant_name}</span>
            <span className="mono">{inr(Number(e.total_inr))}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Live order activity through Neon Realtime. Renders nothing when the server has it turned off. */
export function Activity() {
  const [live, setLive] = useState<{ client: Client; sealed: Sealed['query'] } | null>(null);
  useEffect(() => {
    let gone = false;
    fetchSealed().then(({ url, query }) => {
      if (!gone) setLive({ client: (shared ??= createRealtimeClient({ url })), sealed: query });
    }).catch(() => {});
    return () => { gone = true; };
  }, []);
  return live ? <RealtimeProvider client={live.client}><Feed sealed={live.sealed} /></RealtimeProvider> : null;
}
