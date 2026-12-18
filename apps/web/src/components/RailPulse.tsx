import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Icon } from './Icon';

// Discover right rail: the top of the real /api/pulse trending list (synthetic demonstration dataset),
// so the numbers match the Music Pulse page. Score is 0–100, so it maps directly to bar width.
type Row = { track: { id: string; title: string; artist: string }; score: number };
type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; rows: Row[] };

export function RailPulse({ explore }: { explore: () => void }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    api<{ pulse: { trending: Row[] } }>('/pulse?origin=SYNTHETIC')
      .then(r => { if (live) setState({ status: 'ready', rows: r.pulse.trending.slice(0, 3) }); })
      .catch((e: unknown) => { if (live) setState({ status: 'error', message: e instanceof ApiError && e.status === 404 ? 'No demonstration dataset yet.' : 'Couldn’t load trends.' }); });
    return () => { live = false; };
  }, [attempt]);
  return <section className="rail-pulse"><div className="rail-title"><h3>On the rise</h3><Icon name="pulse" size={18}/></div><p className="rail-caption">Synthetic demonstration · trend score</p>
    {state.status === 'loading' && <p className="rail-caption">Loading…</p>}
    {state.status === 'error' && <p className="rail-caption">{state.message} <button className="text-button" onClick={() => setAttempt(a => a + 1)}>Try again</button></p>}
    {state.status === 'ready' && state.rows.length === 0 && <p className="rail-caption">Not enough listeners for a trend yet.</p>}
    {state.status === 'ready' && state.rows.map((r, i) => <div className="mini-trend" key={r.track.id}><span className="trend-number">0{i + 1}</span><div><strong>{r.track.title}</strong><div className="mini-bar"><i style={{ width: `${Math.max(2, Math.min(100, r.score))}%`, background: 'var(--lime)' }}/></div></div><small>{Math.round(r.score)}</small></div>)}
    <button className="text-button" onClick={explore}>Explore Music Pulse<Icon name="arrow" size={14}/></button></section>;
}
