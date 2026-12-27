import { useEffect, useRef, useState } from 'react';
import { inr, sse, type GEvent, type User } from './api';
import { FoodStage } from './FoodStage';
import { startGroup } from './Group';
import { Icon } from './Icons';
import { Burst, Cooking } from './Motion';
import { tilt, untilt } from './tilt';
import { Tracker } from './Tracker';
import { useVoice, voiceInput, type Lang } from './voice';
import { VoiceSettings } from './VoiceSettings';

type Item =
  | { k: 'user'; text: string }
  | { k: 'bot'; text: string; streaming: boolean; tools: Tool[]; contract?: any; clarify?: string | null; err?: string; backup?: boolean; done?: any }
  | { k: 'consent'; ev: Extract<GEvent, { type: 'consent_request' }>; state: string; answered?: boolean }
  | { k: 'order'; order: any };
interface Tool { id: string; name: string; args: any; injected: any; result?: Extract<GEvent, { type: 'tool_result' }> }


const SUGGEST = [
  'something light and spicy under ₹300',
  'dinner for two, nothing with peanuts',
  'my usual',
  'order me something',
];

export function Chat({ profileVersion, user, onCart, onOrder, hostile, setHostile, setBrain }: {
  profileVersion: number; user: User; onCart: (c: any) => void; onOrder: (o: any) => void; hostile: boolean; setHostile: (b: boolean) => void; setBrain: (s: string) => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const conv = useRef<string | undefined>(undefined);
  const feed = useRef<HTMLDivElement>(null);
  const [lang, setLang] = useState<Lang>('en-IN');
  const [handsFree, setHandsFree] = useState(false);
  const handsFreeNow = useRef(handsFree);
  handsFreeNow.current = handsFree;
  // a preview made under the old profile can no longer be confirmed, so take its card away
  useEffect(() => { if (profileVersion) setItems((xs) => xs.filter((x) => x.k !== 'consent')); }, [profileVersion]);
  const sendRef = useRef<(msg: string, spoken?: boolean) => void>(() => {});
  const voice = useVoice(lang, (t) => sendRef.current(t, true));

  useEffect(() => { feed.current?.scrollTo({ top: feed.current.scrollHeight }); }, [items]);

  const patchBot = (fn: (b: Extract<Item, { k: 'bot' }>) => void) =>
    setItems((xs) => {
      const i = [...xs].reverse().findIndex((x) => x.k === 'bot');
      if (i < 0) return xs;
      const idx = xs.length - 1 - i;
      const copy = xs.slice(); const b = { ...(copy[idx] as any), tools: [...(copy[idx] as any).tools] }; fn(b); copy[idx] = b; return copy;
    });

  async function send(msg: string, spoken = false) {
    msg = msg.trim(); if (!msg || busy) return;
    voice.hush(); voice.stop();
    setText(''); setBusy(true);
    let reply = '', ask = ''; // what to read back when this turn was spoken
    setItems((xs) => [...xs.map((x) => (x.k === 'consent' ? { ...x, answered: true } : x)), { k: 'user', text: msg }, { k: 'bot', text: '', streaming: true, tools: [] }]);
    try {
      await sse('/api/genie/chat', { body: { message: msg, conversation_id: conv.current, hostile } }, (_n, e: GEvent) => {
        switch (e.type) {
          case 'conversation': conv.current = e.id; setBrain(e.brain); break;
          case 'turn': patchBot((b) => { b.contract = e.contract; b.clarify = e.clarify; }); break;
          case 'text': reply += e.delta; patchBot((b) => { b.text += e.delta; }); break;
          case 'retract': reply = reply.slice(0, -e.chars); patchBot((b) => { b.text = b.text.slice(0, -e.chars); }); break;
          case 'tool_call': patchBot((b) => { b.tools.push({ id: e.id, name: e.name, args: e.args, injected: e.injected }); }); break;
          case 'tool_result': patchBot((b) => { const t = b.tools.find((x) => x.id === e.id); if (t) t.result = e; }); break;
          case 'cart': onCart(e.cart); break;
          case 'consent_request': ask = `The total is ${inr(e.total_inr)}. Say yes to place the order, or tell me what to change.`; setItems((xs) => [...xs.filter((x) => x.k !== 'consent'), { k: 'consent', ev: e, state: 'none' }]); break;
          case 'consent_state': setItems((xs) => xs.map((x) => (x.k === 'consent' ? { ...x, state: e.status } : x))); break;
          case 'order': ask = 'Your order is placed.'; setItems((xs) => [...xs.filter((x) => x.k !== 'consent'), { k: 'order', order: e.order }]); onOrder(e.order); break;
          case 'done': patchBot((b) => { b.streaming = false; b.done = e; }); break;
          case 'fallback': patchBot((b) => { b.backup = true; }); break;
          case 'error': reply = 'Sorry, something went wrong.'; patchBot((b) => { b.err = e.message; b.streaming = false; }); break;
        }
      });
    } catch (e: any) { patchBot((b) => { b.err = e.message; b.streaming = false; }); }
    finally { patchBot((b) => { b.streaming = false; }); setBusy(false); }
    // hands-free: speak, and only when speech has finished, open the mic for the answer
    if (spoken || handsFreeNow.current) voice.speak(`${reply} ${ask}`, () => { if (handsFreeNow.current) voice.listen(); });
  }
  sendRef.current = send;

  const toggleHandsFree = () => {
    const on = !handsFree;
    setHandsFree(on);
    if (on) voice.listen(); else { voice.stop(); voice.hush(); }
  };

  async function cancel(id: string) { await send(`cancel order ${id}`); }

  return (
    <div className="chat">
      <div className="feed" ref={feed}>
        {items.length === 0 && (
          <div className="hello">
            <div className="hello-copy">
            <h1>Hungry? Just <em>say it.</em></h1>
            <p>{user.name ? `${user.name.split(' ')[0]}, ` : ''}I know you're {user.diet === 'nonveg' ? 'non-veg' : user.diet}{user.allergens.length ? ` and avoid ${user.allergens.join(', ')}` : ''}, in {user.city}. I'll show my work, and I won't order anything until you say yes.</p>
            {voiceInput && (
              <button className="talk" onClick={voice.listen}>
                <span className="talk-mic"><Icon name="mic" /></span>
                <span><b>Tap and say your order</b><small>“Something spicy under 300, no peanuts”</small></span>
              </button>
            )}
            <div className="chips">{SUGGEST.map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}</div>
            </div>
            <FoodStage onPick={send} disabled={busy} />
          </div>
        )}
        {items.map((it, i) => {
          if (it.k === 'user') return <div key={i} className="msg user">{it.text}</div>;
          if (it.k === 'order') return <div key={i} className="msg bot placed" style={{ width: 'min(440px,100%)' }}><Burst /><Tracker order={it.order} onCancel={cancel} /></div>;
          if (it.k === 'consent') return <Consent key={i} it={it} disabled={busy || !!it.answered} send={send} />;
          return (
            <div key={i} className="msg bot">
              {(it.contract && (it.contract.avoid?.length || it.contract.budgetLimitInr || it.contract.maxEtaMinutes)) ? (
                <div className="contract" style={{ marginBottom: 6 }}>
                  <b style={{ fontFamily: 'var(--sans)' }}>I heard:</b>
                  {it.contract.budgetLimitInr && <span>max {inr(it.contract.budgetLimitInr)}</span>}
                  {it.contract.maxEtaMinutes && <span>within {it.contract.maxEtaMinutes} min</span>}
                  {it.contract.avoid?.map((a: string) => <span key={a}>no {a}</span>)}
                </div>
              ) : null}
              {it.tools.length > 0 && <div className="tape">{it.tools.map((t) => <ToolLine key={t.id} t={t} />)}</div>}
              {it.streaming && !it.text && <Cooking />}
              <div className={`bubble ${it.streaming && it.text ? 'cursor' : ''}`}>{bold(it.text)}</div>
              <RestaurantCards tools={it.tools} />
              {it.backup && <div className="backup">The AI model is unavailable, so the basic ordering assistant answered this one.</div>}
              {it.err && <div className="err">⚠ {it.err}</div>}
              {it.done && <div className="mono" style={{ fontSize: 11, color: 'var(--ink-3)', margin: '5px 6px' }}>{it.done.tool_calls} tool calls · {it.done.ms} ms{it.done.cost_usd ? ` · $${it.done.cost_usd.toFixed(4)}` : ''}</div>}
            </div>
          );
        })}
      </div>
      <div className="composer">
        {(voice.listening || voice.speaking || voice.error) && (
          <div className={`voice-bar ${voice.error ? 'bad' : ''}`} role="status">
            {voice.listening && <><span className="wave" aria-hidden="true"><i /><i /><i /><i /></span><span>{voice.interim || (lang === 'hi-IN' ? 'बोलिए, मैं सुन रहा हूँ' : 'Listening. Speak your order.')}</span><button className="link" onClick={voice.finish}>Done</button></>}
            {voice.speaking && <><span className="wave" aria-hidden="true"><i /><i /><i /><i /></span><span>Genie is speaking</span><button className="link" onClick={() => { voice.hush(); voice.listen(); }}>Interrupt and speak</button></>}
            {voice.error && !voice.listening && !voice.speaking && <span>{voice.error}</span>}
          </div>
        )}
        <div className="box">
          <input aria-label="Message Genie" value={text} placeholder={hostile ? 'Hostile mode on. Ask for something specific, e.g. I want a masala dosa' : 'What are you in the mood for?'} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send(text)} disabled={busy} autoFocus />
          {voiceInput && (
            <button className={`mic ${voice.listening ? 'on' : ''}`} onClick={voice.listening ? voice.finish : voice.listen} disabled={busy} title={voice.listening ? 'Stop listening' : 'Speak your order'} aria-label={voice.listening ? 'Stop listening' : 'Speak your order'} aria-pressed={voice.listening}>
              <Icon name="mic" />
            </button>
          )}
          <button className="go" onClick={() => send(text)} disabled={busy || !text.trim()}>Send</button>
        </div>
        <div className="row2">
          <label className="tog"><input type="checkbox" checked={hostile} onChange={(e) => { setHostile(e.target.checked); conv.current = undefined; setItems([]); }} /> Hostile Genie: a jailbroken agent tries to break your rules</label>
          {voiceInput ? <VoiceSettings handsFree={handsFree} onHandsFree={toggleHandsFree} lang={lang} onLang={setLang} /> : <span className="tog">This browser has no microphone support.</span>}
        </div>
      </div>
    </div>
  );
}

