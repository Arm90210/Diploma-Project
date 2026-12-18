import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { sessionService, tokenDigest } from '../dist/modules/auth/sessions.js';
import { listeningService } from '../dist/modules/listening/service.js';
import { seedDemoCatalog } from '../dist/modules/catalog/seed.js';

// Fixture listens are placed in December 2031, with the service's clock set there, so no other data
// falls in the 7- and 30-day windows. Every fixture account (with its events) is removed in finally.
const DAY = 86_400_000;
const NOW = Date.UTC(2031, 11, 10, 12);
const at = (daysAgo, hour = 10) => new Date(Date.UTC(2031, 11, 10) - daysAgo * DAY + hour * 3_600_000);

test('live personal statistics: own listens, capped shares, others only from 10 people, real data only', async () => {
  const ids = [];
  try {
    await seedDemoCatalog(db);
    const track = Object.fromEntries((await db.track.findMany({ where: { slug: { startsWith: 'study-' } }, select: { id: true, slug: true } })).map(t => [t.slug, t.id]));
    const account = async () => {
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username: `st_${randomUUID().slice(0, 8)}`, displayName: 'Statistics fixture', passwordHash: 'not-a-login-hash' } });
      ids.push(user.id);
      return user;
    };
    const listen = (userId, slug, occurredAt, listenedMs = 20_000) => db.listeningEvent.create({ data: { playbackSessionId: randomUUID(), userId, trackId: track[slug], listenedMs, completionRatio: 0.9, source: 'CATALOG', policyVersion: 'listen-v1', occurredAt } });

    const me = await account();
    for (const hour of [8, 9, 10, 11]) await listen(me.id, 'study-3', at(0, hour));   // Blue Room (Jazz) ×4 today: 3 count in shares
    await listen(me.id, 'study-5', at(1));                                             // Slow Motion (Indie) yesterday
    await listen(me.id, 'study-0', at(12));                                            // Golden Hour (Electronic): 30 days only
    const token = randomBytes(32).toString('hex');
    await db.session.create({ data: { userId: me.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), listening: listeningService(db, () => NOW), allowedOrigins: [] });
    const get = async range => (await request(app).get(`/api/listening/stats?range=${range}`).set('Cookie', `musicsphere_session=${token}`).expect(200)).body.stats;

    let week = await get('7d');
    assert.deepEqual(week.totals, { listens: 5, listeningMs: 100_000, tracks: 2, artists: 1, activeDays: 2 });
    assert.deepEqual(week.genres, [{ genre: 'Jazz', share: 0.75 }, { genre: 'Indie', share: 0.25 }]);
    assert.deepEqual(week.artists, [{ artist: { id: '6f3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f70', name: 'MusicSphere Studio' }, share: 1 }]);
    assert.deepEqual(week.tracks.map(item => [item.track.slug, item.listens]), [['study-3', 4], ['study-5', 1]]);
    assert.equal(week.tracks[0].track.title, 'Blue Room');
    assert.deepEqual(week.activity.slice(-2), [{ day: '2031-12-09', listens: 1 }, { day: '2031-12-10', listens: 4 }]);
    assert.equal(week.others, null, 'nobody else listened in the window');

    // Nine other listeners (Jazz and Indie once each): still too few to compare.
    for (let i = 0; i < 9; i++) { const other = await account(); await listen(other.id, 'study-7', at(2)); await listen(other.id, 'study-4', at(2, 11)); }
    assert.equal((await get('7d')).others, null);
    // The tenth: others are Jazz 0.5, Indie 0.5 → TV = ½(0.25 + 0.25) = 0.25.
    const tenth = await account(); await listen(tenth.id, 'study-7', at(3)); await listen(tenth.id, 'study-4', at(3, 11));
    week = await get('7d');
    assert.deepEqual(week.others, { listeners: 10, distance: 0.25, similarity: 0.75 });

    const month = await get('30d');
    assert.equal(month.totals.listens, 6);
    assert.deepEqual(month.genres.map(item => item.genre), ['Jazz', 'Electronic', 'Indie']);
    assert.equal(month.activity.length, 30);

    // All time also includes real listening from other accounts in this database, but never synthetic data.
    const all = await get('all');
    assert.equal(all.activity, null);
    assert.equal(all.totals.listens, 6);
    const realOthers = await db.listeningEvent.findMany({ where: { dataOrigin: 'REAL', userId: { not: me.id }, occurredAt: { lt: new Date(NOW) } }, distinct: ['userId'], select: { userId: true } });
    assert.equal(all.others?.listeners ?? realOthers.length, realOthers.length);
    assert.ok(all.tracks.every(item => !item.track.slug.startsWith('syn-track-')));

    // Another account sees only its own listens.
    const otherToken = randomBytes(32).toString('hex');
    await db.session.create({ data: { userId: tenth.id, tokenHash: tokenDigest(otherToken), expiresAt: new Date(Date.now() + 3600_000) } });
    const theirs = (await request(app).get('/api/listening/stats?range=7d').set('Cookie', `musicsphere_session=${otherToken}`).expect(200)).body.stats;
    assert.equal(theirs.totals.listens, 2);
    // Their "others" are the first account plus the nine: Jazz 3 + 9 = 12, Indie 1 + 9 = 10 (capped),
    // against their own Jazz ½, Indie ½: TV = |½ − 12/22| = 1/22.
    assert.equal(theirs.others.listeners, 10);
    assert.ok(Math.abs(theirs.others.distance - 1 / 22) < 1e-12);
  } finally {
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
