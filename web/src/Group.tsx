import { useCallback, useEffect, useState } from 'react';
import { api, inr } from './api';
import { Tracker } from './Tracker';

const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];

/** Starts a group order for a restaurant and opens its page. */
export async function startGroup(restaurantId: string) {
  try {
    const { id } = await api<{ id: string }>('/api/groups', { body: { restaurant_id: restaurantId } });
    location.hash = `group/${id}`;
  } catch (e: any) { alert(e.message); }
}

/** The shared page. Guests add dishes without an account; the host sees the same page plus the order controls. */
export function Group({ id }: { id: string }) {
  const [g, setG] = useState<any>(null);
  const [err, setErr] = useState('');
  const [name, setName] = useState(() => localStorage.getItem('twiggy.guest') ?? '');
  const [diet, setDiet] = useState('nonveg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [asked, setAsked] = useState(0);
  const [order, setOrder] = useState<any>(null);

  const query = `diet=${diet}&allergens=${allergens.join(',')}`;
  const load = useCallback(() => api(`/api/groups/${id}?${query}`).then(setG).catch((e) => setErr(e.message)), [id, query]);
  useEffect(() => { void load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);

  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); await load(); } catch (e: any) { setErr(e.message); } };
  const who = name.trim();
  const mine = (dishId: string) => g.items.find((i: any) => i.who === who && i.dish_id === dishId)?.quantity ?? 0;
  const set = (dishId: string, quantity: number) => act(async () => {
    if (!who) throw new Error('Enter your name first.');
    localStorage.setItem('twiggy.guest', who);
    await api(`/api/groups/${id}/items`, { body: { who, dish_id: dishId, quantity, diet, allergens } });
  });

  const review = () => act(async () => {
    setAsked(0);
    const r = await api(`/api/groups/${id}/checkout`, { method: 'POST' });
    setSkipped(r.skipped);
    setPreview(await api('/api/orders/preview', { method: 'POST' }));
  });
  const reopen = () => act(async () => { await api(`/api/groups/${id}/lock`, { body: { locked: false } }); setPreview(null); });
  const twice = Boolean(preview && (preview.requires.total_echo || preview.requires.over_budget_acknowledgement));
  const confirm = () => act(async () => {
    if (twice && asked === 0) { setAsked(1); return; } // a large or over-budget order takes a second, separate yes
    setOrder(await api('/api/orders', { body: {
      confirmation_id: preview.confirmation_id,
      confirm_total_inr: preview.requires.total_echo ? preview.total_inr : undefined,
      acknowledge_over_budget: preview.requires.over_budget_acknowledgement ? true : undefined,
    } }));
    setPreview(null);
  });

  if (!g) return <div className="page"><h1>Group order</h1><p className="lede">{err || 'Opening…'}</p><a href="#">Go to Twiggy Genie</a></div>;
  const people = [...new Set<string>(g.items.map((i: any) => i.who))];

  return (
    <div className="page group">
      <p><a href="#">Back to Genie</a></p>
      <h1>{g.restaurant.name}</h1>
      <p className="lede">{g.is_host ? 'Share the link. Friends add their dishes, then you place one order.' : `${g.host} is ordering for the group. Add what you'd like.`}</p>
      {g.is_host && (
        <div className="share">
          <input readOnly aria-label="Link to share" value={location.href} onFocus={(e) => e.target.select()} />
          <button className="btn" onClick={() => navigator.clipboard?.writeText(location.href).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>
      )}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="group-cols">
        <section>
          <div className="f">
            <div className="two">
              <label>Your name<input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder="So the host knows" /></label>
              <label>Your diet
                <select value={diet} onChange={(e) => setDiet(e.target.value)}><option value="nonveg">Anything</option><option value="eggetarian">Eggetarian</option><option value="veg">Vegetarian</option><option value="jain">Jain</option></select>
              </label>
            </div>
            <div className="chips" role="group" aria-label="Your allergies">
              {ALLERGENS.map((a) => <button key={a} type="button" className={`chip ${allergens.includes(a) ? 'picked' : ''}`} aria-pressed={allergens.includes(a)} onClick={() => setAllergens(allergens.includes(a) ? allergens.filter((x) => x !== a) : [...allergens, a])}>No {a.replace('_', ' ')}</button>)}
            </div>
          </div>
          {!g.restaurant.open && <p className="err">This restaurant is closed now.</p>}
          {g.locked && <p className="lede">The host has locked the list.</p>}
          <ul className="menu">
            {g.menu.map((d: any) => (
              <li key={d.id}>
                <span><i className={`dot ${d.veg}`} />{d.name}{d.allergens.length > 0 && <small>contains {d.allergens.join(', ')}</small>}</span>
                <b>{inr(d.price)}</b>
                <span className="qty">
                  <button aria-label={`Remove one ${d.name}`} disabled={g.locked || mine(d.id) === 0} onClick={() => set(d.id, mine(d.id) - 1)}>−</button>
                  <output>{mine(d.id)}</output>
                  <button aria-label={`Add one ${d.name}`} disabled={g.locked} onClick={() => set(d.id, mine(d.id) + 1)}>+</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
        <aside>
          <div className="receipt">
            <h3>Everyone's order</h3>
            <hr />
            {people.length === 0 && <div className="empty">Nothing added yet.</div>}
            {people.map((p) => (
              <div key={p}>
                <b>{p}</b>
                {g.items.filter((i: any) => i.who === p).map((i: any) => <div className="line" key={i.dish_id}><span className="q">{i.quantity}×</span><span className="t">{i.name}</span><span>{inr(i.unit_price_inr * i.quantity)}</span></div>)}
              </div>
            ))}
            <hr />
            <div className="line tot" key={g.total_inr}><span className="t">TOTAL</span><span>{inr(g.total_inr)}</span></div>
          </div>
          {skipped.map((s) => <p className="err" key={s}>{s}</p>)}
          {g.is_host && !order && (preview ? (
            <div className="consent">
              <h4>{asked ? `Confirm again: ${inr(preview.total_inr)}` : `Place this order for ${inr(preview.total_inr)}?`}</h4>
              <div>Arrives in about {preview.eta_minutes} min to {preview.deliver_to.address}.{twice && ' This one needs two confirmations.'}</div>
              <div className="row"><button className="btn pri" onClick={confirm}>{asked ? `Yes, really, ${inr(preview.total_inr)}` : 'Yes, place it'}</button><button className="btn" onClick={reopen}>Keep editing</button></div>
            </div>
          ) : (
            <div className="row"><button className="btn pri" disabled={!g.items.length} onClick={review}>Review order</button>{g.locked && <button className="btn" onClick={reopen}>Reopen for friends</button>}</div>
          ))}
          {order && <Tracker order={order} />}
        </aside>
      </div>
    </div>
  );
}
