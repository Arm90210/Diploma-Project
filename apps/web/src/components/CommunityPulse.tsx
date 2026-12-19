import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { GENRE_COLOR, percent, span } from '../lib/pulseFormat';
import { Icon } from './Icon';
import { count } from '../lib/text';

// Community Pulse (step 6b.3): this week vs last week among a community's members, from
// listens made while they were members. Listener growth and membership growth are shown apart,
// and "members who stayed both weeks" shows whether taste changed or only who is in the community.
type Share = { genre: string; share: number };
type Week = { listeners: number; shares: Share[] } | null;
type TrackRef = { id: string; title: string; artist: string; slug: string };
type CommunityPulseData = {
  origin: 'REAL' | 'SYNTHETIC'; label: string;
  community: { slug: string; name: string };
  windows: { current: { start: string; end: string }; previous: { start: string; end: string } };
  rules: { minimumListeners: number; minimumTrendListeners: number; dailyCap: number };
  membership: { now: number; weekAgo: number; joined: number; left: number };
  suppressed: boolean;
  listening: { current: Week; previous: Week; shift: number | null } | null;
  stayed: { members: number | null; current: Week; previous: Week; shift: number | null; hidden: 'small' | 'complement' | null } | null;
  trending: { track: TrackRef; U0: number; U1: number; score: number; newEntry: boolean }[];
  popular: { track: TrackRef; listeners: number }[];
  dataset: { generatorVersion: string; seed: number } | null;
};

const change = (now: number, before: number) => before ? `${now >= before ? '+' : ''}${Math.round((now - before) / before * 100)}%` : 'new';
const shareOf = (week: Week, genre: string) => week?.shares.find(item => item.genre === genre)?.share ?? null;

