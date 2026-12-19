import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type User } from '../lib/api';
import { personHref, type Person, type PublicProfile, type SocialOverview, type Settings } from '../lib/social';
import { Feed } from './Communities';
import { Icon } from './Icon';
import { playlistHref } from './PlaylistPage';

const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';

// #user/<username>: someone's public profile, follow/block, and the activity they share.
export function PersonPage({ username, user, signIn, notify }: { username: string; user: User | null; signIn: () => void; notify: (message: string) => void }) {
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setError(null);
    api<{ profile: PublicProfile }>(`/social/users/${encodeURIComponent(username)}`)
      .then(result => { if (!cancelled) setProfile(result.profile); })
      .catch(e => { if (!cancelled) setError({ status: e instanceof ApiError ? e.status : 0, message: message(e) }); });
    return () => { cancelled = true; };
  }, [username, user, version]);

  if (!user) return <div className="empty-state large"><div className="empty-icon"><Icon name="user" size={35} /></div><h1>Sign in to see profiles.</h1><button className="primary" onClick={signIn}>Sign in<Icon name="arrow" size={17} /></button></div>;
  // A person who blocked you looks the same as one who doesn't exist (the API returns 404 for both).
  if (error) return <div className="empty-state large" role="alert"><h1>{error.status === 404 || error.status === 400 ? 'This profile isn’t available.' : 'We couldn’t load this profile.'}</h1><p>{error.status === 404 || error.status === 400 ? 'The account may not exist.' : error.message}</p><div className="hero-row">{error.status !== 404 && error.status !== 400 && <button className="primary" onClick={() => setVersion(value => value + 1)}>Try again</button>}<a className="secondary" href="#communities">Back to communities</a></div></div>;
  if (!profile) return <p className="muted panel-pad">Loading…</p>;
  const r = profile.relationship;
  async function act(method: 'PUT' | 'DELETE', kind: 'follows' | 'blocks', done: string, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    try { await api(`/social/${kind}/${profile!.username}`, method); notify(done); setVersion(value => value + 1); }
    catch (e) { notify(message(e)); }
  }
  return <>
    <div className="profile-hero"><div className="profile-avatar">{profile.displayName.slice(0, 1).toUpperCase()}</div><div>
      <p className="eyebrow">{r.self ? 'THIS IS YOU' : r.friends ? 'FRIENDS · YOU FOLLOW EACH OTHER' : r.followedBy ? 'FOLLOWS YOU' : 'MUSICSPHERE MEMBER'}</p>
      <h1>{profile.displayName}</h1>
      <p>@{profile.username} <span>·</span> {profile.followerCount} follower{profile.followerCount === 1 ? '' : 's'} <span>·</span> {profile.followingCount} following <span>·</span> joined {new Date(profile.joinedAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>
      {r.self ? <a className="secondary" href="#profile">Edit your profile</a> : <div className="hero-row">
        {!r.blocking && <button className={r.following ? 'secondary' : 'primary'} onClick={() => act(r.following ? 'DELETE' : 'PUT', 'follows', r.following ? `You unfollowed ${profile.displayName}.` : `You follow ${profile.displayName}.`)}><Icon name={r.following ? 'check' : 'plus'} size={16} />{r.following ? 'Following' : 'Follow'}</button>}
        <button className="text-button danger" onClick={() => r.blocking
          ? act('DELETE', 'blocks', `${profile.displayName} is unblocked. Follows aren’t restored.`)
          : act('PUT', 'blocks', `${profile.displayName} is blocked.`, `Block ${profile.displayName}? You stop following each other and won’t see each other’s posts.`)}>{r.blocking ? 'Unblock' : 'Block'}</button>
      </div>}
    </div></div>
    {!r.blocking && profile.playlists.length > 0 && <><h2 className="section-heading">Public playlists</h2><div className="profile-playlists">{profile.playlists.map(list => <a key={list.id} className="library-tile" href={playlistHref(list.id)}><Icon name="note" size={28} /><div><h2>{list.title}</h2><span>{list.trackCount} {list.trackCount === 1 ? 'track' : 'tracks'}</span></div><Icon name="chevron" size={18} /></a>)}</div></>}
    {r.blocking ? <p className="muted panel-pad">You blocked this person, so their activity is hidden.</p> : <><h2 className="section-heading">Recent activity</h2><Feed username={profile.username} notify={notify} /></>}
  </>;
}

// Your own profile: who you follow, who follows you, blocks, and your sharing settings.
export function ProfileSocial({ notify }: { notify: (message: string) => void }) {
  const [overview, setOverview] = useState<SocialOverview | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [failed, setFailed] = useState('');
  const load = useCallback(() => {
    setFailed('');
    Promise.all([api<{ social: SocialOverview }>('/social/me'), api<{ settings: Settings }>('/social/settings')])
      .then(([o, s]) => { setOverview(o.social); setSettings(s.settings); })
      .catch(e => setFailed(message(e)));
  }, []);
  useEffect(load, [load]);
  async function toggle(key: keyof Settings, value: boolean) {
    const before = settings;
    setSettings(current => current && { ...current, [key]: value });
    try {
      setSettings((await api<{ settings: Settings }>('/social/settings', 'PUT', { [key]: value })).settings);
      notify(key === 'shareLikes' ? (value ? 'Your likes are now shared with followers.' : 'Your likes are private again.') : (value ? 'Your taste now counts in community suggestions and trends.' : 'Your taste no longer counts in community suggestions and trends.'));
    } catch (e) { setSettings(before); notify(message(e)); }
  }
  const list = (people: Person[], empty: string) => people.length
    ? <ul className="people-chips">{people.map(person => <li key={person.username}><a href={personHref(person.username)}>{person.displayName}<small>@{person.username}</small></a></li>)}</ul>
    : <p className="muted small">{empty}</p>;
  const retryNotice = <div role="alert"><p className="muted small">Your people and sharing settings didn’t load. {failed}</p><button className="text-button" onClick={load}>Try again <Icon name="arrow" size={15} /></button></div>;
  return <div className="profile-grid">
    <section className="panel"><p className="eyebrow">YOUR PEOPLE</p><h2>Friends are mutual follows.</h2>
      {overview ? <>
        <h3>Friends · {overview.friends.length}</h3>{list(overview.friends, 'Follow someone who follows you back and you’re friends.')}
        <h3>Following · {overview.following.length}</h3>{list(overview.following, 'Find people in communities and follow them.')}
        <h3>Followers · {overview.followers.length}</h3>{list(overview.followers, 'Nobody yet.')}
        {overview.blocked.length > 0 && <><h3>Blocked · {overview.blocked.length}</h3>{list(overview.blocked, '')}</>}
      </> : failed ? retryNotice : <p className="muted small" role="status">Loading…</p>}
    </section>
    <section className="panel"><p className="eyebrow">SHARING</p><h2>You decide what others see.</h2>
      <label className="switch-row"><input type="checkbox" role="switch" checked={!!settings?.shareLikes} disabled={!settings} onChange={event => toggle('shareLikes', event.target.checked)} /><span><strong>Share my likes</strong><small>Tracks you like appear in your followers’ feeds and on your profile. Off by default.</small></span></label>
      <label className="switch-row"><input type="checkbox" role="switch" checked={!!settings?.discoverable} disabled={!settings} onChange={event => toggle('discoverable', event.target.checked)} /><span><strong>Take part in community suggestions and trends</strong><small>Your genre and artist mix, your memberships and (in communities you belong to) your listening count, anonymously, in community suggestions and Community Pulse; your friends can see “some of your friends are here”. Only groups of 10 or more are shown. Off by default; your own suggestions work either way.</small></span></label>
      <p className="muted small">Your posts in public communities are visible to everyone signed in. Listening history is never shared.</p>
    </section>
  </div>;
}
