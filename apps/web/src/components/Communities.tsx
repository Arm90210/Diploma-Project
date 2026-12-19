import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, type User } from '../lib/api';
import { communityHref, personHref, slugify, suggestionReasons, timeAgo, trackHref, type Community, type FeedEntry, type FeedPage, type Post, type Suggestions } from '../lib/social';
import { Icon } from './Icon';
import { Stars } from './TrackReviews';
import { Modal } from './Modal';
import { PostCard } from './PostCard';

type Load<T> = { status: 'loading' | 'ready' | 'error'; data: T; message: string };
const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';
const TYPE_LABEL = { USER: 'Community', ARTIST: 'Artist fans', GENRE: 'Genre' } as const;

// #communities: your feed and the list of real communities. Everything here needs an account.
export function Communities({ user, signIn, notify }: { user: User | null; signIn: () => void; notify: (message: string) => void }) {
  const [tab, setTab] = useState<'feed' | 'explore'>('feed');
  if (!user) return <>
    <Heading />
    <div className="empty-state large"><div className="empty-icon"><Icon name="users" size={35} /></div><p className="eyebrow">A LITTLE LESS SCROLLING. A LITTLE MORE BELONGING.</p><h1>Different tastes. One shared love.</h1><p>Sign in to join communities, follow people and talk about the music you love.</p><button className="primary" onClick={signIn}>Sign in<Icon name="arrow" size={17} /></button></div>
  </>;
  return <>
    <Heading />
    <div className="tab-row" role="tablist" aria-label="Communities">
      <button role="tab" aria-selected={tab === 'feed'} className={tab === 'feed' ? 'active' : ''} onClick={() => setTab('feed')}>Your feed</button>
      <button role="tab" aria-selected={tab === 'explore'} className={tab === 'explore' ? 'active' : ''} onClick={() => setTab('explore')}>Explore communities</button>
    </div>
    {tab === 'feed' ? <Feed notify={notify} explore={() => setTab('explore')} /> : <Explore notify={notify} />}
  </>;
}

function Heading() {
  return <div className="page-heading"><div><p className="eyebrow">SAME WAVELENGTH. NEW CONNECTIONS.</p><h1>Find your people<span>.</span></h1><p className="muted">There’s more to discovering music than an algorithm.</p></div></div>;
}

// The activity feed (GET /api/feed), or one person's activity when username is given.
export function Feed({ username, notify, explore }: { username?: string; notify: (message: string) => void; explore?: () => void }) {
  const [state, setState] = useState<Load<FeedEntry[]>>({ status: 'loading', data: [], message: '' });
  const [next, setNext] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const path = useCallback((before: string | null) => `/feed?limit=20${username ? `&user=${encodeURIComponent(username)}` : ''}${before ? `&before=${encodeURIComponent(before)}` : ''}`, [username]);
  const load = useCallback(() => {
    let cancelled = false;
    setState(value => ({ ...value, status: 'loading' }));
    api<FeedPage>(path(null))
      .then(page => { if (!cancelled) { setState({ status: 'ready', data: page.entries, message: '' }); setNext(page.next); } })
      .catch(error => { if (!cancelled) setState({ status: 'error', data: [], message: message(error) }); });
    return () => { cancelled = true; };
  }, [path]);
  useEffect(load, [load]);
  async function loadMore() {
    if (!next) return;
    setMore(true);
    try { const page = await api<FeedPage>(path(next)); setState(value => ({ ...value, data: [...value.data, ...page.entries] })); setNext(page.next); }
    catch (error) { notify(message(error)); } finally { setMore(false); }
  }
  const replace = (key: string, post: Post | null) => setState(value => ({ ...value, data: value.data.flatMap(entry => entry.key !== key ? [entry] : post ? [{ ...entry, post } as FeedEntry] : []) }));

  if (state.status === 'loading' && !state.data.length) return <p className="muted panel-pad">Loading…</p>;
  if (state.status === 'error') return <div className="panel"><p className="error-message" role="alert">{state.message}</p><button className="secondary" onClick={load}>Try again</button></div>;
  if (!state.data.length) return username
    ? <p className="muted panel-pad">Nothing shared yet.</p>
    : <div className="empty-state"><div className="empty-icon"><Icon name="users" size={30} /></div><h2>Your feed is quiet.</h2><p>Join a community or follow people to see their posts here. Friends who choose to share their likes, and public reviews by people you follow, show up too.</p>{explore && <button className="primary" onClick={explore}>Explore communities<Icon name="arrow" size={17} /></button>}</div>;
  return <div className="feed">
    {state.data.map(entry => entry.kind === 'POST'
      // Community membership decides writing; the post page itself re-checks it.
      ? <PostCard key={entry.key} post={entry.post} canWrite canModerate={false} showCommunity changed={post => replace(entry.key, post)} notify={notify} />
      : entry.kind === 'REVIEW'
      ? <article key={entry.key} className="social-post like-entry review-entry"><Icon name="note" size={17} /><div><p><a href={personHref(entry.person.username)}><strong>{entry.person.displayName}</strong></a> rated <a href={trackHref(entry.track.slug)}><strong>{entry.track.title}</strong></a> by {entry.track.artist} <Stars rating={entry.rating} size={13} /></p>{entry.body && <blockquote>{entry.body}</blockquote>}</div><small>{timeAgo(entry.at)}</small></article>
      : <article key={entry.key} className="social-post like-entry"><Icon name="heart" size={17} /><p><a href={personHref(entry.person.username)}><strong>{entry.person.displayName}</strong></a> liked <a href={trackHref(entry.track.slug)}><strong>{entry.track.title}</strong></a> by {entry.track.artist}</p><small>{timeAgo(entry.at)}</small></article>)}
    {next && <button className="secondary load-more" onClick={loadMore} disabled={more}>{more ? 'Loading…' : 'Show more'}</button>}
  </div>;
}