export function CommunityPulseView({ origin, slug }: { origin: 'REAL' | 'SYNTHETIC'; slug: string }) {
  const [data, setData] = useState<CommunityPulseData | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setData(null); setError('');
    api<{ pulse: CommunityPulseData }>(`/pulse/communities/${encodeURIComponent(slug)}?origin=${origin}`)
      .then(result => { if (!cancelled) setData(result.pulse); })
      .catch(failure => { if (!cancelled) setError(failure instanceof Error ? failure.message : 'Community Pulse did not load.'); });
    return () => { cancelled = true; };
  }, [origin, slug, attempt]);

  if (error) return <div className="empty-state" role="alert"><h3>Community Pulse didn’t load.</h3><p>{error}</p><button className="text-button" onClick={() => setAttempt(value => value + 1)}>Try again <Icon name="arrow" size={16} /></button></div>;
  if (!data) return <p className="muted small" role="status">Reading the community’s pulse…</p>;
  const { membership: m, listening, stayed, rules } = data;
  const threshold = rules.minimumListeners;
  const genres = listening?.current?.shares.map(item => item.genre) ?? [];
  return <div className="community-pulse">
    <p className="muted small pulse-window">{data.label} · this week {span(data.windows.current)} vs. previous week {span(data.windows.previous)}{data.dataset ? ` · dataset ${data.dataset.generatorVersion}, seed ${data.dataset.seed}` : ''}{data.origin === 'REAL' ? ' · complete days only' : ''}</p>
    <div className="stat-grid">
      <article className="stat-card"><span>Members</span><strong>{m.now.toLocaleString()}</strong><small>Membership {change(m.now, m.weekAgo)} · {m.joined} joined, {m.left} left this week</small></article>
      <article className="stat-card"><span>Listeners this week</span><strong>{listening?.current ? listening.current.listeners.toLocaleString() : `<${threshold}`}</strong><small>{listening?.current && listening.previous ? `Listener growth ${change(listening.current.listeners, listening.previous.listeners)} (previous ${listening.previous.listeners})` : `Previous week: fewer than ${threshold}`}</small></article>
      <article className="stat-card"><span>Genre mix moved</span><strong>{listening?.shift == null ? '—' : listening.shift.toFixed(2)}</strong><small>{stayed?.shift == null ? 'Total variation, 0 = same mix' : `Among members who stayed: ${stayed.shift.toFixed(2)}`}</small></article>
    </div>
    {data.suppressed ? <div className="empty-state" role="status"><Icon name="users" size={32} /><h3>Not enough members listening yet.</h3><p>Community Pulse shows listening only when at least {threshold} members{data.origin === 'REAL' ? ' who take part in community suggestions and trends (Profile)' : ''} had counted listens this week, and only listens made while they were members.</p></div> : <>
      <div className="analytics-grid">
        <article className="panel"><h2>Genre mix this week</h2><p className="muted">All members’ listening{stayed?.current ? ' and members who stayed both weeks' : ''} · at most {rules.dailyCap} listens per person, track and day</p>
          <div className="genre-bars">{genres.map(genre => { const all = shareOf(listening!.current, genre)!, kept = shareOf(stayed?.current ?? null, genre); return <div key={genre}>
            <div><span>{genre}</span><strong>{percent(all)}{kept !== null ? ` · stayed ${percent(kept)}` : ''}</strong></div>
            <div className="bar-track"><i style={{ width: `${all * 100}%`, background: GENRE_COLOR[genre] ?? '#9085e9' }} /></div></div>; })}</div>
        </article>
        <article className="panel"><h2>New members or new taste?</h2>
          {stayed?.members == null ? <p className="muted">Fewer than {threshold} members stayed through both weeks, so there is no like-for-like comparison yet.</p> : <>
            <p className="muted">{stayed.members} members were in the community through both weeks.{stayed.current ? ` ${stayed.current.listeners} of this week’s ${listening!.current!.listeners} listeners are among them.` : ''}</p>
            <ul className="reasons">
              {listening?.current && listening.previous && <li>Listeners: {change(listening.current.listeners, listening.previous.listeners)}; members: {change(m.now, m.weekAgo)}.</li>}
              {listening?.shift != null && stayed.shift != null && <li>The genre mix moved {listening.shift.toFixed(2)} for everyone and {stayed.shift.toFixed(2)} for those who stayed.</li>}
              {stayed.current && listening?.current && genres[0] && <li>{genres[0]}: {percent(shareOf(listening.current, genres[0])!)} of everyone’s listening, {percent(shareOf(stayed.current, genres[0]) ?? 0)} among those who stayed.</li>}
            </ul>
            {stayed.hidden === 'complement' && <p className="muted small">Some figures for those who stayed are hidden: the rest of the community was fewer than {threshold} people in that week, and subtracting would describe them.</p>}
          </>}
        </article>
      </div>
      <div className="analytics-grid">
        <section className="panel"><h2>Trending among members</h2><p className="muted">Music Pulse trend score · tracks with {rules.minimumTrendListeners}+ member listeners this week</p>
          {data.trending.length ? <ol className="pulse-list">{data.trending.map(row => <li key={row.track.id}><span>{row.track.title}<small>{row.newEntry ? `new → ${row.U1}` : `${row.U0} → ${row.U1}`} listeners</small></span><strong>{row.score.toFixed(1)}</strong></li>)}</ol> : <p className="muted small">No track has {rules.minimumTrendListeners} or more member listeners this week.</p>}</section>
        <section className="panel"><h2>Most listened</h2><p className="muted">Member listeners this week</p>
          {data.popular.length ? <ol className="pulse-list">{data.popular.map(row => <li key={row.track.id}><span>{row.track.title}<small>{row.track.artist}</small></span><strong>{row.listeners}</strong></li>)}</ol> : <p className="muted small">No track has {threshold} or more member listeners yet.</p>}</section>
      </div>
    </>}
    <p className="muted small">Counts only listens made while someone was a member{data.origin === 'REAL' ? ', from members who take part in community suggestions and trends' : ''}. Every group shown has at least {threshold} people. Community membership says nothing about where members live.</p>
  </div>;
}

/** Music Pulse, synthetic mode: pick a demonstration community. */
export function SyntheticCommunityPulse() {
  const [communities, setCommunities] = useState<{ slug: string; name: string; memberCount: number }[]>([]);
  const [slug, setSlug] = useState('');
  useEffect(() => {
    api<{ communities: { slug: string; name: string; memberCount: number }[] }>('/pulse/communities?origin=SYNTHETIC')
      .then(result => { setCommunities(result.communities); setSlug(current => current || result.communities[0]?.slug || ''); })
      .catch(() => setCommunities([]));
  }, []);
  if (!communities.length) return null;
  return <section className="panel pulse-section community-pulse-section" aria-labelledby="community-pulse-heading">
    <div className="section-title"><div><h2 id="community-pulse-heading">Community Pulse</h2><p>The same analysis within one community’s members, using their membership history</p></div>
      <label className="check-label"><span className="sr-only">Community</span><select className="track-select" value={slug} onChange={event => setSlug(event.target.value)}>{communities.map(item => <option key={item.slug} value={item.slug}>{item.name} · {count(item.memberCount,'member')}</option>)}</select></label></div>
    {slug && <CommunityPulseView origin="SYNTHETIC" slug={slug} />}
  </section>;
}
