import { useEffect, useRef, useState } from 'react';
import { api, type User } from './api';

const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];

/** Edit the profile in place. The server reads it on every request, so changes apply at once, with no new login. */
export function Profile({ user, onSaved, onClose }: { user: User; onSaved: (u: User) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [f, setF] = useState({ name: user.name ?? '', city: user.city, diet: user.diet, budget: user.budgetInr, address: user.address ?? '' });
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [cities, setCities] = useState<string[]>([user.city]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    api('/api/meta').then((m) => setCities(m.cities)).catch(() => {});
  }, []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: k === 'budget' ? Number(e.target.value) : e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await api<{ user: User }>('/api/me', { method: 'PUT', body: { ...f, allergens } });
      onSaved(r.user);
    } catch (x: any) { setErr(x.message); setBusy(false); }
  }

  return (
    <dialog ref={dialog} className="profile" onClose={onClose} aria-labelledby="profile-title">
      <form className="f" onSubmit={save}>
        <h2 id="profile-title">Your profile</h2>
        {user.email && <p className="who">Signed in as {user.email}</p>}
        <div className="two">
          <label>Name<input value={f.name} onChange={set('name')} /></label>
          <label>City<select value={f.city} onChange={set('city')}>{cities.map((c) => <option key={c}>{c}</option>)}</select></label>
        </div>
        <div className="two">
          <label>Diet
            <select value={f.diet} onChange={set('diet')}>
              <option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-veg</option>
            </select>
          </label>
          <label>Usual budget (₹)<input type="number" min={50} max={100000} value={f.budget} onChange={set('budget')} /></label>
        </div>
        <div className="chips" role="group" aria-label="Allergies">
          {ALLERGENS.map((a) => <button type="button" key={a} className={`chip ${allergens.includes(a) ? 'picked' : ''}`} aria-pressed={allergens.includes(a)}
            onClick={() => setAllergens(allergens.includes(a) ? allergens.filter((x) => x !== a) : [...allergens, a])}>{a.replace('_', ' ')}</button>)}
        </div>
        <label>Delivery address<input value={f.address} onChange={set('address')} placeholder="City centre if left empty" /></label>
        {err && <div className="err" role="alert">{err}</div>}
        <div className="actions">
          <button className="btn pri" disabled={busy}>Save changes</button>
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
