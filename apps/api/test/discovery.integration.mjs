import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { sessionService, tokenDigest } from '../dist/modules/auth/sessions.js';
import { socialService } from '../dist/modules/social/service.js';
import { discoveryService } from '../dist/modules/discovery/service.js';
import { seedDemoCatalog } from '../dist/modules/catalog/seed.js';

const origin = 'http://localhost:5173';
// REAL fixture accounts and communities (slugs fx-disc-*), all removed in finally.
test('live community suggestions: opt-in aggregates, fallbacks, exclusions, no people revealed', { timeout: 120_000 }, async () => {
  const ids = [], tag = randomUUID().slice(0, 6);
  try {
    await seedDemoCatalog(db);
    const tracks = await db.track.findMany({ where: { slug: { startsWith: 'study-' }, dataOrigin: 'REAL' }, select: { id: true, slug: true, genres: { select: { genre: { select: { id: true, name: true } } } } } });
    const byGenre = name => tracks.filter(track => track.genres.length === 1 && track.genres[0].genre.name === name);
    const jazz = byGenre('Jazz'), other = tracks.find(track => track.genres.every(item => item.genre.name !== 'Jazz'));
    assert.ok(jazz.length && other, 'the demo catalog has Jazz and non-Jazz tracks');
    const jazzGenreId = jazz[0].genres[0].genre.id;
    const account = async (discoverable, name = 'fx') => {
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username: `fxd_${randomUUID().slice(0, 8)}`, displayName: `Discovery ${name}`, passwordHash: 'not-a-login-hash', discoverable } });
      ids.push(user.id); return user;
    };
    const listen = (userId, trackId) => db.listeningEvent.create({ data: { playbackSessionId: randomUUID(), userId, trackId, listenedMs: 40_000, completionRatio: 0.9, source: 'CATALOG', policyVersion: 'listen-v1' } });
    const community = async (key, people, extra = {}) => {
      const [owner, ...rest] = people;
      return db.community.create({ data: { slug: `fx-disc-${key}-${tag}`, name: `Fixture ${key}`, type: 'USER', ownerId: owner.id, ...extra,
        members: { create: [{ userId: owner.id, role: 'OWNER' }, ...rest.map(user => ({ userId: user.id }))] } } });
    };
    const group = async (size, discoverable, trackIds) => { const people = []; for (let i = 0; i < size; i++) { const user = await account(discoverable); for (const id of trackIds) await listen(user.id, id); people.push(user); } return people; };

    const me = await account(false, 'me');
    await listen(me.id, jazz[0].id);
    const jazzFans = await group(11, true, jazz.map(track => track.id));        // 11 opted in, Jazz: a full match
    const others = await group(11, true, [other.id]);                          // 11 opted in, another genre: a weak match
    const private_ = await group(11, false, jazz.map(track => track.id));      // 11 Jazz fans who did not opt in
    const few = await group(3, true, jazz.map(track => track.id));             // too few for a centroid
    const J = await community('jazz', jazzFans), O = await community('other', others), P = await community('private', private_);
    const G = await community('genre', few, { type: 'GENRE', genreId: jazzGenreId });
    const joined = await community('joined', [few[0], me]);
    const banned = await community('banned', [few[1]]);
    await db.communityBan.create({ data: { communityId: banned.id, userId: me.id } });
    // One friend in J (mutual follow).
    await db.userFollow.createMany({ data: [{ followerId: me.id, followedId: jazzFans[3].id }, { followerId: jazzFans[3].id, followedId: me.id }] });

    const token = randomBytes(32).toString('hex');
    await db.session.create({ data: { userId: me.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), social: socialService(db), discovery: discoveryService(db), allowedOrigins: [origin] });
    const get = async () => (await request(app).get('/api/discovery/communities?limit=20').set('Cookie', `musicsphere_session=${token}`).expect(200)).body;
    let body = await get();
    const find = (row) => body.suggestions.find(item => item.community.slug === row.slug);
    assert.equal(body.discoverable, false);
    assert.equal(find(J).basis, 'match');
    assert.deepEqual(find(J).used, ['similarity', 'artists', 'friends']);
    assert.equal(find(J).friendsHere, true);
    assert.ok(find(J).similarity > 0.99, 'my Jazz listening matches the Jazz fans');
    assert.equal(find(O).basis, 'match');
    assert.ok(find(J).score > find(O).score);
    assert.equal(find(O).friendsHere, false);
    assert.equal(find(P).basis, 'popular', 'members who did not opt in are not aggregated');
    assert.equal(find(G).basis, 'metadata', 'a Jazz genre community with 3 members falls back to its declared genre');
    assert.ok(Math.abs(find(G).score - 1) < 1e-9);
    assert.equal(find(joined), undefined, 'already joined');
    assert.equal(find(banned), undefined, 'banned');
    assert.ok(body.suggestions.every(item => !item.community.slug.startsWith('syn-')), 'synthetic communities never suggested');
    const text = JSON.stringify(body);
    for (const user of [...jazzFans, ...private_]) assert.ok(!text.includes(user.username) && !text.includes(user.id), 'no member is named');
    assert.ok(!('friends' in find(J)), 'only whether friends are members, not how many');

    // Opting in through the settings route makes the private group count.
    for (const user of private_) await db.user.update({ where: { id: user.id }, data: { discoverable: true } });
    body = await get();
    assert.equal(find(P).basis, 'match');
    // My own setting: off → on, through the API.
    await request(app).put('/api/social/settings').set('Cookie', `musicsphere_session=${token}`).set('Origin', origin).send({ discoverable: true }).expect(200);
    assert.equal((await get()).discoverable, true);
    // A friend who blocks me no longer counts as a friend.
    await db.userBlock.create({ data: { blockerId: jazzFans[3].id, blockedId: me.id } });
    body = await get();
    assert.equal(find(J).friendsHere, false);
    assert.deepEqual(find(J).used, ['similarity', 'artists']);
  } finally {
    await db.community.deleteMany({ where: { slug: { startsWith: 'fx-disc-' } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
