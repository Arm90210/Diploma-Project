import { useState } from 'react';
import { formatTime } from '../lib/catalog';
import type { PlayerState } from '../lib/usePlayer';
import { Icon } from './Icon';

const REPEAT_LABEL = { off: 'Repeat: off', all: 'Repeat: whole queue', one: 'Repeat: this track' } as const;

export function Player({ p, liked, like, showQueue, queueOpen }: { p:PlayerState;liked:boolean;like:()=>void;showQueue:()=>void;queueOpen:boolean }) {
  // While the slider is dragged only the shown time moves; the audio seeks once, on release,
  // so streaming fetches one byte range instead of one per pixel.
  const [scrub, setScrub] = useState<number | null>(null);
  const length = p.duration || p.current?.duration || 0;
  const shown = scrub ?? p.position;
  const release = () => { if (scrub !== null) { p.seek(scrub); setScrub(null); } };
  const label = !p.current ? '' : p.current.local ? 'LOCAL FILE' : p.current.src.startsWith('/api/media/') ? 'UPLOADED' : 'ORIGINAL DEMO';
  return <footer className="player">
    <audio ref={p.audio} loop={p.repeat==='one'} preload="metadata" onPlay={()=>p.setPlaying(true)} onPause={()=>p.setPlaying(false)} onTimeUpdate={()=>p.setPosition(p.audio.current?.currentTime??0)} onLoadedMetadata={()=>p.setDuration(Number.isFinite(p.audio.current?.duration)?p.audio.current!.duration:p.current?.duration??0)} onEnded={p.ended} onError={p.failed}/>
    <div className="now-playing">{p.current?<img src={p.current.cover} alt=""/>:<span className="mini-cover playlist-cover" aria-hidden="true"><Icon name="note" size={18}/></span>}<div><strong>{p.current?.title??'Nothing playing yet'}</strong><span>{p.current?(p.current.local?'Local audio':p.current.artist):'Pick a track to start listening'}</span></div><button className={`icon-button ${liked?'selected':''}`} onClick={like} disabled={!p.current} aria-label={liked?'Unlike current track':'Like current track'} aria-pressed={liked}><Icon name="heart" size={18} filled={liked}/></button></div>
    <div className="playback">
      <div className="playback-buttons">
        <button className={`icon-button optional ${p.shuffle?'selected':''}`} onClick={()=>p.setShuffle(!p.shuffle)} aria-label="Shuffle" aria-pressed={p.shuffle} title="Shuffle what's up next"><Icon name="shuffle" size={17}/></button>
        <button className="icon-button" onClick={p.previous} disabled={!p.current} aria-label="Previous track" title="Previous (Shift + P). Restarts the track after 3 seconds"><Icon name="previous" size={18}/></button>
        <button className="play-main" onClick={p.toggle} disabled={!p.current} aria-label={p.playing?'Pause':'Play'} title={`${p.playing?'Pause':'Play'} (Space)`}><Icon name={p.playing?'pause':'play'} size={21} filled={!p.playing}/></button>
        <button className="icon-button" onClick={p.next} disabled={!p.hasNext} aria-label="Next track" title={p.hasNext?'Next (Shift + N)':'End of the queue'}><Icon name="next" size={18}/></button>
        <button className={`icon-button optional repeat-button ${p.repeat!=='off'?'selected':''}`} onClick={p.cycleRepeat} aria-label={REPEAT_LABEL[p.repeat]} title={REPEAT_LABEL[p.repeat]}><Icon name="repeat" size={17}/>{p.repeat==='one'&&<span className="repeat-one" aria-hidden="true">1</span>}</button>
      </div>
      <div className="progress-row"><span>{formatTime(shown)}</span>
        <input aria-label="Playback position" type="range" min={0} max={length||1} step={.1} value={Math.min(shown,length||1)} disabled={!p.current||!length} aria-valuetext={`${formatTime(shown)} of ${formatTime(length)}`}
          onChange={event=>{const value=Number(event.target.value);if(scrub!==null)setScrub(value);else p.seek(value);}}
          onPointerDown={()=>setScrub(p.position)} onPointerUp={release} onPointerCancel={release} onBlur={release}/>
        <span>{formatTime(length)}</span></div>
    </div>
    <div className="player-tools"><span className="audio-label">{label}</span><button className={`icon-button ${queueOpen?'selected':''}`} onClick={showQueue} aria-label="Open queue" aria-pressed={queueOpen}><Icon name="queue"/></button><button className="icon-button volume-button" onClick={p.toggleMute} aria-label={p.muted||!p.volume?'Unmute':'Mute'} title="Mute (M)"><Icon name={p.muted||!p.volume?'mute':'volume'} size={19}/></button><input type="range" min={0} max={1} step={.01} value={p.muted?0:p.volume} aria-label="Volume" aria-valuetext={`${Math.round((p.muted?0:p.volume)*100)}%`} onChange={e=>p.setVolume(Number(e.target.value))}/></div>
  </footer>;
}
