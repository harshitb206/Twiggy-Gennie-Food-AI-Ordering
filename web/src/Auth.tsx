import { useEffect, useRef, useState, Suspense, lazy } from 'react';
import { api, setToken, type User } from './api';
import { Icon } from './Icons';
import { Mark } from './Logo';

const Rain3D = lazy(() => import('./Rain3D'));
const RamenHero = lazy(() => import('./RamenHero'));

const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];

export function Auth({ onAuthed }: { onAuthed: (u: User) => void }) {
  const [mode, setMode] = useState<'signup' | 'login' | 'reset'>('signup');
  const [cities, setCities] = useState<string[]>([]);
  const [f, setF] = useState({ email: '', password: '', name: '', city: 'Bengaluru', diet: 'veg', budget: 500, address: '' });
  const [allergens, setAllergens] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleId, setGoogleId] = useState('');
  const googleBtn = useRef<HTMLDivElement>(null);
  const onGoogle = useRef<(credential: string) => void>(() => {});
  useEffect(() => { api('/api/meta').then((m) => { setCities(m.cities ?? []); setGoogleId(m.google_client_id ?? ''); }).catch(() => {}); }, []);

  // Google's script keeps one callback, so it reads the current form through a ref. A new account gets the
  // profile only from the signup form; logging in never silently creates one with default diet and no allergies.
  onGoogle.current = async (credential) => {
    setErr('');
    if (mode === 'reset') {
      if (f.password.length < 8) { setErr('Type a new password of at least 8 characters first, then press the Google button.'); return; }
      try {
        const r = await api('/api/auth/reset', { body: { credential, password: f.password } });
        // replace whatever old password the browser had saved, so autofill does not bring it back
        const Credential = (window as any).PasswordCredential;
        if (Credential) await navigator.credentials.store(new Credential({ id: r.user.email, password: f.password })).catch(() => {});
        setToken(r.token); onAuthed(r.user);
      } catch (x: any) { setErr(x.message); }
      return;
    }
    const profile = mode === 'signup' ? { city: f.city, diet: f.diet, allergens, budget: f.budget, address: f.address } : {};
    try {
      const r = await api('/api/auth/google', { body: { credential, ...profile } });
      setToken(r.token); onAuthed(r.user);
    } catch (x: any) { if (x.code === 'PROFILE_REQUIRED') setMode('signup'); setErr(x.message); }
  };
  useEffect(() => {
    if (!googleId) return;
    const draw = () => {
      const g = (window as any).google?.accounts.id;
      if (!g || !googleBtn.current) return;
      g.initialize({ client_id: googleId, callback: (r: any) => onGoogle.current(r.credential) });
      g.renderButton(googleBtn.current, { theme: 'outline', size: 'large', text: 'continue_with', width: Math.max(200, Math.min(320, googleBtn.current.clientWidth)) });
    };
    if ((window as any).google) { draw(); return; }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client'; script.async = true; script.onload = draw;
    document.head.appendChild(script);
  }, [googleId]);
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: k === 'budget' ? Number(e.target.value) : e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    if (mode === 'reset') { setErr('Press the Google button below to confirm it is you.'); return; }
    setBusy(true); setShowPassword(false);
    const form = e.currentTarget as HTMLFormElement;
    try {
      const r = mode === 'signup'
        ? await api('/api/auth/signup', { body: { ...f, allergens } })
        : await api('/api/auth/login', { body: { email: f.email, password: f.password } });
      // offer to save the password; this page never reloads, so some browsers would not ask by themselves
      const Credential = (window as any).PasswordCredential;
      if (Credential) await navigator.credentials.store(new Credential(form)).catch(() => {});
      setToken(r.token); onAuthed(r.user);
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <Suspense fallback={null}><Rain3D /></Suspense>
      <aside className="pitch">
        <p className="brand"><Mark size={56} /> Twiggy <em>Genie</em></p>
        <Suspense fallback={<div className="ramen3d" />}><RamenHero /></Suspense>
        <h2>Say what you want to eat. Genie does the ordering.</h2>
        <dl>
          <div><dt>Speak or type</dt><dd>English, Hindi or Hinglish. Try “300 के अंदर कुछ तीखा, बिना मूंगफली”.</dd></div>
          <div><dt>Your diet is checked in code</dt><dd>Dishes with your allergens or outside your diet cannot be added to the cart.</dd></div>
          <div><dt>Nothing is ordered until you say yes</dt><dd>You see the dishes, total and arrival time first.</dd></div>
          <div><dt>Works with your own assistant</dt><dd>The same tools are available over MCP at /mcp.</dd></div>
        </dl>
      </aside>
      <form className="card" onSubmit={submit}>
        <h1>Order dinner by <em>asking.</em></h1>
        <p>Genie orders for you, and a code-level safety kernel makes sure it can never order what you can't eat.</p>
        <div className="f">
          {mode === 'reset'
            ? <p className="hint">Type a new password, then press the Google button and pick the account with the same email. That proves it is yours.</p>
            : <label>Email<input type="email" name="email" required value={f.email} onChange={set('email')} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>}
          <div className="pw-field"><label htmlFor="password">{mode === 'reset' ? 'New password' : 'Password'}</label><div className="pw"><input id="password" type={showPassword ? 'text' : 'password'} name="password" required minLength={8} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={f.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /><button type="button" onClick={() => setShowPassword(!showPassword)} aria-pressed={showPassword} aria-label={showPassword ? 'Hide password' : 'Show password'} title={showPassword ? 'Hide password' : 'Show password'}><Icon name={showPassword ? 'eyeOff' : 'eye'} /></button></div></div>
          {mode === 'signup' && (
            <>
              <div className="two">
                <label>Name<input value={f.name} onChange={set('name')} /></label>
                <label>City
                  <select value={f.city} onChange={set('city')}>{(cities.length ? cities : ['Bengaluru']).map((c) => <option key={c}>{c}</option>)}</select>
                </label>
              </div>
              <div className="two">
                <label>Diet
                  <select value={f.diet} onChange={set('diet')}>
                    <option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-veg</option>
                  </select>
                </label>
                <label>Usual budget (₹)<input type="number" min={50} value={f.budget} onChange={set('budget')} /></label>
              </div>
              <label>Allergies
                <span className="chips">
                  {ALLERGENS.map((a) => (
                    <button type="button" key={a} className="chip" style={allergens.includes(a) ? { background: 'var(--chilli)', color: 'var(--chilli-ink)' } : undefined}
                      onClick={() => setAllergens(allergens.includes(a) ? allergens.filter((x) => x !== a) : [...allergens, a])}>{a.replace('_', ' ')}</button>
                  ))}
                </span>
              </label>
              <label>Delivery address<input value={f.address} onChange={set('address')} placeholder="Optional" /></label>
            </>
          )}
          {err && <div className="err">{err}</div>}
          {mode !== 'reset' && <button className="btn pri" disabled={busy}>{mode === 'signup' ? 'Create my Genie' : 'Log in'}</button>}
          {googleId && <div ref={googleBtn} />}
          {mode === 'login' && googleId && <button type="button" className="link" onClick={() => { setMode('reset'); setErr(''); setF({ ...f, password: '' }); }}>Forgot password?</button>}
          <button type="button" className="link" onClick={() => { setErr(''); setMode(mode === 'login' ? 'signup' : 'login'); }}>
            {mode === 'signup' ? 'I already have an account' : mode === 'login' ? 'New here? Create an account' : 'Back to log in'}
          </button>
        </div>
      </form>
    </div>
  );
}
