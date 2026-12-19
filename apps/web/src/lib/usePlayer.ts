import { useEffect, useRef, useState } from 'react';
import type { Track } from './catalog';
import * as Q from './queue';
import { SEEK_STEP_S, shortcutFor, type PlayerAction } from './shortcuts';

const VOLUME_KEY = 'musicsphere.volume';
function readVolume(): number {
  try { const value = Number(localStorage.getItem(VOLUME_KEY)); return localStorage.getItem(VOLUME_KEY) !== null && value >= 0 && value <= 1 ? value : 0.65; } catch { return 0.65; }
}

// The player (steps 2b.4): one <audio> element driven by a queue (lib/queue.ts). `intent`
// records whether the listener wants sound, so changing tracks keeps playing or stays paused.
export function usePlayer(notify: (message: string) => void) {
  const audio = useRef<HTMLAudioElement>(null);
  const [queue, setQueueState] = useState<Q.Queue>(Q.EMPTY_QUEUE);
  // Handlers can run several times before React re-renders (e.g. two quick Next presses), so they
  // read and write the queue through this ref.
  const queueRef = useRef(queue);
  const current = Q.currentEntry(queue)?.track ?? null;
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(readVolume);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffleState] = useState(false);
  const [repeat, setRepeat] = useState<Q.RepeatMode>('off');
  const intent = useRef(false);

  function update(next: Q.Queue) { queueRef.current = next; setQueueState(next); }
  function playAudio() {
    const element = audio.current;
    if (!element) return;
    element.play().catch((error: unknown) => {
      // A newer track or seek interrupted this play() call: nothing went wrong.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setPlaying(false); intent.current = false;
      if (element.error) return; // the element's error event reports load failures
      notify(error instanceof DOMException && error.name === 'NotAllowedError' ? 'Press play to start listening.' : 'Couldn’t play this audio. Try another track or select your local file again.');
    });
  }
  useEffect(() => {
    const element = audio.current;
    if (!element || !current) return;
    element.src = current.src; element.load(); setPosition(0); setDuration(current.duration);
    if (intent.current) playAudio();
  }, [current?.id, current?.src]);
  useEffect(() => { if (audio.current) { audio.current.volume = volume; audio.current.muted = muted; } }, [volume, muted]);

  /** Makes `next` the queue; if the same track stays current (a repeat or a duplicate), restarts it. */
  function go(next: Q.Queue, play = true) {
    const before = Q.currentEntry(queueRef.current)?.track;
    const after = Q.currentEntry(next)?.track;
    intent.current = play;
    update(next);
    if (before && after && before.id === after.id && before.src === after.src && audio.current) {
      audio.current.currentTime = 0; setPosition(0);
      if (play) playAudio();
    }
  }

  /** Loads a default queue without starting playback; keeps a queue the listener already has. */
  function prime(list: Track[]) { if (!queueRef.current.entries.length && list[0]) update(Q.playFrom(list, list[0], false)); }
  /** Plays `track`. With `list`, the queue becomes that list; without, a queued copy is used or it is put next. */
  function select(track: Track, list?: Track[]) {
    const queueNow = queueRef.current;
    if (list?.length) {
      const next = Q.playFrom(list, track, shuffle);
      if (current?.id === track.id) { intent.current = true; update(next); playAudio(); return; }
      go(next); return;
    }
    if (!queueNow.entries.length) { go(Q.playFrom([track], track, false)); return; }
    const later = Q.upcoming(queueNow).find(item => item.track.id === track.id) ?? queueNow.entries.find(item => item.track.id === track.id);
    if (later) { go(Q.jump(queueNow, later.key)); return; }
    const withTrack = Q.playNext(queueNow, track);
    go({ ...withTrack, index: withTrack.index + 1 });
  }
  function playEntry(key: string) { go(Q.jump(queueRef.current, key)); }
  function toggle() {
    const element = audio.current;
    if (!element || !current) return;
    intent.current = element.paused;
    if (element.paused) playAudio(); else element.pause();
  }
  function nextTrack(ended = false) {
    const next = Q.next(queueRef.current, repeat);
    if (!next) { if (ended) { intent.current = false; setPlaying(false); } return; }
    go(next);
  }
  function previousTrack() {
    const element = audio.current;
    const queueNow = queueRef.current;
    // Partway into a track, or at the start of a queue that doesn't wrap: start this track again.
    if (element && (element.currentTime > Q.RESTART_AFTER_S || (queueNow.index <= 0 && repeat !== 'all'))) {
      element.currentTime = 0; setPosition(0); return;
    }
    go(Q.previous(queueNow, repeat), intent.current || playing);
  }
  function failed() {
    if (!current) return;
    intent.current = false; setPlaying(false);
    notify(`“${current.title}” couldn’t be loaded. It may have been removed, or your connection dropped.`);
  }
  function seek(value: number) {
    const element = audio.current;
    if (!element || !Number.isFinite(element.duration)) return;
    const to = Math.min(Math.max(value, 0), element.duration);
    element.currentTime = to; setPosition(to);
    if ('mediaSession' in navigator) { try { navigator.mediaSession.setPositionState({ duration: element.duration, position: to, playbackRate: 1 }); } catch { /* ignore */ } }
  }
  function skipBy(seconds: number) { if (audio.current) seek(audio.current.currentTime + seconds); }
  function setVolume(value: number) {
    setVolumeState(value);
    if (value > 0) setMuted(false);
    try { localStorage.setItem(VOLUME_KEY, String(value)); } catch { /* private mode: not remembered */ }
  }
  function toggleMute() { if (volume === 0) { setVolume(0.65); return; } setMuted(value => !value); }
  function setShuffle(on: boolean) { setShuffleState(on); update(Q.setShuffle(queueRef.current, on)); }
  const enqueue = (track: Track) => update(Q.append(queueRef.current, track));
  const removeEntry = (key: string) => update(Q.remove(queueRef.current, key));
  const moveEntry = (key: string, delta: -1 | 1) => update(Q.move(queueRef.current, key, delta));
  const clearUpNext = () => update(Q.clearUpcoming(queueRef.current));

  // Keyboard shortcuts and the system's media controls call the latest handlers through a ref.
  const actions = useRef<Record<PlayerAction, () => void>>(null!);
  actions.current = { toggle, back: () => skipBy(-SEEK_STEP_S), forward: () => skipBy(SEEK_STEP_S), next: () => nextTrack(), previous: previousTrack, mute: toggleMute };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[role="dialog"], dialog')) return;
      const action = shortcutFor({ key: event.key, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, repeat: event.repeat, target });
      if (!action) return;
      event.preventDefault();
      actions.current[action]();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => { if (audio.current?.paused) actions.current.toggle(); }],
      ['pause', () => { if (audio.current && !audio.current.paused) actions.current.toggle(); }],
      ['previoustrack', () => actions.current.previous()],
      ['nexttrack', () => actions.current.next()],
      ['seekbackward', details => skipBy(-(details.seekOffset ?? SEEK_STEP_S))],
      ['seekforward', details => skipBy(details.seekOffset ?? SEEK_STEP_S)],
      ['seekto', details => { if (details.seekTime !== undefined) seek(details.seekTime); }],
    ];
    for (const [action, handler] of handlers) { try { session.setActionHandler(action, handler); } catch { /* not supported here */ } }
    return () => { for (const [action] of handlers) { try { session.setActionHandler(action, null); } catch { /* ignore */ } } };
  }, []);
  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    navigator.mediaSession.metadata = current ? new MediaMetadata({ title: current.title, artist: current.local ? 'Local audio' : current.artist, album: 'MusicSphere', artwork: [{ src: new URL(current.cover, location.href).href }] }) : null;
  }, [current?.id, current?.cover]);
  useEffect(() => { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = !current ? 'none' : playing ? 'playing' : 'paused'; }, [playing, current?.id]);
  useEffect(() => {
    if (!('mediaSession' in navigator) || !duration || !audio.current) return;
    try { navigator.mediaSession.setPositionState({ duration, position: Math.min(audio.current.currentTime, duration), playbackRate: 1 }); } catch { /* ignore */ }
  }, [duration, current?.id, playing]);

  return {
    audio, current, queue, playing, setPlaying, position, setPosition, duration, setDuration,
    volume, muted, setVolume, toggleMute, shuffle, setShuffle, repeat, cycleRepeat: () => setRepeat(Q.nextRepeat), hasNext: !!Q.next(queue, repeat),
    prime, select, playEntry, enqueue, removeEntry, moveEntry, clearUpNext, toggle, next: () => nextTrack(), ended: () => nextTrack(true), previous: previousTrack, failed, seek, skipBy,
  };
}
export type PlayerState = ReturnType<typeof usePlayer>;