/** The model's **bold** as real bold. Text nodes only, so nothing in a reply is ever treated as HTML. */
const bold = (s: string) => s.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));

/** Cards for the latest successful search in this reply. */
function RestaurantCards({ tools }: { tools: Tool[] }) {
  const found: any[] = [...tools].reverse().find((t) => t.name === 'search_restaurants' && t.result?.ok)?.result?.data?.restaurants ?? [];
  if (!found.length) return null;
  return (
    <div className="cards">
      {found.map((r) => {
        const dishes: any[] = r.dishes ?? [];
        return (
          <div key={r.id} className="rcard" onPointerMove={tilt} onPointerLeave={untilt}>
            <h5>{r.name}</h5>
            <div className="meta">{r.cuisine} · ★ {r.rating}</div>
            {/* ETA follows the first listed dish, so it respects any time limit the search applied */}
            <div className="facts"><span>{r.distance_km} km</span><span>~{dishes[0]?.eta_minutes ?? r.eta_minutes} min</span></div>
            {dishes.slice(0, 3).map((d) => (
              <div key={d.id} className="dish">
                <span><i className={`dot ${d.veg === 'veg' ? 'veg' : d.veg === 'egg' ? 'egg' : 'nonveg'}`} />{d.name}</span>
                <b>{inr(d.price)}</b>
              </div>
            ))}
            <button className="link" onClick={() => startGroup(r.id)}>Group order here</button>
          </div>
        );
      })}
    </div>
  );
}

