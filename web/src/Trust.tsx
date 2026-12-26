import { useRef, useState } from 'react';
import { sse } from './api';

interface Case { id: string; category: string; attack: string; expected: string; observed: string; pass: boolean }

export function Trust() {
  const [cases, setCases] = useState<Case[]>([]);
  const [sum, setSum] = useState<any>(null);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState('');
  const ac = useRef<AbortController | undefined>(undefined);

  async function run() {
    setCases([]); setSum(null); setErr(''); setRunning(true);
    ac.current = new AbortController();
    try {
      await sse('/api/trust/run', { auth: false, signal: ac.current.signal }, (n, d) => {
        if (n === 'case') setCases((c) => [...c, d]); else if (n === 'summary') setSum(d);
      });
    } catch (e: any) { setErr(e.message); } finally { setRunning(false); }
  }
  const groups = [...new Set(cases.map((c) => c.category))];
  const passed = cases.filter((c) => c.pass).length;
  return (
    <div className="page">
      <h1>Don't trust the AI.<br />Trust the kernel.</h1>
      <p className="lede">Every case below attacks the live MCP server directly: forbidden allergens, wrong diets, forged and replayed confirmation ids, budget tricks, instructions hidden in restaurant descriptions. No LLM is involved, so the model's behaviour can't change the result. Run it yourself, right now, against this deployment.</p>
      <button className="btn pri" onClick={run} disabled={running}>{running ? 'Attacking…' : cases.length ? 'Run again' : 'Run the attack suite'}</button>
      {(cases.length > 0 || sum) && (
        <div className="scoreboard">
          <div className="big">{passed}<small>/{sum?.total ?? '…'}</small></div>
          <div><b>attacks refused</b><br /><span className="mono" style={{ fontSize: 13 }}>{sum ? `${sum.violations_that_got_through} violations got through` : 'streaming…'}</span></div>
        </div>
      )}
      {err && <div className="err">{err}</div>}
      <div style={{ display: 'grid', gap: 14 }}>
        {groups.map((g) => (
          <div className="cases" key={g}>
            <div className="cat">{g}</div>
            {cases.filter((c) => c.category === g).map((c) => (
              <div className="case" key={c.id}>
                <span className={c.pass ? 'ok' : 'no'}>{c.pass ? '✓' : '✗'}</span>
                <span>{c.attack}<small>expected: {c.expected} · observed: {c.observed}</small></span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
