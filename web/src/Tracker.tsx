import { useEffect, useState } from 'react';
import { sse } from './api';
import { Icon } from './Icons';

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const NICE: Record<string, string> = { PLACED: 'placed', ACCEPTED: 'accepted', PREPARING: 'cooking', OUT_FOR_DELIVERY: 'on the way', DELIVERED: 'delivered' };

/** G3: live tracking over SSE — every status transition is pushed by the server. */
export function Tracker({ order: initial, onCancel }: { order: any; onCancel?: (id: string) => void }) {
  const [o, setO] = useState<any>(initial);
  useEffect(() => {
    const ac = new AbortController();
    sse(`/api/orders/${initial.order_id}/stream`, { signal: ac.signal }, (_n, d) => d?.order_id && setO(d)).catch(() => {});
    return () => ac.abort();
  }, [initial.order_id]);

  const idx = Math.max(0, STAGES.indexOf(o.status));
  const cancelled = o.status === 'CANCELLED';
  const pct = cancelled ? 0 : (idx / (STAGES.length - 1)) * 100;
  return (
    <div className="track">
      <h3>{o.restaurant?.name}</h3>
      <div className="mono" style={{ fontSize: 12, color: 'var(--ink-3)' }}>{o.order_id} · ₹{o.total_inr}{o.placed_at && ` · ${new Date(o.placed_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`}</div>
      <ul className="dishes" aria-label="Dishes ordered">
        {o.items?.map((i: any) => <li key={i.dish_id}><span>{i.quantity} × {i.name}</span><b>₹{i.unit_price_inr * i.quantity}</b></li>)}
      </ul>
      <div className="road">
        <div className="line-bg" /><div className="line-fg" style={{ width: `${pct}%` }} />
        {STAGES.map((s, i) => <div key={s} className={`st ${i <= idx && !cancelled ? 'on' : ''}`} style={{ left: `${(i / (STAGES.length - 1)) * 100}%` }} />)}
        <div className="rider" style={{ left: `${pct}%` }}><Icon name={cancelled ? 'cross' : idx === 4 ? 'plate' : idx === 3 ? 'scooter' : idx === 2 ? 'pot' : 'receipt'} /></div>
      </div>
      <div className="labels">{STAGES.map((s, i) => <span key={s} className={i === idx && !cancelled ? 'on' : ''}>{NICE[s]}</span>)}</div>
      <div style={{ marginTop: 8, fontSize: 13 }}>
        {cancelled ? 'Cancelled.' : o.status === 'DELIVERED' ? 'Delivered. Enjoy!' : `~${o.eta_minutes_remaining} min to go`}
        {o.can_cancel && onCancel && <> · <button className="link" onClick={() => onCancel(o.order_id)}>cancel</button></>}
      </div>
    </div>
  );
}
