// Queue rules behind the player controls (step 2b.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../src/lib/queue.ts';
import { shortcutFor, type KeyInfo } from '../src/lib/shortcuts.ts';
import type { Track } from '../src/lib/catalog.ts';

const track = (id: string): Track => ({ id, slug: id, title: id.toUpperCase(), artist: 'A', genre: 'G', genres: ['G'], cover: '/c.svg', src: `/a/${id}`, duration: 30 });
const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map(track) as [Track, Track, Track, Track, Track];
const ids = (queue: Q.Queue) => queue.entries.map(item => item.track.id).join('');
const now = (queue: Q.Queue | null) => queue && Q.currentEntry(queue)?.track.id;
// A fixed "random" sequence, so shuffles are repeatable.
const seq = (...values: number[]) => { let i = 0; return () => values[i++ % values.length]!; };

test('playFrom positions the queue at the chosen track and adds it when missing', () => {
  const queue = Q.playFrom([a, b, c], b, false);
  assert.equal(ids(queue), 'abc'); assert.equal(now(queue), 'b');
  const outside = Q.playFrom([a, b], d, false);
  assert.equal(ids(outside), 'dab'); assert.equal(now(outside), 'd');
  assert.equal(new Set(queue.entries.map(item => item.key)).size, 3, 'every entry has its own key');
});

test('next stops at the end unless repeat is all; previous wraps only with repeat all', () => {
  let queue = Q.playFrom([a, b], a, false);
  queue = Q.next(queue, 'off')!; assert.equal(now(queue), 'b');
  assert.equal(Q.next(queue, 'off'), null);
  assert.equal(Q.next(queue, 'one'), null, 'repeat one loops the track itself, not the queue');
  assert.equal(now(Q.next(queue, 'all')), 'a');
  const first = Q.playFrom([a, b], a, false);
  assert.equal(now(Q.previous(first, 'off')), 'a');
  assert.equal(now(Q.previous(first, 'all')), 'b');
  assert.equal(Q.next(Q.EMPTY_QUEUE, 'all'), null);
});

test('the same track queued twice keeps its place by entry, not by track id', () => {
  let queue = Q.playFrom([a, b], a, false);
  queue = Q.append(queue, a);
  assert.equal(ids(queue), 'aba');
  queue = Q.next(Q.next(queue, 'off')!, 'off')!;
  assert.equal(queue.index, 2, 'moved on to the second copy instead of jumping back to the first');
  assert.equal(Q.next(queue, 'off'), null);
});

test('play next, append, remove, move and clear keep the current track', () => {
  let queue = Q.playFrom([a, b, c], a, false);
  queue = Q.playNext(queue, d); assert.equal(ids(queue), 'adbc');
  queue = Q.append(queue, e); assert.equal(ids(queue), 'adbce');
  const last = queue.entries[4]!.key;
  queue = Q.move(queue, last, -1); assert.equal(ids(queue), 'adbec');
  assert.equal(ids(Q.move(queue, queue.entries[1]!.key, -1)), 'adbec', 'nothing moves above the current track');
  assert.equal(ids(Q.move(queue, queue.entries[4]!.key, 1)), 'adbec', 'nothing moves past the end');
  assert.equal(Q.remove(queue, queue.entries[0]!.key), queue, 'the current entry cannot be removed');
  queue = Q.next(queue, 'off')!; // now d, index 1
  queue = Q.remove(queue, queue.entries[0]!.key);
  assert.equal(ids(queue), 'dbec'); assert.equal(now(queue), 'd'); assert.equal(queue.index, 0);
  queue = Q.clearUpcoming(queue); assert.equal(ids(queue), 'd'); assert.equal(now(queue), 'd');
  assert.equal(Q.jump(queue, 'missing'), queue);
});

