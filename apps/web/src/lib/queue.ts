// Playback queue as plain data (step 2b.4). Every function returns a new queue and never
// changes its input, so the player hook only stores the result and the rules can be tested
// without a browser.
//
// - Each entry has its own key, so the same track can be queued twice and the player still
//   knows which copy is playing.
// - Shuffle reorders only the entries after the current one, and the drawer shows that order:
//   what you see is what plays, and Previous goes back along the same path. Turning shuffle
//   off restores the order from before (entries added meanwhile stay at the end).
import type { Track } from './catalog';

export type QueueEntry = { key: string; track: Track };
export type Queue = { entries: QueueEntry[]; index: number; unshuffled: QueueEntry[] | null };
export type RepeatMode = 'off' | 'all' | 'one';

export const EMPTY_QUEUE: Queue = { entries: [], index: -1, unshuffled: null };
/** How far into a track Previous restarts it instead of going back. */
export const RESTART_AFTER_S = 3;

let counter = 0;
const entry = (track: Track): QueueEntry => ({ key: `q${++counter}`, track });

export const currentEntry = (queue: Queue): QueueEntry | null => queue.entries[queue.index] ?? null;
export const upcoming = (queue: Queue): QueueEntry[] => queue.entries.slice(queue.index + 1);
export const earlier = (queue: Queue): QueueEntry[] => queue.entries.slice(0, Math.max(queue.index, 0));

/** Fisher–Yates; `random` returns a number in [0, 1). */
function shuffled<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}
function shuffleRest(queue: Queue, random: () => number): Queue {
  const head = queue.entries.slice(0, queue.index + 1);
  return { ...queue, entries: [...head, ...shuffled(upcoming(queue), random)], unshuffled: queue.entries };
}

/** Replaces the queue with `tracks`, positioned at `start` (added at the front if it is not in the list). */
export function playFrom(tracks: Track[], start: Track, shuffle: boolean, random: () => number = Math.random): Queue {
  const list = tracks.some(track => track.id === start.id) ? tracks : [start, ...tracks];
  const entries = list.map(entry);
  const queue: Queue = { entries, index: list.findIndex(track => track.id === start.id), unshuffled: null };
  return shuffle ? shuffleRest(queue, random) : queue;
}

/** Makes the entry with `key` current. Unknown keys leave the queue unchanged. */
export function jump(queue: Queue, key: string): Queue {
  const index = queue.entries.findIndex(item => item.key === key);
  return index < 0 ? queue : { ...queue, index };
}

/** The queue after Next, or null when playback should stop (end of the queue, repeat off). */
export function next(queue: Queue, repeat: RepeatMode): Queue | null {
  if (!queue.entries.length) return null;
  if (queue.index + 1 < queue.entries.length) return { ...queue, index: queue.index + 1 };
  return repeat === 'all' ? { ...queue, index: 0 } : null;
}

/** The queue after Previous; at the start it wraps only with repeat all, otherwise stays put. */
export function previous(queue: Queue, repeat: RepeatMode): Queue {
  if (!queue.entries.length) return queue;
  if (queue.index > 0) return { ...queue, index: queue.index - 1 };
  return repeat === 'all' ? { ...queue, index: queue.entries.length - 1 } : { ...queue, index: Math.max(queue.index, 0) };
}

export function append(queue: Queue, track: Track): Queue {
  const added = entry(track);
  const entries = [...queue.entries, added];
  return { entries, index: queue.index < 0 ? 0 : queue.index, unshuffled: queue.unshuffled && [...queue.unshuffled, added] };
}

/** Inserts the track right after the current entry. */
export function playNext(queue: Queue, track: Track): Queue {
  const added = entry(track);
  const at = queue.index + 1;
  return { entries: [...queue.entries.slice(0, at), added, ...queue.entries.slice(at)], index: Math.max(queue.index, 0), unshuffled: queue.unshuffled && [...queue.unshuffled, added] };
}

/** Removes an entry other than the current one (the current track keeps playing). */
export function remove(queue: Queue, key: string): Queue {
  const at = queue.entries.findIndex(item => item.key === key);
  if (at < 0 || at === queue.index) return queue;
  return { entries: queue.entries.filter(item => item.key !== key), index: at < queue.index ? queue.index - 1 : queue.index, unshuffled: queue.unshuffled && queue.unshuffled.filter(item => item.key !== key) };
}

/** Moves an upcoming entry one place up (-1) or down (+1) within Up next. */
export function move(queue: Queue, key: string, delta: -1 | 1): Queue {
  const at = queue.entries.findIndex(item => item.key === key);
  const to = at + delta;
  if (at <= queue.index || to <= queue.index || to >= queue.entries.length) return queue;
  const entries = [...queue.entries];
  [entries[at], entries[to]] = [entries[to]!, entries[at]!];
  return { ...queue, entries };
}

/** Drops everything after the current entry. */
export function clearUpcoming(queue: Queue): Queue {
  const kept = queue.entries.slice(0, queue.index + 1);
  const keys = new Set(kept.map(item => item.key));
  return { entries: kept, index: queue.index, unshuffled: queue.unshuffled && queue.unshuffled.filter(item => keys.has(item.key)) };
}

export function setShuffle(queue: Queue, on: boolean, random: () => number = Math.random): Queue {
  if (on) return queue.unshuffled ? queue : shuffleRest(queue, random);
  if (!queue.unshuffled) return queue;
  const present = new Set(queue.entries.map(item => item.key));
  const restored = queue.unshuffled.filter(item => present.has(item.key));
  const known = new Set(restored.map(item => item.key));
  const entries = [...restored, ...queue.entries.filter(item => !known.has(item.key))];
  const current = currentEntry(queue);
  return { entries, index: current ? entries.findIndex(item => item.key === current.key) : -1, unshuffled: null };
}

export const nextRepeat = (mode: RepeatMode): RepeatMode => (mode === 'off' ? 'all' : mode === 'all' ? 'one' : 'off');
