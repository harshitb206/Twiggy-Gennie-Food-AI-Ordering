import { useEffect, useState, Suspense, lazy } from 'react';
import { Activity } from './Activity';
import { api, getToken, setToken, type User } from './api';
import { Auth } from './Auth';
import { Chat } from './Chat';
import { Group } from './Group';
import { Logo } from './Logo';
import { Profile } from './Profile';

const Rain3D = lazy(() => import('./Rain3D'));
import { Receipt } from './Receipt';
import { Tracker } from './Tracker';
import { Trust } from './Trust';

const groupFromHash = () => /^#group\/([\w-]+)$/.exec(location.hash)?.[1] ?? '';


export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<'genie' | 'orders' | 'trust'>(location.hash === '#trust' ? 'trust' : 'genie');
  const [cart, setCart] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [hostile, setHostile] = useState(false);
  const [brain, setBrain] = useState('');
  const [group, setGroup] = useState(groupFromHash);
  const [editing, setEditing] = useState(false);
  const [profileVersion, setProfileVersion] = useState(0);
  const [chatKey, setChatKey] = useState(0);
  const [shower, setShower] = useState(0);
  const [dbFallback, setDbFallback] = useState(false);
  useEffect(() => {
    const onHash = () => setGroup(groupFromHash());
    addEventListener('hashchange', onHash);
    api('/api/meta').then((m) => setDbFallback(m.db_fallback)).catch(() => {});
    return () => removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!getToken()) { setReady(true); return; }
    api('/api/me').then((r) => setUser(r.user)).catch(() => setToken(null)).finally(() => setReady(true));
  }, []);
  useEffect(() => { if (user) { api('/api/cart').then(setCart).catch(() => {}); loadOrders(); } }, [user]);
  const loadOrders = () => api('/api/orders').then((r) => setOrders(r.orders)).catch(() => {});
  useEffect(() => { if (!groupFromHash()) location.hash = page === 'trust' ? 'trust' : ''; }, [page]);
  useEffect(() => { if (!group && user) { api('/api/cart').then(setCart).catch(() => {}); loadOrders(); } }, [group]); // the group page may have ordered

  /** The logo: back to the start screen, with a shower of dishes. */
  const home = () => {
    if (!group && page === 'genie') { setChatKey((k) => k + 1); setHostile(false); }
    location.hash = ''; setGroup(''); setPage('genie');
    setShower((n) => n + 1);
  };

  if (group) return <div className="group-shell"><Group id={group} /></div>;
  if (!ready) return null;
  if (page === 'trust' && !user) return <Shell page={page} setPage={setPage} user={null} home={home} shower={shower}><Trust /></Shell>;
  if (!user) return <Auth onAuthed={setUser} />;

  return (
    <Shell page={page} setPage={setPage} user={user} brain={brain} home={home} shower={shower} editProfile={() => setEditing(true)} logout={() => { setToken(null); location.reload(); }}>
      <div className="body">
      {dbFallback && <div className="backup" role="alert">The cloud database was unreachable, so orders are being saved on this computer only. Restart the server to reconnect.</div>}
      {page === 'trust' ? <Trust /> : page === 'orders' ? (
        <div className="page">
          <h1>Your orders</h1>
          <div className="orders">
            {orders.length === 0 && <p className="lede">Nothing yet. Ask Genie for something tasty.</p>}
            {orders.map((o) => <Tracker key={o.order_id} order={o} onCancel={async (id) => { await api(`/api/orders/${id}/cancel`, { body: {} }); loadOrders(); }} />)}
          </div>
        </div>
      ) : (
        <div className="main">
          <Chat key={chatKey} profileVersion={profileVersion} user={user} hostile={hostile} setHostile={setHostile} setBrain={setBrain} onCart={setCart} onOrder={() => { loadOrders(); api('/api/cart').then(setCart).catch(() => {}); }} />
          <aside className="rail">
            <Receipt cart={cart} user={user} />
            <Activity />
            {orders[0] && orders[0].status !== 'DELIVERED' && orders[0].status !== 'CANCELLED' && <Tracker key={orders[0].order_id} order={orders[0]} />}
          </aside>
        </div>
      )}
      </div>
      {editing && <Profile user={user} onClose={() => setEditing(false)} onSaved={(u) => {
        setUser(u); setEditing(false); setProfileVersion((v) => v + 1);
        api('/api/cart').then(setCart).catch(() => {}); // re-checked against the new diet and allergies
      }} />}
    </Shell>
  );
}

function Shell({ children, page, setPage, user, brain, logout, home, shower, editProfile }: { children: React.ReactNode; page: string; setPage: (p: any) => void; user: User | null; brain?: string; logout?: () => void; home: () => void; shower: number; editProfile?: () => void }) {
  return (
    <div className="shell">
      <Suspense fallback={null}><Rain3D shower={shower} /></Suspense>
      <header className="top">
        <Logo onHome={home} />
        <nav className="nav">
          {user && <button className={page === 'genie' ? 'on' : ''} onClick={() => setPage('genie')}>Genie</button>}
          {user && <button className={page === 'orders' ? 'on' : ''} onClick={() => setPage('orders')}>Orders</button>}
          <button className={page === 'trust' ? 'on' : ''} onClick={() => setPage('trust')}>Trust</button>
        </nav>
        <span className="sp" />
        {brain && <span className={`pill ${/rule/.test(brain) ? 'warn' : 'live'}`} title="Which brain is driving Genie">{brain}</span>}
        <a className="pill" href="https://modelcontextprotocol.io" target="_blank" rel="noreferrer" title="Connect any MCP client to /mcp">MCP /mcp</a>
        {user && editProfile && <button className="who-btn" onClick={editProfile} title="Edit profile"><span aria-hidden="true">{(user.name || user.email || 'G')[0].toUpperCase()}</span>Profile</button>}
        {user && logout && <button className="link" onClick={logout}>log out</button>}
        {!user && <button className="link" onClick={() => setPage('genie')}>sign in</button>}
      </header>
      {children}
    </div>
  );
}