function Explore({ notify }: { notify: (message: string) => void }) {
  const [query, setQuery] = useState('');
  const [mine, setMine] = useState(false);
  const [state, setState] = useState<Load<Community[]>>({ status: 'loading', data: [], message: '' });
  const [creating, setCreating] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ limit: '50' });
      if (query.trim()) params.set('q', query.trim());
      if (mine) params.set('mine', 'true');
      api<{ communities: Community[] }>(`/communities?${params}`)
        .then(result => { if (!cancelled) setState({ status: 'ready', data: result.communities, message: '' }); })
        .catch(error => { if (!cancelled) setState({ status: 'error', data: [], message: message(error) }); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, mine, attempt]);
  async function toggle(community: Community) {
    try {
      await api(`/communities/${community.slug}/membership`, community.myRole ? 'DELETE' : 'PUT');
      notify(community.myRole ? `You left ${community.name}.` : `Welcome to ${community.name}.`);
      setAttempt(value => value + 1);
    } catch (error) { notify(message(error)); }
  }
  return <>
    {!query.trim() && !mine && <Suggested attempt={attempt} join={toggle} />}
    <div className="explore-bar">
      <label className="search-box inline-search"><Icon name="search" size={17} /><input aria-label="Search communities" placeholder="Search communities" value={query} onChange={event => setQuery(event.target.value)} maxLength={80} /></label>
      <label className="check-label"><input type="checkbox" checked={mine} onChange={event => setMine(event.target.checked)} />Only mine</label>
      <button className="primary" onClick={() => setCreating(true)}><Icon name="plus" size={17} />New community</button>
    </div>
    {state.status === 'error' && <div className="panel"><p className="error-message" role="alert">{state.message}</p><button className="secondary" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>}
    {state.status === 'ready' && !state.data.length && <div className="empty-state"><h2>{query || mine ? 'No communities match.' : 'No communities yet.'}</h2><p>Start one for your kind of music.</p></div>}
    <div className="community-grid">{state.data.map((community, index) => <article className="community-card" key={community.slug}>
      <a className="community-cover" href={communityHref(community.slug)} style={{ backgroundImage: `url(/art/cover-${index % 8}.svg)` }} aria-label={`Open ${community.name}`}><span>{community.target?.name ?? TYPE_LABEL[community.type]}</span><Icon name="arrow" size={23} /></a>
      <div className="community-card-body"><h2><a href={communityHref(community.slug)}>{community.name}</a></h2><p>{community.description || 'No description yet.'}</p>
        <div className="community-card-bottom"><span>{community.memberCount} member{community.memberCount === 1 ? '' : 's'}{community.myRole && community.myRole !== 'MEMBER' ? ` · you’re ${community.myRole === 'OWNER' ? 'the owner' : 'a moderator'}` : ''}</span>
          {community.myRole === 'OWNER' ? <span className="joined-button">Owner</span> : <button className={community.myRole ? 'joined-button' : 'join-button'} onClick={() => toggle(community)}>{community.myRole ? 'Joined' : 'Join'}<Icon name={community.myRole ? 'check' : 'plus'} size={14} /></button>}</div></div>
    </article>)}</div>
    {creating && <CreateCommunity close={() => setCreating(false)} notify={notify} />}
  </>;
}

