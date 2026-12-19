// Step 7.1: one end-to-end journey through the whole API, wired as server.ts wires it, for two
// new people: Lia publishes music, Ben finds and listens to it. Each module has its own tests;
// this one checks that they work together, with real accounts made through registration.
// A controllable clock stands in for 3 seconds of listening. Everything made here is removed.
import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { registrationService, accountFields } from '../dist/modules/auth/registration.js';
import { sessionService } from '../dist/modules/auth/sessions.js';
import { catalogService } from '../dist/modules/catalog/service.js';
import { seedDemoCatalog } from '../dist/modules/catalog/seed.js';
import { libraryService } from '../dist/modules/library/service.js';
import { listeningService } from '../dist/modules/listening/service.js';
import { pulseService } from '../dist/modules/analytics/service.js';
import { communityPulseService } from '../dist/modules/analytics/community-service.js';
import { locationService } from '../dist/modules/location/service.js';
import { recommendationService } from '../dist/modules/recommend/service.js';
import { discoveryService } from '../dist/modules/discovery/service.js';
import { socialService } from '../dist/modules/social/service.js';
import { communityService } from '../dist/modules/communities/service.js';
import { postService } from '../dist/modules/posts/service.js';
import { feedService } from '../dist/modules/feed/service.js';
import { reviewService } from '../dist/modules/reviews/service.js';
import { uploadService } from '../dist/modules/media/service.js';
import { mediaStorage } from '../dist/modules/media/storage.js';

