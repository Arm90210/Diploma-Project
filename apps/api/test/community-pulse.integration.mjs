import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { sessionService, tokenDigest } from '../dist/modules/auth/sessions.js';
import { communityPulseService } from '../dist/modules/analytics/community-service.js';
import { computeCommunityPulse } from '../dist/modules/analytics/community-pulse.js';
import { replaceSyntheticDataset } from '../dist/modules/analytics/persist.js';
import { DEFAULT_CONFIG, GENERATOR_VERSION, generateSynthetic } from '../dist/modules/analytics/synthetic.js';
import { utcDayStart } from '../dist/modules/analytics/math.js';
import { seedDemoCatalog } from '../dist/modules/catalog/seed.js';

const DAY = 86_400_000;
// Synthetic round trip (database = in-memory computation) and a REAL fixture community
// (accounts and community removed in finally).
test('live community pulse: synthetic round trip, real members who take part, sessions, isolation', { timeout: 240_000 }, async () => {
  const ids = [];
  try {
    const data = generateSynthetic(DEFAULT_CONFIG);
    const stored = await db.syntheticDataset.findFirst();
    if (!stored || stored.generatorVersion !== GENERATOR_VERSION || stored.seed !== DEFAULT_CONFIG.seed) await replaceSyntheticDataset(db, data);
    const service = communityPulseService(db);
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), communityPulse: service });

    // Synthetic: the API's numbers equal the pure computation for the same seed.
    const slug = data.truth.social.newcomerWave.communitySlug;
    const community = data.social.communities.find(item => item.slug === slug);
    const own = data.social.periods.filter(period => period.communityId === community.id);
    const members = new Set(own.map(period => period.userId));
    const expected = computeCommunityPulse({
      origin: 'SYNTHETIC', end: DEFAULT_CONFIG.referenceDate, periods: own,
      events: data.events.filter(event => members.has(event.userId)).map(event => ({ ...event, regionId: null })),
      likes: data.likes.filter(like => members.has(like.userId)),
      tracks: new Map(data.tracks.map(track => [track.id, { id: track.id, title: track.title, artist: data.artist.name, slug: track.slug }])),
      trackGenres: new Map(data.tracks.map(track => [track.id, [track.genre]])),
    });
    const body = (await request(app).get(`/api/pulse/communities/${slug}?origin=SYNTHETIC`).expect(200)).body.pulse;
    for (const key of ['membership', 'listening', 'stayed', 'suppressed', 'windows']) assert.deepEqual(body[key], JSON.parse(JSON.stringify(expected[key])), key);
    assert.deepEqual(body.trending.map(row => row.track.slug), expected.trending.map(row => row.track.slug));
    assert.equal(body.dataset.generatorVersion, GENERATOR_VERSION);
    const list = (await request(app).get('/api/pulse/communities?origin=SYNTHETIC').expect(200)).body.communities;
    assert.equal(list.length, data.social.communities.length);
    assert.ok(list.every(item => item.slug.startsWith('syn-')));
    await request(app).get('/api/pulse/communities?origin=REAL').expect(400);
    await request(app).get(`/api/pulse/communities/${slug}?origin=REAL`).expect(401);

    // REAL: 12 members who take part listen yesterday (a complete day); one listened only before joining.
    await seedDemoCatalog(db);
    const track = await db.track.findFirstOrThrow({ where: { slug: 'study-3', dataOrigin: 'REAL' }, select: { id: true } });
    const yesterday = utcDayStart(Date.now()) - DAY / 2;
    const people = [];
    for (let i = 0; i < 13; i++) {
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username: `fxp_${randomUUID().slice(0, 8)}`, displayName: 'Pulse fixture', passwordHash: 'not-a-login-hash', discoverable: true } });
      ids.push(user.id); people.push(user);
    }
    const late = people[12];
    const real = await db.community.create({ data: { slug: `fx-pulse-${randomUUID().slice(0, 6)}`, name: 'Pulse fixture', type: 'USER', ownerId: people[0].id,
      members: { create: people.map((user, i) => ({ userId: user.id, role: i === 0 ? 'OWNER' : 'MEMBER', joinedAt: user === late ? new Date(yesterday) : new Date(Date.now() - 20 * DAY) })) },
      periods: { create: people.map(user => ({ userId: user.id, joinedAt: user === late ? new Date(yesterday) : new Date(Date.now() - 20 * DAY) })) } } });
    for (const user of people) await db.listeningEvent.create({ data: { playbackSessionId: randomUUID(), userId: user.id, trackId: track.id, occurredAt: new Date(user === late ? yesterday - 3600_000 : yesterday), listenedMs: 40_000, completionRatio: 0.9, source: 'CATALOG', policyVersion: 'listen-v1' } });
    const token = randomBytes(32).toString('hex');
    await db.session.create({ data: { userId: people[1].id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
    const get = async () => (await request(app).get(`/api/pulse/communities/${real.slug}`).set('Cookie', `musicsphere_session=${token}`).expect(200)).body.pulse;
    let pulse = await get();
    assert.equal(pulse.label, 'Our platform');
    assert.deepEqual(pulse.membership, { now: 13, weekAgo: 12, joined: 1, left: 0 });
    assert.equal(pulse.listening.current.listeners, 12, 'the listen before joining does not count');
    // Three members stop taking part: 9 listeners, below the threshold → nothing about listening.
    await db.user.updateMany({ where: { id: { in: people.slice(1, 4).map(user => user.id) } }, data: { discoverable: false } });
    pulse = await get();
    assert.equal(pulse.suppressed, true);
    assert.deepEqual([pulse.listening, pulse.trending, pulse.popular], [null, [], []]);
    // Isolation: a real slug is not found as synthetic, and a synthetic one not as real.
    await request(app).get(`/api/pulse/communities/${real.slug}?origin=SYNTHETIC`).expect(404);
    await request(app).get(`/api/pulse/communities/${slug}?origin=REAL`).set('Cookie', `musicsphere_session=${token}`).expect(404);
    await request(app).get('/api/pulse/communities/Bad_Slug?origin=SYNTHETIC').expect(400);
  } finally {
    await db.community.deleteMany({ where: { slug: { startsWith: 'fx-pulse-' } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