// Community suggestions (step 6b.2): a match score from your taste, the members' taste and your
// friends, with labelled fallbacks. The percentage ranks communities; it is not a probability.
function Suggested({ attempt, join }: { attempt: number; join: (community: Community) => void }) {
  const [state, setState] = useState<Load<Suggestions | null>>({ status: 'loading', data: null, message: '' });
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    let cancelled = false;
    api<Suggestions>('/discovery/communities?limit=6')
      .then(result => { if (!cancelled) setState({ status: 'ready', data: result, message: '' }); })
      .catch(error => { if (!cancelled) setState({ status: 'error', data: null, message: message(error) }); });
    return () => { cancelled = true; };
  }, [attempt, retries]);
  if (state.status === 'error') return <section className="panel suggestions"><div role="alert"><p className="muted small">Suggestions didn’t load. {state.message}</p><button className="text-button" onClick={() => setRetries(value => value + 1)}>Try again <Icon name="arrow" size={15} /></button></div></section>;
  if (state.status === 'loading' || !state.data?.suggestions.length) return null;
  const { suggestions, discoverable, rules } = state.data;
  return <section className="suggestions" aria-labelledby="suggested-heading">
    <div className="panel-heading"><div><p className="eyebrow">SUGGESTED FOR YOU</p><h2 id="suggested-heading">Communities that fit your listening</h2></div></div>
    <ul className="suggestion-list">{suggestions.map(item => <li key={item.community.slug} className="suggestion">
      <div className="suggestion-score" aria-label={item.score === null ? 'Popular' : `${Math.round(item.score * 100)} match`}>{item.score === null ? <Icon name="users" size={18} /> : <><strong>{Math.round(item.score * 100)}</strong><small>match</small></>}</div>
      <div className="suggestion-body">
        <h3><a href={communityHref(item.community.slug)}>{item.community.name}</a></h3>
        <p className="muted small">{item.community.memberCount} member{item.community.memberCount === 1 ? '' : 's'}{item.basis !== 'match' ? ` · ${item.basis === 'metadata' ? 'based on its description' : 'popular'}` : ''}</p>
        <ul className="reasons">{suggestionReasons(item).map(reason => <li key={reason}>{reason}</li>)}</ul>
      </div>
      <button className="join-button" onClick={() => join(item.community)}>Join</button>
    </li>)}</ul>
    <p className="muted small">Match = {Math.round(rules.weights.similarity * 100)}% genre mix, {Math.round(rules.weights.artists * 100)}% artists, {Math.round(rules.weights.friends * 100)}% friends, over what is known; from the last {rules.historyDays} days of listening and only communities with {rules.minimumMembers}+ members who take part. It ranks communities and is not a probability.{!discoverable && <> <a href="#profile">Take part in suggestions and trends</a> to help others find theirs.</>}</p>
  </section>;
}

function CreateCommunity({ close, notify }: { close: () => void; notify: (message: string) => void }) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const result = await api<{ community: Community }>('/communities', 'POST', { slug, name, description: String(values.get('description') ?? ''), type: 'USER' });
      notify(`${result.community.name} is ready.`);
      window.location.hash = communityHref(result.community.slug).slice(1);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <Modal title="New community" close={close}>
    <p className="eyebrow">START SOMETHING</p><h2>A home for your kind of music.</h2>
    <form className="form-stack" onSubmit={submit}>
      <label>Name<input value={name} onChange={event => { setName(event.target.value); if (!slugEdited) setSlug(slugify(event.target.value)); }} required maxLength={80} placeholder="Jazz in Yerevan" data-autofocus /></label>
      <label>Address<input value={slug} onChange={event => { setSlug(event.target.value.toLowerCase()); setSlugEdited(true); }} required minLength={3} maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" /><small>3–60 lower-case letters, numbers and single hyphens. It can’t be changed later.</small></label>
      <label>Description (optional)<textarea name="description" maxLength={500} rows={3} placeholder="What brings people here?" /></label>
      {error && <p className="error-message" role="alert">{error}</p>}
      <button className="primary wide" disabled={busy}>{busy ? 'Creating…' : 'Create community'}<Icon name="arrow" size={17} /></button>
    </form>
  </Modal>;
}
