import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, type User } from '../lib/api';
import type { Track } from '../lib/catalog';
import { REPORT_REASON_LABEL, initial, personHref, timeAgo, type Ban, type Community, type Member, type Post, type Report } from '../lib/social';
import { CommunityPulseView } from './CommunityPulse';
import { Icon } from './Icon';
import { PostCard } from './PostCard';

const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';
const ROLE_LABEL = { OWNER: 'Owner', MODERATOR: 'Moderator', MEMBER: 'Member' } as const;

// #community/<slug>: one community's posts, members and, for its owner and moderators, moderation.
export function CommunityPage({ slug, user, tracks, signIn, notify }: { slug: string; user: User | null; tracks: Track[]; signIn: () => void; notify: (message: string) => void }) {
  const [community, setCommunity] = useState<Community | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [tab, setTab] = useState<'posts' | 'members' | 'trends' | 'moderation'>('posts');
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion(value => value + 1), []);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setError(null);
    Promise.all([
      api<{ community: Community }>(`/communities/${slug}`),
      api<{ posts: Post[] }>(`/communities/${slug}/posts?limit=20`),
      api<{ members: Member[] }>(`/communities/${slug}/members`),
    ]).then(([detail, page, list]) => {
      if (cancelled) return;
      setCommunity(detail.community); setPosts(page.posts); setHasMore(page.posts.length === 20); setMembers(list.members);
    }).catch(e => { if (!cancelled) setError({ status: e instanceof ApiError ? e.status : 0, message: message(e) }); });
    return () => { cancelled = true; };
  }, [slug, user, version]);

  if (!user) return <div className="empty-state large"><div className="empty-icon"><Icon name="users" size={35} /></div><h1>Sign in to see this community.</h1><button className="primary" onClick={signIn}>Sign in<Icon name="arrow" size={17} /></button></div>;
  if (error) return <div className="empty-state large" role="alert"><h1>{error.status === 404 ? 'This community doesn’t exist.' : 'We couldn’t load this community.'}</h1><p>{error.status === 404 ? 'It may have been deleted, or the address is wrong.' : error.message}</p><div className="hero-row">{error.status !== 404 && <button className="primary" onClick={reload}>Try again</button>}<a className="secondary" href="#communities">All communities</a></div></div>;
  if (!community) return <p className="muted panel-pad">Loading…</p>;

  const role = community.myRole;
  const moderator = role === 'OWNER' || role === 'MODERATOR';
  async function membership() {
    try {
      await api(`/communities/${slug}/membership`, role ? 'DELETE' : 'PUT');
      notify(role ? `You left ${community!.name}.` : `Welcome to ${community!.name}.`);
      reload();
    } catch (e) { notify(message(e)); }
  }
  async function loadMore() {
    const last = posts.at(-1);
    if (!last) return;
    try { const page = await api<{ posts: Post[] }>(`/communities/${slug}/posts?limit=20&before=${last.id}`); setPosts(value => [...value, ...page.posts]); setHasMore(page.posts.length === 20); }
    catch (e) { notify(message(e)); }
  }
  async function deleteCommunity() {
    if (!window.confirm(`Delete ${community!.name} for everyone? Posts, members and history are removed. This can’t be undone.`)) return;
    try { await api(`/communities/${slug}`, 'DELETE'); notify('Community deleted.'); window.location.hash = 'communities'; }
    catch (e) { notify(message(e)); }
  }

  return <>
    <a className="text-button back-link" href="#communities"><Icon name="back" size={16} />All communities</a>
    <div className="community-detail-hero" style={{ backgroundImage: 'linear-gradient(90deg,#17151b 20%,transparent),url(/art/cover-4.svg)' }}>
      <p className="eyebrow">{community.target ? `${community.target.kind === 'ARTIST' ? 'ARTIST' : 'GENRE'} · ${community.target.name.toUpperCase()}` : 'COMMUNITY'}</p>
      <h1>{community.name}</h1>
      <p>{community.description || 'No description yet.'}</p>
      <div className="hero-row">
        {role === 'OWNER'
          ? <span className="joined-button">You own this community</span>
          : <button className={role ? 'secondary' : 'primary'} onClick={membership}><Icon name={role ? 'check' : 'plus'} size={17} />{role ? 'Leave' : 'Join'}</button>}
        <small>{community.memberCount} member{community.memberCount === 1 ? '' : 's'}{community.owner ? <> · started by <a href={personHref(community.owner.username)}>{community.owner.displayName}</a></> : ''}</small>
      </div>
    </div>
    <div className="tab-row" role="tablist" aria-label={community.name}>
      <button role="tab" aria-selected={tab === 'posts'} className={tab === 'posts' ? 'active' : ''} onClick={() => setTab('posts')}>Posts</button>
      <button role="tab" aria-selected={tab === 'members'} className={tab === 'members' ? 'active' : ''} onClick={() => setTab('members')}>Members</button>
      <button role="tab" aria-selected={tab === 'trends'} className={tab === 'trends' ? 'active' : ''} onClick={() => setTab('trends')}>Trends</button>
      {moderator && <button role="tab" aria-selected={tab === 'moderation'} className={tab === 'moderation' ? 'active' : ''} onClick={() => setTab('moderation')}>Moderation</button>}
    </div>
    {tab === 'posts' && <div className="feed">
      {role ? <Composer slug={slug} tracks={tracks} posted={post => setPosts(value => [post, ...value])} notify={notify} /> : <div className="panel join-hint"><p>Join {community.name} to post, comment and react.</p><button className="primary" onClick={membership}><Icon name="plus" size={17} />Join</button></div>}
      {!posts.length && <p className="muted panel-pad">No posts yet. {role ? 'Start the conversation.' : ''}</p>}
      {posts.map(post => <PostCard key={post.id} post={post} canWrite={!!role} canModerate={moderator} notify={notify} changed={next => setPosts(value => value.flatMap(item => item.id !== post.id ? [item] : next ? [next] : []))} />)}
      {hasMore && <button className="secondary load-more" onClick={loadMore}>Show older posts</button>}
    </div>}
    {tab === 'members' && <Members slug={slug} members={members} myRole={role} me={user.username} changed={reload} notify={notify} />}
    {tab === 'trends' && <CommunityPulseView origin="REAL" slug={slug} />}
    {tab === 'moderation' && moderator && <Moderation slug={slug} notify={notify} />}
    {role === 'OWNER' && tab !== 'posts' && <section className="panel danger-zone"><h3>Delete community</h3><p className="muted small">Removes it for everyone, with all posts and membership history. To leave instead, make another member the owner first.</p><button className="secondary danger" onClick={deleteCommunity}>Delete community</button></section>}
  </>;
}