const origin = 'http://localhost:5173';
function wav(seed, seconds = 6) {
  const data = Buffer.alloc(seconds * 8000 * 2);
  for (let i = 0; i < data.length; i += 2) data.writeInt16LE(Math.round(Math.sin((i / 2) * seed / 40) * 9000), i);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36, 'latin1'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

test('journey: register, upload, find, stream, count a listen, collect, review, discuss, follow, block, delete, sign out', async () => {
  const root = mkdtempSync(join(tmpdir(), 'musicsphere-journey-'));
  const tag = randomUUID().slice(0, 6);
  const emails = [`lia-${tag}@example.invalid`, `ben-${tag}@example.invalid`];
  let clock = Date.now();
  try {
    await seedDemoCatalog(db);
    const storage = mediaStorage(root);
    await storage.ready();
    const posts = postService(db);
    const sessions = sessionService(db);
    const app = createApp({
      catalog: catalogService(db), library: libraryService(db), listening: listeningService(db, () => clock), pulse: pulseService(db), location: locationService(db),
      recommendations: recommendationService(db), social: socialService(db), communities: communityService(db), posts, feed: feedService(db, posts),
      discovery: discoveryService(db), communityPulse: communityPulseService(db), reviews: reviewService(db), uploads: uploadService(db, storage), storage,
      updateProfile: (id, displayName) => db.user.update({ where: { id }, data: { displayName }, select: accountFields }), sessions, register: registrationService(db),
      allowedOrigins: [origin], checkDatabase: async () => {},
    });
    const guest = path => request(app).get(path);

    // 1. Both register through the API and sign in; the session cookie is HttpOnly and SameSite=Lax.
    const person = async (name, email) => {
      const username = `${name}_${tag}`;
      await request(app).post('/api/auth/register').set('Origin', origin).send({ email, username, displayName: name === 'lia' ? 'Lia' : 'Ben', password: 'correct horse battery staple' }).expect(201);
      const login = await request(app).post('/api/auth/login').set('Origin', origin).send({ email, password: 'correct horse battery staple' }).expect(200);
      const setCookie = login.headers['set-cookie'][0];
      assert.match(setCookie, /HttpOnly/i); assert.match(setCookie, /SameSite=Lax/i);
      const cookie = setCookie.split(';')[0];
      const as = (method, path) => request(app)[method](path).set('Cookie', cookie).set('Origin', origin);
      const me = (await as('get', '/api/auth/me').expect(200)).body.user;
      assert.equal(me.username, username);
      return { username, cookie, as, id: me.id };
    };
    const lia = await person('lia', emails[0]);
    const ben = await person('ben', emails[1]);

    // 2. Lia publishes a track she made; anyone can find it in the catalog.
    const title = `Harbour Lights ${tag}`;
    const upload = (await lia.as('post', '/api/uploads/tracks').field('title', title).field('artist', `Lia ${tag}`).field('genres', 'Ambient').field('rights', '1').attach('audio', wav(3), 'harbour.wav').expect(201)).body.upload;
    const track = upload.track;
    const found = (await guest(`/api/catalog/tracks?q=${encodeURIComponent(title)}`).expect(200)).body;
    assert.deepEqual(found.tracks.map(item => item.id), [track.id]);

    // 3. Ben plays it: the player probes and seeks with byte ranges, and 4 seconds of real playback
    //    of a 6-second track count one listen (rule listen-v1: half of a short track).
    await guest(track.audioUrl).set('Range', 'bytes=0-1').expect(206);
    await guest(track.audioUrl).set('Range', 'bytes=48000-').expect(206);
    const started = (await ben.as('post', '/api/listening/sessions').send({ trackId: track.id, source: 'SEARCH' }).expect(201)).body.session;
    const base = clock;
    let state;
    for (const [sequence, seconds] of [[1, 0], [2, 2], [3, 4]]) {
      clock = base + seconds * 1000;
      state = (await ben.as('post', `/api/listening/sessions/${started.id}/heartbeats`).send({ sequence, positionMs: seconds * 1000, playing: true }).expect(200)).body.session;
    }
    assert.equal(state.counted, true);
    await ben.as('post', `/api/listening/sessions/${started.id}/end`).send({}).expect(200);
    const history = (await ben.as('get', '/api/listening/history?limit=5').expect(200)).body;
    assert.equal(history.listens[0].track.id, track.id);
    assert.ok((await ben.as('get', '/api/listening/stats').expect(200)).body, 'personal statistics answer');

    // 4. Ben keeps it: a like, then a playlist he shares; a guest opens the shared playlist.
    await ben.as('put', `/api/library/likes/${track.id}`).expect(204);
    const likedNow = async () => (await ben.as('get', '/api/library').expect(200)).body.library.likedTrackIds;
    assert.deepEqual(await likedNow(), [track.id]);
    const playlist = (await ben.as('post', '/api/library/playlists').send({ title: 'Late walks' }).expect(201)).body.playlist;
    await ben.as('put', `/api/library/playlists/${playlist.id}/tracks/${track.id}`).expect(res => assert.ok([200, 204].includes(res.status)));
    await guest(`/api/playlists/${playlist.id}`).expect(404); // private until shared
    await ben.as('patch', `/api/library/playlists/${playlist.id}`).send({ isPublic: true }).expect(200);
    const shared = (await guest(`/api/playlists/${playlist.id}`).expect(200)).body.playlist;
    assert.deepEqual(shared.tracks.map(item => item.id), [track.id]);

    // 5. Ben rates it publicly; the track page's summary counts it.
    await ben.as('put', `/api/reviews/tracks/${track.id}`).send({ rating: 5, body: 'Lovely, calm.', isPublic: true }).expect(200);
    const reviews = (await guest(`/api/reviews/tracks/${track.id}`).expect(200)).body;
    assert.deepEqual([reviews.summary.count, reviews.summary.average], [1, 5]);

    // 6. Lia starts a community and posts her track; Ben follows her, joins, replies and reacts.
    const slug = `harbour-${tag}`;
    await lia.as('post', '/api/communities').send({ slug, name: 'Harbour sessions', description: 'Quiet music by the sea', type: 'USER' }).expect(201);
    const post = (await lia.as('post', `/api/communities/${slug}/posts`).send({ body: 'New one, recorded at night.', trackSlug: track.slug }).expect(201)).body.post;
    await ben.as('put', `/api/social/follows/${lia.username}`).expect(res => assert.ok([200, 204].includes(res.status)));
    await ben.as('put', `/api/communities/${slug}/membership`).expect(res => assert.ok([200, 201, 204].includes(res.status)));
    await ben.as('post', `/api/posts/${post.id}/comments`).send({ body: 'On repeat here.' }).expect(201);
    await ben.as('put', `/api/posts/${post.id}/reaction`).send({ type: 'LIKE' }).expect(res => assert.ok([200, 204].includes(res.status)));
    const comments = (await lia.as('get', `/api/posts/${post.id}/comments`).expect(200)).body;
    assert.equal(comments.comments[0].body, 'On repeat here.');

    // 7. Feeds: Ben sees Lia's post. Once Lia follows back she sees Ben's public review, but not his
    //    like: likes are private until he chooses to share them.
    const kinds = entries => entries.map(entry => `${entry.kind}:${entry.kind === 'POST' ? entry.post.body : entry.track?.slug === track.slug ? 'track' : 'other'}`);
    assert.ok(kinds((await ben.as('get', '/api/feed').expect(200)).body.entries).includes('POST:New one, recorded at night.'));
    await lia.as('put', `/api/social/follows/${ben.username}`).expect(res => assert.ok([200, 204].includes(res.status)));
    let liaFeed = kinds((await lia.as('get', '/api/feed').expect(200)).body.entries);
    assert.ok(liaFeed.includes('REVIEW:track'), `Lia's feed has Ben's review: ${liaFeed}`);
    assert.ok(!liaFeed.includes('LIKE:track'), 'likes stay private by default');
    await ben.as('put', '/api/social/settings').send({ shareLikes: true }).expect(200);
    liaFeed = kinds((await lia.as('get', '/api/feed').expect(200)).body.entries);
    assert.ok(liaFeed.includes('LIKE:track'), `after Ben shares likes, Lia sees his like: ${liaFeed}`);

    // 8. The personal and discovery views answer for a brand-new account.
    await ben.as('get', '/api/recommendations?limit=5').expect(200);
    await ben.as('get', '/api/discovery/communities').expect(200);
    const profile = (await ben.as('get', `/api/social/users/${lia.username}`).expect(200)).body;
    assert.ok(JSON.stringify(profile).includes(lia.username));

    // 9. Lia blocks Ben: his content leaves her feed and hers leaves his, both ways.
    await lia.as('put', `/api/social/blocks/${ben.username}`).expect(res => assert.ok([200, 204].includes(res.status)));
    assert.ok(!kinds((await ben.as('get', '/api/feed').expect(200)).body.entries).some(entry => entry.startsWith('POST:New one')));
    assert.ok(!kinds((await lia.as('get', '/api/feed').expect(200)).body.entries).some(entry => entry.endsWith(':track')));
    await lia.as('delete', `/api/social/blocks/${ben.username}`).expect(res => assert.ok([200, 204].includes(res.status)));

    // 10. Lia withdraws the track: it leaves the catalog, the shared playlist, likes and reviews, and its file stops streaming.
    await lia.as('delete', `/api/uploads/tracks/${track.id}`).expect(204);
    await guest(`/api/catalog/tracks/${track.slug}`).expect(404);
    await guest(track.audioUrl).expect(404);
    assert.deepEqual((await guest(`/api/playlists/${playlist.id}`).expect(200)).body.playlist.tracks, []);
    assert.deepEqual(await likedNow(), []);
    assert.equal((await guest(`/api/reviews/tracks/${track.id}`)).status === 200 ? (await guest(`/api/reviews/tracks/${track.id}`)).body.summary.count : 0, 0, 'its reviews went with it');

    // 11. Signing out ends the session on the server; the old cookie no longer works.
    for (const who of [lia, ben]) {
      await who.as('post', '/api/auth/logout').send({}).expect(204);
      await who.as('get', '/api/auth/me').expect(401);
    }
  } finally {
    const users = await db.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map(user => user.id);
    const tracks = await db.track.findMany({ where: { uploaderId: { in: ids } }, select: { id: true, artistId: true } });
    await db.community.deleteMany({ where: { ownerId: { in: ids } } });
    await db.track.deleteMany({ where: { id: { in: tracks.map(item => item.id) } } });
    await db.artist.deleteMany({ where: { id: { in: tracks.map(item => item.artistId) }, tracks: { none: {} } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
    rmSync(root, { recursive: true, force: true });
  }
});
