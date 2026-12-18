import assert from 'node:assert/strict';
import test from 'node:test';
import { computePersonalStats, rangeWindow, type StatsEvent, type StatsTrack } from '../src/modules/listening/stats.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 19, 15, 0);                // today 2026-12-19, 15:00 UTC
const TODAY = Date.UTC(2026, 11, 19);
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
const a = { id: 'a1', name: 'Ana' }, b = { id: 'b1', name: 'Bo' };
const tracks = new Map<string, StatsTrack>([
  ['jazz', { genres: ['Jazz'], artist: a }],
  ['fusion', { genres: ['Electronic', 'Jazz'], artist: b }],   // two genres: ½ each
  ['bare', { genres: [], artist: b }],                         // no genre: counted, not in shares
]);
const at = (daysAgo: number, hour = 10) => TODAY - daysAgo * DAY + hour * 3_600_000;
const event = (trackId: string, time: number, listenedMs = 60_000): StatsEvent => ({ trackId, at: time, listenedMs });

test('windows: the last 7 or 30 UTC days including today; all time has no start', () => {
  assert.deepEqual(rangeWindow('7d', NOW), { start: TODAY - 6 * DAY, end: NOW });
  assert.deepEqual(rangeWindow('30d', NOW), { start: TODAY - 29 * DAY, end: NOW });
  assert.deepEqual(rangeWindow('all', NOW), { start: null, end: NOW });
});

test('hand-worked week: totals use every listen, shares the capped fractional vector', () => {
  const events = [
    // Today: jazz five times; only three count towards shares (daily cap).
    ...[9, 10, 11, 12, 13].map(hour => event('jazz', at(0, hour), 30_000)),
    event('fusion', at(1)), event('fusion', at(1, 11)), event('bare', at(2)),
    event('jazz', at(7)),                                       // 7 days ago: outside 7d, inside 30d
    event('jazz', NOW + 1000),                                  // after now: never counted
  ];
  const stats = computePersonalStats({ range: '7d', now: NOW, events, tracks });
  assert.deepEqual(stats.totals, { listens: 8, listeningMs: 5 * 30_000 + 3 * 60_000, tracks: 3, artists: 2, activeDays: 3 });
  // Capped: jazz 3, fusion 2 (Electronic 1, Jazz 1), bare 1 (no genre) → Jazz 4/5, Electronic 1/5.
  assert.deepEqual(stats.genres.map(item => item.genre), ['Jazz', 'Electronic']);
  close(stats.genres[0]!.share, 0.8); close(stats.genres[1]!.share, 0.2);
  // Artists from capped listens: Ana 3, Bo 2 + 1 = 3 → tie broken by name.
  assert.deepEqual(stats.artists.map(item => [item.artist.name, item.share]), [['Ana', 0.5], ['Bo', 0.5]]);
  assert.deepEqual(stats.tracks, [
    { trackId: 'jazz', listens: 5, listeningMs: 150_000 },
    { trackId: 'fusion', listens: 2, listeningMs: 120_000 },
    { trackId: 'bare', listens: 1, listeningMs: 60_000 },
  ]);
  assert.equal(stats.activity!.length, 7);
  assert.deepEqual(stats.activity!.slice(-3), [{ day: '2026-12-17', listens: 1 }, { day: '2026-12-18', listens: 2 }, { day: '2026-12-19', listens: 5 }]);
  assert.equal(stats.window.start, new Date(TODAY - 6 * DAY).toISOString());

  const month = computePersonalStats({ range: '30d', now: NOW, events, tracks });
  assert.equal(month.totals.listens, 9);
  assert.equal(month.activity!.length, 30);
  const all = computePersonalStats({ range: 'all', now: NOW, events, tracks });
  assert.equal(all.activity, null);
  assert.equal(all.window.start, null);
});

test('comparison with other listeners: total variation, only from 10 people', () => {
  const events = [event('jazz', at(0)), event('fusion', at(1))];   // Jazz 0.75, Electronic 0.25
  const others = { listeners: 10, shares: { Jazz: 0.25, Electronic: 0.25, Indie: 0.5 } };
  const stats = computePersonalStats({ range: '7d', now: NOW, events, tracks, others });
  // TV = ½(|0.75 − 0.25| + |0.25 − 0.25| + |0 − 0.5|) = 0.5
  close(stats.others!.distance, 0.5); close(stats.others!.similarity, 0.5);
  assert.equal(computePersonalStats({ range: '7d', now: NOW, events, tracks, others: { ...others, listeners: 9 } }).others, null);
  assert.equal(computePersonalStats({ range: '7d', now: NOW, events: [], tracks, others }).others, null, 'no listening of your own: nothing to compare');
});

test('no listens: zeros and empty lists, not errors', () => {
  const stats = computePersonalStats({ range: '30d', now: NOW, events: [], tracks });
  assert.deepEqual(stats.totals, { listens: 0, listeningMs: 0, tracks: 0, artists: 0, activeDays: 0 });
  assert.deepEqual([stats.genres, stats.artists, stats.tracks], [[], [], []]);
  assert.ok(stats.activity!.every(day => day.listens === 0));
});