function Composer({ slug, tracks, posted, notify }: { slug: string; tracks: Track[]; posted: (post: Post) => void; notify: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const trackSlug = String(values.get('track') ?? '');
    setBusy(true);
    try {
      const result = await api<{ post: Post }>(`/communities/${slug}/posts`, 'POST', { body: String(values.get('body') ?? ''), ...(trackSlug ? { trackSlug } : {}) });
      posted(result.post); form.reset();
    } catch (e) { notify(message(e)); } finally { setBusy(false); }
  }
  return <form className="panel post-form composer" onSubmit={submit}>
    <label htmlFor="composer-body" className="sr-only">New post</label>
    <textarea id="composer-body" name="body" placeholder="What have you had on repeat lately?" required maxLength={2000} rows={3} />
    <div className="row-actions">
      <label className="track-select"><Icon name="note" size={16} /><span className="sr-only">Link a track</span><select name="track" defaultValue=""><option value="">No track</option>{tracks.filter(track => !track.local).map(track => <option key={track.slug} value={track.slug}>{track.title} · {track.artist}</option>)}</select></label>
      <button className="primary" disabled={busy}>{busy ? 'Posting…' : 'Post'}<Icon name="arrow" size={15} /></button>
    </div>
  </form>;
}

function Members({ slug, members, myRole, me, changed, notify }: { slug: string; members: Member[]; myRole: Community['myRole']; me: string; changed: () => void; notify: (message: string) => void }) {
  const rank = { OWNER: 0, MODERATOR: 1, MEMBER: 2 } as const;
  async function act(label: string, run: () => Promise<unknown>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    try { await run(); notify(label); changed(); } catch (e) { notify(message(e)); }
  }
  return <section className="panel"><h2>Members</h2>
    <ul className="member-list">{members.map(member => {
      const below = myRole && myRole !== 'MEMBER' && rank[member.role] > rank[myRole];
      return <li key={member.username}>
        <a className="avatar" href={personHref(member.username)} aria-hidden="true" tabIndex={-1}>{initial(member)}</a>
        <span><a href={personHref(member.username)}><strong>{member.displayName}</strong></a><small>@{member.username} · joined {timeAgo(member.joinedAt)}</small></span>
        {member.role !== 'MEMBER' && <span className="role-tag">{ROLE_LABEL[member.role]}</span>}
        {member.username !== me && <span className="member-actions">
          {myRole === 'OWNER' && member.role !== 'OWNER' && <button className="text-button" onClick={() => act(member.role === 'MODERATOR' ? 'Moderator role removed.' : 'Made a moderator.', () => api(`/communities/${slug}/members/${member.username}/role`, 'PUT', { role: member.role === 'MODERATOR' ? 'MEMBER' : 'MODERATOR' }))}>{member.role === 'MODERATOR' ? 'Remove moderator' : 'Make moderator'}</button>}
          {myRole === 'OWNER' && member.role !== 'OWNER' && <button className="text-button" onClick={() => act('Ownership transferred. You’re now a moderator.', () => api(`/communities/${slug}/owner/${member.username}`, 'PUT'), `Make ${member.displayName} the owner? You become a moderator.`)}>Make owner</button>}
          {below && <button className="text-button danger" onClick={() => act(`${member.displayName} is banned.`, () => api(`/communities/${slug}/bans/${member.username}`, 'PUT'), `Ban ${member.displayName}? They leave the community and can’t rejoin until the ban is lifted.`)}>Ban</button>}
        </span>}
      </li>;
    })}</ul>
  </section>;
}