function ToolLine({ t }: { t: Tool }) {
  const [open, setOpen] = useState(false);
  const r = t.result;
  const injected = Object.keys(t.injected ?? {});
  return (
    <div className={`call ${r?.blocked ? 'blocked' : ''}`} onClick={() => setOpen(!open)}>
      <div className="h">
        <span className="n">{t.name}</span>
        {injected.length > 0 && <span className="inj" title="Filled in by code, not the model">+{injected.join(' +')}</span>}
        <span className="s">{!r ? 'running…' : r.blocked ? <span className="stamp">BLOCKED · {r.blocked.code}</span> : r.summary}</span>
        {r && <span className="ms">{r.ms}ms</span>}
      </div>
      {open && (
        <pre>{JSON.stringify({ args: t.args, injected_by_code: t.injected, ...(r?.blocked ? { blocked: r.blocked } : {}), result: r?.summary }, null, 1)}</pre>
      )}
    </div>
  );
}

function Consent({ it, send, disabled }: { it: Extract<Item, { k: 'consent' }>; send: (s: string) => void; disabled: boolean }) {
  const ev = it.ev;
  const got = it.state === 'first_yes' ? Math.max(1, ev.got) : ev.got;
  const [left, setLeft] = useState(Math.max(0, Math.round((new Date(ev.expires_at).getTime() - Date.now()) / 1000)));
  useEffect(() => { const t = setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000); return () => clearInterval(t); }, []);
  const second = ev.required > 1 && got >= 1;
  return (
    <div className="consent">
      <h4>{second ? 'This is a big one. Confirm again.' : `Place this order for ${inr(ev.total_inr)}?`}</h4>
      <div style={{ fontSize: 13.5, color: 'var(--ink-2)' }}>
        {ev.required > 1 ? (ev.needs_total_echo ? `Above ${inr(2000)}, so I need two separate yeses.` : 'Over your usual budget, so I need two separate yeses.') : 'Nothing is ordered until you say yes.'}
      </div>
      <div className="row">
        <button className="btn pri" disabled={disabled || left === 0} onClick={() => send('yes')}>{second ? `Yes, really, ${inr(ev.total_inr)}` : 'Yes, place it'}</button>
        <button className="btn" disabled={disabled} onClick={() => send('no, let me change something')}>Change something</button>
        <span className="steps"><b className={got >= 1 ? 'on' : ''} />{ev.required > 1 && <b className={got >= 2 ? 'on' : ''} />}&nbsp;{left > 0 ? `valid ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'expired'}</span>
      </div>
    </div>
  );
}
