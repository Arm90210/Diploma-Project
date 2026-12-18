import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type User } from '../lib/api';
import { formatTime, fromApiTrack, type ApiTrack } from '../lib/catalog';
import { trackHref } from '../lib/social';
import { Icon } from './Icon';

// Step 2b.1: publish your own tracks. The server decides what a file really is (from its bytes),
// so the checks here only save a wasted upload; every message the server sends is shown as is.
type Uploaded = { track: ApiTrack; audio: { format: string; bytes: number }; cover: { format: string } | null; rightsStatement: string; declaredAt: string };
const DECLARATION = { version: '1', text: 'I made this recording, or I hold all the rights needed to share it publicly on MusicSphere, and I have the right to use the cover image.' };
const AUDIO_MAX = 60 * 1024 * 1024, COVER_MAX = 5 * 1024 * 1024;
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** POST with upload progress (fetch cannot report it). Resolves with the parsed body or rejects with ApiError. */
function send(form: FormData, progress: (share: number) => void): Promise<{ upload: Uploaded }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', '/api/uploads/tracks');
    request.withCredentials = true;
    request.responseType = 'json';
    request.upload.onprogress = event => { if (event.lengthComputable) progress(event.loaded / event.total); };
    request.onload = () => {
      const body = request.response as { upload?: Uploaded; error?: { message?: string } } | null;
      if (request.status === 201 && body?.upload) resolve({ upload: body.upload });
      else reject(new ApiError(body?.error?.message ?? (request.status === 413 ? 'The upload is too large.' : 'The upload didn’t go through. Please try again.'), request.status));
    };
    request.onerror = () => reject(new ApiError('We couldn’t reach the server. Check your connection and try again.', 0));
    request.send(form);
  });
}