function Moderation({ slug, notify }: { slug: string; notify: (message: string) => void }) {
  const [status, setStatus] = useState<'OPEN' | 'RESOLVED'>('OPEN');
  const [reports, setReports] = useState<Report[] | null>(null);
  const [bans, setBans] = useState<Ban[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let cancelled = false;
    Promise.all([api<{ reports: Report[] }>(`/communities/${slug}/reports?status=${status}`), api<{ bans: Ban[] }>(`/communities/${slug}/bans`)])
      .then(([r, b]) => { if (!cancelled) { setReports(r.reports); setBans(b.bans); } })
      .catch(e => { if (!cancelled) notify(message(e)); });
    return () => { cancelled = true; };
  }, [slug, status, version, notify]);
  async function act(run: () => Promise<unknown>, done: string) {
    try { await run(); notify(done); setVersion(value => value + 1); } catch (e) { notify(message(e)); }
  }
  async function ban(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const username = String(new FormData(form).get('username') ?? '').trim().toLowerCase();
    if (!username || !window.confirm(`Ban @${username}? They can’t join until the ban is lifted.`)) return;
    await act(() => api(`/communities/${slug}/bans/${encodeURIComponent(username)}`, 'PUT'), `@${username} is banned.`);
    form.reset();
  }
  return <div className="moderation-grid">
    <section className="panel"><div className="panel-heading"><h2>Reports</h2>
      <div className="segmented"><button className={status === 'OPEN' ? 'active' : ''} onClick={() => setStatus('OPEN')}>Open</button><button className={status === 'RESOLVED' ? 'active' : ''} onClick={() => setStatus('RESOLVED')}>Resolved</button></div></div>
      {reports?.length === 0 && <p className="muted small">{status === 'OPEN' ? 'Nothing to review. 🎉' : 'No resolved reports yet.'}</p>}
      {reports?.map(report => <article key={report.id} className="report">
        <p className="report-meta"><strong>{REPORT_REASON_LABEL[report.reason]}</strong> · {report.target.kind === 'POST' ? 'post' : 'comment'} by <a href={personHref(report.target.author.username)}>{report.target.author.displayName}</a> · reported by <a href={personHref(report.reporter.username)}>{report.reporter.displayName}</a> {timeAgo(report.createdAt)}</p>
        <blockquote>{report.target.deleted ? <em>Already deleted.</em> : report.target.body}</blockquote>
        {report.note && <p className="muted small">“{report.note}”</p>}
        {report.resolution
          ? <p className="muted small">{report.resolution === 'REMOVED' ? 'Removed' : 'Dismissed'}{report.resolvedBy ? ` by ${report.resolvedBy.displayName}` : ''} {report.resolvedAt ? timeAgo(report.resolvedAt) : ''}</p>
          : <div className="row-actions"><button className="secondary" onClick={() => act(() => api(`/reports/${report.id}`, 'PUT', { action: 'DISMISS' }), 'Report dismissed.')}>Keep it</button><button className="secondary danger" onClick={() => act(() => api(`/reports/${report.id}`, 'PUT', { action: 'REMOVE' }), 'Content removed.')}>Remove {report.target.kind === 'POST' ? 'post' : 'comment'}</button></div>}
      </article>)}
    </section>
    <section className="panel"><h2>Bans</h2>
      <form className="comment-form" onSubmit={ban}><input name="username" placeholder="username" required pattern="[A-Za-z0-9_]{3,40}" aria-label="Username to ban" /><button className="secondary danger">Ban</button></form>
      {!bans.length && <p className="muted small">Nobody is banned.</p>}
      <ul className="member-list">{bans.map(item => <li key={item.username}>
        <span className="avatar" aria-hidden="true">{initial(item)}</span>
        <span><strong>{item.displayName}</strong><small>@{item.username} · {timeAgo(item.createdAt)}{item.bannedBy ? ` by ${item.bannedBy.displayName}` : ''}</small></span>
        <button className="text-button" onClick={() => act(() => api(`/communities/${slug}/bans/${item.username}`, 'DELETE'), `Ban on @${item.username} lifted.`)}>Lift ban</button>
      </li>)}</ul>
    </section>
  </div>;
}
