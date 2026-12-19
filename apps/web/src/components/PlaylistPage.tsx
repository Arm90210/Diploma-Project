import { useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type User } from '../lib/api';
import { personHref } from '../lib/social';
import { Icon } from './Icon';

// #playlist/<id>: a shareable playlist page (step 3.3). Anyone with the link can open a public
// playlist, signed in or not; a private one opens only for its owner. Missing, private and
// blocked all look the same ("isn't available"), so the link reveals nothing.
type SharedTrack = { id: string; slug: string; title: string };
type SharedPlaylist = { id: string; title: string; isPublic: boolean; mine: boolean; owner: { username: string; displayName: string }; tracks: SharedTrack[] };

export const playlistHref = (id: string) => `#playlist/${encodeURIComponent(id)}`;
export const playlistUrl = (id: string) => `${window.location.origin}${window.location.pathname}${playlistHref(id)}`;

export async function copyPlaylistLink(id: string, notify: (message: string) => void) {
  try { await navigator.clipboard.writeText(playlistUrl(id)); notify('Link copied. Anyone with it can open this playlist while it’s public.'); }
  catch { notify(`Copy this link: ${playlistUrl(id)}`); }
}

export function PlaylistPage({ id, user, renderTracks, play, notify }: {
  id: string; user: User | null;
  renderTracks: (ids: string[]) => ReactNode;
  play: (slugs: string[]) => void;
  notify: (message: string) => void;
}) {
  const [playlist, setPlaylist] = useState<SharedPlaylist | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setPlaylist(null); setError(null);
    api<{ playlist: SharedPlaylist }>(`/playlists/${encodeURIComponent(id)}`)
      .then(result => { if (!cancelled) setPlaylist(result.playlist); })
      .catch(failure => { if (!cancelled) setError({ status: failure instanceof ApiError ? failure.status : 0, message: failure instanceof Error ? failure.message : 'Try again.' }); });
    return () => { cancelled = true; };
  }, [id, user?.id, attempt]);

  if (error) {
    const gone = error.status === 404 || error.status === 400;
    return <div className="empty-state large" role={gone ? 'status' : 'alert'}><div className="empty-icon"><Icon name="note" size={35} /></div>
      <h1>{gone ? 'This playlist isn’t available.' : 'We couldn’t load this playlist.'}</h1>
      <p>{gone ? 'It may be private, deleted, or the link may be incomplete.' : error.message}</p>
      {!gone && <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Try again <Icon name="arrow" size={16} /></button>}</div>;
  }
  if (!playlist) return <p className="muted small" role="status">Opening the playlist…</p>;
  const count = playlist.tracks.length;
  return <>
    <div className="playlist-hero">
      <div className="playlist-page-cover"><Icon name="note" size={46} /></div>
      <div>
        <p className="eyebrow">{playlist.isPublic ? 'PUBLIC PLAYLIST' : 'PRIVATE PLAYLIST · ONLY YOU CAN SEE IT'}</p>
        <h1>{playlist.title}</h1>
        <p>By <a href={personHref(playlist.owner.username)}>{playlist.owner.displayName}</a> <span>·</span> {count} {count === 1 ? 'track' : 'tracks'}</p>
        <div className="playlist-actions">
          <button className="primary" disabled={!count} onClick={() => play(playlist.tracks.map(track => track.slug))}><Icon name="play" size={16} />Play</button>
          {playlist.isPublic && <button className="secondary" onClick={() => void copyPlaylistLink(playlist.id, notify)}>Copy link</button>}
          {playlist.mine && <a className="text-button" href="#library">Edit in your library <Icon name="arrow" size={15} /></a>}
        </div>
      </div>
    </div>
    {!playlist.isPublic && <p className="notice">Make it public in your library to share it. The link stays the same.</p>}
    {count ? renderTracks(playlist.tracks.map(track => track.id)) : <div className="empty-state"><h3>No tracks yet.</h3></div>}
  </>;
}