export function UploadTracks({ user, signIn, notify, catalogChanged }: { user: User | null; signIn: () => void; notify: (message: string) => void; catalogChanged: () => void }) {
  const [genres, setGenres] = useState<string[]>([]);
  const [uploads, setUploads] = useState<Uploaded[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [version, setVersion] = useState(0);
  const [audio, setAudio] = useState<File | null>(null);
  const [cover, setCover] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState(user?.displayName ?? '');
  const [chosen, setChosen] = useState<string[]>([]);
  const [rights, setRights] = useState(false);
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setLoadError(false);
    api<{ genres: string[]; uploads: Uploaded[] }>('/uploads/tracks')
      .then(result => { if (!cancelled) { setGenres(result.genres); setUploads(result.uploads); } })
      .catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [user?.id, version]);
  useEffect(() => { setArtist(value => value || user?.displayName || ''); }, [user?.displayName]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  if (!user) return <section className="panel upload-signin"><Icon name="upload" size={30} /><div><h2>Publish your own tracks</h2><p className="muted">Sign in to upload music you made or have the rights to share. It joins the catalog for everyone to find and play.</p></div><button className="primary" onClick={signIn}>Sign in to upload<Icon name="arrow" size={16} /></button></section>;

  function chooseAudio(file: File | null) {
    setError('');
    if (file && file.size > AUDIO_MAX) { setError('Audio files can be up to 60 MB.'); setAudio(null); return; }
    if (file && !/\.(wav|mp3|flac)$/i.test(file.name)) { setError('Choose a WAV, MP3 or FLAC file.'); setAudio(null); return; }
    setAudio(file);
    if (file && !title) setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 200));
  }
  function chooseCover(file: File | null) {
    setError('');
    if (file && file.size > COVER_MAX) { setError('Cover images can be up to 5 MB.'); return; }
    if (file && !/\.(png|jpe?g|webp)$/i.test(file.name)) { setError('Choose a PNG, JPEG or WebP cover.'); return; }
    setCover(file);
    setPreview(file ? URL.createObjectURL(file) : '');
  }
  const toggleGenre = (name: string) => setChosen(value => value.includes(name) ? value.filter(item => item !== name) : value.length >= 3 ? value : [...value, name]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!audio || !rights || !chosen.length || !title.trim() || !artist.trim()) return;
    const form = new FormData();
    form.append('title', title.trim());
    form.append('artist', artist.trim());
    for (const genre of chosen) form.append('genres', genre);
    form.append('rights', DECLARATION.version);
    if (note.trim()) form.append('rightsNote', note.trim());
    form.append('audio', audio);
    if (cover) form.append('cover', cover);
    setProgress(0);
    try {
      const { upload } = await send(form, setProgress);
      notify(`“${upload.track.title}” is uploaded and in the catalog.`);
      formRef.current?.reset();
      setAudio(null); setCover(null); setPreview(''); setTitle(''); setChosen([]); setRights(false); setNote('');
      setVersion(value => value + 1);
      catalogChanged();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The upload didn’t go through.'); }
    finally { setProgress(null); }
  }
  async function remove(item: Uploaded) {
    if (!window.confirm(`Delete “${item.track.title}”? It leaves the catalog, and its likes, playlist entries, listens and reviews are removed too. This can’t be undone.`)) return;
    try { await api(`/uploads/tracks/${item.track.id}`, 'DELETE'); notify(`“${item.track.title}” is deleted.`); setVersion(value => value + 1); catalogChanged(); }
    catch (failure) { notify(failure instanceof Error ? failure.message : 'Couldn’t delete the track.'); }
  }

  const busy = progress !== null;
  const ready = !!audio && rights && chosen.length > 0 && !!title.trim() && !!artist.trim() && !busy;
  return <>
    <div className="upload-layout">
      <form ref={formRef} className="panel upload-panel form-stack" onSubmit={submit} aria-busy={busy}>
        <div className="upload-files">
          <label className="file-drop"><span className="empty-icon"><Icon name="upload" size={30} /></span>
            <strong>{audio ? audio.name : 'Choose your track'}</strong>
            <span>{audio ? megabytes(audio.size) : 'WAV, MP3 or FLAC · 5 seconds to 20 minutes · up to 60 MB'}</span>
            <input type="file" accept=".wav,.mp3,.flac,audio/wav,audio/x-wav,audio/mpeg,audio/flac" aria-label="Choose an audio file" disabled={busy} onChange={event => chooseAudio(event.target.files?.[0] ?? null)} />
          </label>
          <label className="file-drop cover-drop">{preview ? <img src={preview} alt="Cover preview" /> : <span className="empty-icon"><Icon name="note" size={26} /></span>}
            <strong>{cover ? 'Change cover' : 'Cover (optional)'}</strong>
            <span>PNG, JPEG or WebP · at least 200 × 200 · up to 5 MB</span>
            <input type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" aria-label="Choose a cover image" disabled={busy} onChange={event => chooseCover(event.target.files?.[0] ?? null)} />
          </label>
        </div>
        <label>Title<input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} required disabled={busy} /></label>
        <label>Artist<input value={artist} onChange={event => setArtist(event.target.value)} maxLength={150} required disabled={busy} /></label>
        <fieldset className="genre-picker" disabled={busy}><legend>Genres <small>(one to three)</small></legend>
          {genres.map(name => <label key={name} className={chosen.includes(name) ? 'on' : ''}><input type="checkbox" checked={chosen.includes(name)} onChange={() => toggleGenre(name)} disabled={!chosen.includes(name) && chosen.length >= 3} />{name}</label>)}
        </fieldset>
        <label>Source or licence <small className="muted">(optional)</small><input value={note} onChange={event => setNote(event.target.value)} maxLength={300} placeholder="For example: my own recording, or CC BY 4.0 by …" disabled={busy} /></label>
        <label className="checkbox-label"><input type="checkbox" checked={rights} onChange={event => setRights(event.target.checked)} required disabled={busy} />{DECLARATION.text}</label>
        {error && <p className="error-message" role="alert">{error}</p>}
        {busy && <div className="upload-progress" role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress! * 100)}><b style={{ width: `${Math.round(progress! * 100)}%` }} /><span>{progress! < 1 ? `Uploading… ${Math.round(progress! * 100)}%` : 'Checking the file…'}</span></div>}
        <button className="primary" disabled={!ready}><Icon name="upload" size={17} />{busy ? 'Uploading…' : 'Upload to MusicSphere'}</button>
      </form>
      <aside className="panel upload-info"><Icon name="headphones" size={36} /><h2>Your track,<br />for everyone.</h2>
        <p>Uploaded tracks join the public catalog: anyone can find, play and seek them, and they count in listening statistics like every other track.</p>
        <p>We check every file from its contents, store it under a generated name, and remove hidden details such as location data from covers. Your declaration is saved with the track.</p></aside>
    </div>
    <section className="my-uploads"><div className="section-title"><div><h2>Your uploads</h2><p>{uploads ? `${uploads.length} ${uploads.length === 1 ? 'track' : 'tracks'}` : loadError ? '' : 'Loading…'}</p></div></div>
      {loadError ? <p className="error-message" role="alert">Your uploads couldn’t be loaded. <button className="text-button" onClick={() => setVersion(value => value + 1)}>Try again</button></p>
        : uploads && !uploads.length ? <p className="muted small">Nothing yet. Your first upload will appear here.</p>
        : uploads && <ul className="upload-list">{uploads.map(item => { const track = fromApiTrack(item.track); return <li key={track.id}>
          <img src={track.cover} alt="" />
          <div><a href={trackHref(track.slug)}><strong>{track.title}</strong></a><span>{track.artist} · {track.genres.join(', ')} · {formatTime(track.duration)}</span><small>{item.audio.format.toUpperCase()} · {megabytes(item.audio.bytes)} · declared {new Date(item.declaredAt).toLocaleDateString()}</small></div>
          <button className="text-button" onClick={() => void remove(item)}>Delete<Icon name="close" size={13} /></button>
        </li>; })}</ul>}
    </section>
  </>;
}