test('append and play next on an empty queue make the track current', () => {
  assert.equal(now(Q.append(Q.EMPTY_QUEUE, a)), 'a');
  assert.equal(now(Q.playNext(Q.EMPTY_QUEUE, b)), 'b');
});

test('shuffle reorders only what is up next, Previous follows that order, and off restores it', () => {
  let queue = Q.playFrom([a, b, c, d, e], b, false);
  queue = Q.next(queue, 'off')!; // c is playing; a and b were earlier
  const shuffled = Q.setShuffle(queue, true, seq(0, 0, 0));
  assert.equal(ids(shuffled).slice(0, 3), 'abc', 'earlier and current entries stay put');
  assert.deepEqual(new Set(ids(shuffled).slice(3)), new Set(['d', 'e']));
  assert.equal(Q.setShuffle(shuffled, true), shuffled, 'turning it on twice changes nothing');
  let moved = Q.next(shuffled, 'off')!;
  moved = Q.previous(moved, 'off');
  assert.equal(now(moved), 'c', 'Previous goes back to the track that played before');
  const added = Q.append(Q.next(shuffled, 'off')!, a);
  const restored = Q.setShuffle(added, false);
  assert.equal(ids(restored), 'abcdea', 'original order, with the newly added copy at the end');
  assert.equal(now(restored), now(added), 'the playing entry stays current');
  assert.equal(restored.unshuffled, null);
  const started = Q.playFrom([a, b, c, d], a, true, seq(0.99, 0.5, 0.1));
  assert.equal(now(started), 'a'); assert.equal(started.entries.length, 4);
  assert.equal(ids(Q.setShuffle(started, false)), 'abcd');
});

test('removing and clearing while shuffled also update the order to restore', () => {
  let queue = Q.setShuffle(Q.playFrom([a, b, c, d], a, false), true, seq(0.3));
  const b2 = queue.entries.find(item => item.track.id === 'b')!.key;
  queue = Q.remove(queue, b2);
  assert.equal(ids(Q.setShuffle(queue, false)), 'acd');
  assert.equal(ids(Q.setShuffle(Q.clearUpcoming(queue), false)), 'a');
});

test('repeat cycles off → all → one → off', () => {
  assert.deepEqual(['off', 'all', 'one'].map(mode => Q.nextRepeat(mode as Q.RepeatMode)), ['all', 'one', 'off']);
});

const key = (over: Partial<KeyInfo>): KeyInfo => ({ key: ' ', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false, target: { tagName: 'BODY' }, ...over });
test('keyboard shortcuts act on the page but leave fields, buttons and browser shortcuts alone', () => {
  assert.equal(shortcutFor(key({})), 'toggle');
  assert.equal(shortcutFor(key({ key: 'K' })), 'toggle');
  assert.equal(shortcutFor(key({ key: 'ArrowLeft' })), 'back');
  assert.equal(shortcutFor(key({ key: 'ArrowRight', repeat: true })), 'forward', 'holding an arrow keeps seeking');
  assert.equal(shortcutFor(key({ key: 'N', shiftKey: true })), 'next');
  assert.equal(shortcutFor(key({ key: 'P', shiftKey: true })), 'previous');
  assert.equal(shortcutFor(key({ key: 'm' })), 'mute');
  assert.equal(shortcutFor(key({ repeat: true })), null, 'holding Space does not flip play and pause');
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A', 'SUMMARY']) assert.equal(shortcutFor(key({ target: { tagName } })), null, tagName);
  assert.equal(shortcutFor(key({ target: { tagName: 'DIV', isContentEditable: true } })), null);
  assert.equal(shortcutFor(key({ key: 'ArrowLeft', altKey: true })), null, 'Alt+← stays the browser’s Back');
  assert.equal(shortcutFor(key({ key: 'k', ctrlKey: true })), null);
  assert.equal(shortcutFor(key({ key: 'n' })), null, 'plain N does nothing');
  assert.equal(shortcutFor(key({ target: null })), 'toggle');
});
