import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { GENRE_COLOR, day, percent } from '../lib/pulseFormat';
import { Icon } from './Icon';

// Personal listening statistics (step 4.3): your own counted listens only. Genre and artist shares
// use the recommendation vector (at most 3 listens per track and day; multi-genre tracks split).
type Range = '7d' | '30d' | 'all';
type StatsTrack = { id: string; slug: string; title: string; artist: { id: string; name: string } };
type Stats = {
  range: Range;
  window: { start: string | null; end: string };
  rules: { dailyCap: number; minimumOthers: number };
  totals: { listens: number; listeningMs: number; tracks: number; artists: number; activeDays: number };
  genres: { genre: string; share: number }[];
  artists: { artist: { id: string; name: string }; share: number }[];
  tracks: { track: StatsTrack; listens: number; listeningMs: number }[];
  activity: { day: string; listens: number }[] | null;
  others: { listeners: number; distance: number; similarity: number } | null;
};
const RANGES: { id: Range; label: string }[] = [{ id: '7d', label: '7 days' }, { id: '30d', label: '30 days' }, { id: 'all', label: 'All time' }];

export function duration(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.round(ms / 1000)} s`;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function ListeningStats({ openTrack }: { openTrack: (slug: string) => void }) {
  const [range, setRange] = useState<Range>('30d');
  const [data, setData] = useState<Stats | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setError('');
    api<{ stats: Stats }>(`/listening/stats?range=${range}`)
      .then(result => { if (!cancelled) setData(result.stats); })
      .catch(failure => { if (!cancelled) setError(failure instanceof Error ? failure.message : 'Your statistics did not load.'); });
    return () => { cancelled = true; };
  }, [range, attempt]);

  const heading = <div className="section-title"><div><p className="eyebrow">YOUR LISTENING</p><h2>What you’ve been playing</h2></div>
    <div className="segmented" role="group" aria-label="Period">{RANGES.map(item => <button key={item.id} className={range === item.id ? 'active' : ''} aria-pressed={range === item.id} onClick={() => setRange(item.id)}>{item.label}</button>)}</div></div>;
  if (error) return <section className="listening-stats">{heading}<div className="empty-state" role="alert"><h3>Your statistics didn’t load.</h3><p>{error}</p><button className="text-button" onClick={() => setAttempt(value => value + 1)}>Try again <Icon name="arrow" size={16} /></button></div></section>;
  if (!data || data.range !== range) return <section className="listening-stats">{heading}<p className="muted small" role="status">Counting your listens…</p></section>;

  const { totals, rules } = data;
  const period = data.window.start ? `${day(data.window.start)} – today (UTC)` : 'since you joined';
  if (!totals.listens) return <section className="listening-stats">{heading}<div className="empty-state" role="status"><Icon name="headphones" size={32} /><h3>No counted listens {data.range === 'all' ? 'yet' : 'in this period'}.</h3><p>A listen counts after 30 seconds of playback, or half of a short track. Play something from Discover and it will show up here.</p></div></section>;
  const peak = Math.max(1, ...(data.activity ?? []).map(item => item.listens));
  return <section className="listening-stats">
    {heading}
    <p className="muted small">{period} · only you can see these numbers</p>
    <div className="stat-grid">
      <article className="stat-card"><span>Counted listens</span><strong>{totals.listens.toLocaleString()}</strong><small>on {totals.activeDays} {totals.activeDays === 1 ? 'day' : 'days'}</small></article>
      <article className="stat-card"><span>Listening time</span><strong>{duration(totals.listeningMs)}</strong><small>time that counted towards listens</small></article>
      <article className="stat-card"><span>Variety</span><strong>{totals.tracks} {totals.tracks === 1 ? 'track' : 'tracks'}</strong><small>by {totals.artists} {totals.artists === 1 ? 'artist' : 'artists'}</small></article>
    </div>
    {data.activity && <article className="panel activity-panel"><h2>Listens per day</h2>
      <div className="activity-bars" role="img" aria-label={`Listens per day: ${data.activity.filter(item => item.listens).map(item => `${day(item.day)} ${item.listens}`).join(', ')}`}>
        {data.activity.map(item => <div key={item.day} title={`${day(item.day)}: ${item.listens}`}><i style={{ height: `${item.listens / peak * 100}%` }} /></div>)}
      </div>
      <div className="chart-axis"><span>{day(data.activity[0]!.day)}</span><span>{day(data.activity.at(-1)!.day)}</span></div>
    </article>}
    <div className="analytics-grid">
      <article className="panel"><h2>Your genre mix</h2><p className="muted">At most {rules.dailyCap} listens per track and day count; a track with two genres gives half to each.</p>
        <div className="genre-bars">{data.genres.map(item => <div key={item.genre}>
          <div><span>{item.genre}</span><strong>{percent(item.share)}</strong></div>
          <div className="bar-track"><i style={{ width: `${item.share * 100}%`, background: GENRE_COLOR[item.genre] ?? '#9085e9' }} /></div></div>)}</div>
      </article>
      <article className="panel"><h2>Compared with others</h2>
        {data.others ? <>
          <p className="stats-similarity"><strong>{percent(data.others.similarity)}</strong> similar</p>
          <p className="muted small">Your genre mix against {data.others.listeners.toLocaleString()} other listeners in the same period: 1 − total variation distance ({data.others.distance.toFixed(2)}). 100% means the same mix.</p>
        </> : <p className="muted">Shown once at least {rules.minimumOthers} other people have listened in this period, so nobody’s taste can be singled out.</p>}
        <h3 className="stats-subheading">Top artists</h3>
        <ol className="stats-list">{data.artists.map(item => <li key={item.artist.id}><span>{item.artist.name}</span><small>{percent(item.share)}</small></li>)}</ol>
      </article>
    </div>
    <article className="panel"><h2>Most played</h2>
      <ol className="stats-list stats-tracks">{data.tracks.map(item => <li key={item.track.id}>
        <button className="text-button" onClick={() => openTrack(item.track.slug)}>{item.track.title}</button>
        <small>{item.track.artist.name} · {item.listens} {item.listens === 1 ? 'listen' : 'listens'} · {duration(item.listeningMs)}</small></li>)}</ol>
    </article>
  </section>;
}
