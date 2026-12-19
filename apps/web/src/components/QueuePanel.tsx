import { formatTime } from '../lib/catalog';
import { currentEntry, earlier, upcoming, type QueueEntry } from '../lib/queue';
import { SHORTCUTS } from '../lib/shortcuts';
import type { PlayerState } from '../lib/usePlayer';
import { Icon } from './Icon';

// The queue drawer (step 2b.4): what is playing, what plays next in the order it will play
// (shuffle included), and what already played; Previous walks back through that list.
export function QueuePanel({ p, close }: { p: PlayerState; close: () => void }) {
  const now = currentEntry(p.queue);
  const next = upcoming(p.queue);
  const before = earlier(p.queue);
  const row = (item: QueueEntry, controls: 'next' | 'earlier', index = 0) => <li className="queue-track" key={item.key}>
    <button onClick={() => p.playEntry(item.key)} aria-label={`Play ${item.track.title} by ${item.track.artist}`}><img src={item.track.cover} alt=""/><span><strong>{item.track.title}</strong><small>{item.track.local ? 'Local audio' : item.track.artist} · {formatTime(item.track.duration)}</small></span></button>
    {controls === 'next' && <span className="queue-controls">
      <button className="icon-button" onClick={() => p.moveEntry(item.key, -1)} disabled={index === 0} aria-label={`Move ${item.track.title} up`}><Icon name="up" size={15}/></button>
      <button className="icon-button" onClick={() => p.moveEntry(item.key, 1)} disabled={index === next.length - 1} aria-label={`Move ${item.track.title} down`}><Icon name="down" size={15}/></button>
      <button className="icon-button" onClick={() => p.removeEntry(item.key)} aria-label={`Remove ${item.track.title} from queue`}><Icon name="close" size={15}/></button>
    </span>}
    {controls === 'earlier' && <button className="icon-button" onClick={() => p.removeEntry(item.key)} aria-label={`Remove ${item.track.title} from queue`}><Icon name="close" size={15}/></button>}
  </li>;
  return <aside className="queue-drawer" aria-label="Playback queue">
    <div className="section-title"><div><p className="eyebrow">KEEP IT GOING</p><h2>Your queue</h2></div><button className="icon-button" onClick={close} aria-label="Close queue"><Icon name="close"/></button></div>
    {/* On phones the player bar has no room for these, so the drawer carries them. */}
    <div className="queue-modes"><button className={`secondary ${p.shuffle ? 'selected' : ''}`} onClick={() => p.setShuffle(!p.shuffle)} aria-pressed={p.shuffle}><Icon name="shuffle" size={15}/>Shuffle</button><button className={`secondary ${p.repeat !== 'off' ? 'selected' : ''}`} onClick={p.cycleRepeat}><Icon name="repeat" size={15}/>{p.repeat === 'off' ? 'Repeat off' : p.repeat === 'all' ? 'Repeat queue' : 'Repeat track'}</button></div>
    <h3 className="queue-heading">Now playing</h3>
    {now ? <div className="queue-track current"><span className="queue-now"><img src={now.track.cover} alt=""/><span><strong>{now.track.title}</strong><small>{now.track.local ? 'Local audio' : now.track.artist} · {p.playing ? 'playing' : 'paused'}</small></span></span></div> : <p className="muted small">Nothing yet. Pick a track to start.</p>}
    <div className="queue-heading-row"><h3 className="queue-heading">Up next{next.length ? ` · ${next.length}` : ''}{p.shuffle && next.length > 1 ? ' · shuffled' : ''}</h3>{next.length > 0 && <button className="text-button" onClick={p.clearUpNext}>Clear</button>}</div>
    {next.length ? <ol className="queue-list">{next.map((item, index) => row(item, 'next', index))}</ol>
      : now && <p className="muted small">{p.repeat === 'all' ? 'Repeat is on: the queue starts again from the top.' : 'Nothing after this track. Add tracks with the queue button on any track list.'}</p>}
    {before.length > 0 && <details className="queue-earlier"><summary>Earlier in this queue · {before.length}</summary><ol className="queue-list">{before.map(item => row(item, 'earlier'))}</ol></details>}
    <details className="queue-shortcuts"><summary>Keyboard shortcuts</summary><dl>{SHORTCUTS.map(item => <div key={item.keys}><dt>{item.keys}</dt><dd>{item.action}</dd></div>)}</dl></details>
  </aside>;
}
