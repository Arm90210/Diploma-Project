import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { sessionService, tokenDigest } from '../dist/modules/auth/sessions.js';
import { postService } from '../dist/modules/posts/service.js';
import { feedService } from '../dist/modules/feed/service.js';
import { reviewService } from '../dist/modules/reviews/service.js';
import { socialService } from '../dist/modules/social/service.js';
import { seedDemoCatalog } from '../dist/modules/catalog/seed.js';

// Fixture accounts and a fixture track are removed in finally; reviews, follows and blocks cascade.
// Reviewing a track of its own means no other data can change the numbers checked here.
test('live reviews: one per person, private by default, public counts only, blocks, feed and real data only', async () => {
  const ids = [];
  let artistId = null;
  try {
    await seedDemoCatalog(db);
    const tag = randomUUID().slice(0, 8);
    const artist = await db.artist.create({ data: { name: `Review fixture ${tag}` } });
    artistId = artist.id;
    const track = await db.track.create({ data: { slug: `rv-fixture-${tag}`, title: 'Review fixture', artistId, durationMs: 24_000, audioKey: `fixtures/rv-${tag}.wav`, rightsStatement: 'Test fixture' }, select: { id: true, slug: true } });
    const origin = 'http://localhost:5173';
    const posts = postService(db);
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), reviews: reviewService(db), social: socialService(db), feed: feedService(db, posts), posts, allowedOrigins: [origin] });
    const account = async (label, dataOrigin = 'REAL') => {
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username: `rv_${randomUUID().slice(0, 8)}`, displayName: `Reviewer ${label}`, passwordHash: 'not-a-login-hash', dataOrigin } });
      ids.push(user.id);
      const token = randomBytes(32).toString('hex');
      await db.session.create({ data: { userId: user.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
      const as = (method, path) => request(app)[method](path).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin);
      return { user, as };
    };
    const [ana, ben, cai] = [await account('Ana'), await account('Ben'), await account('Cai')];
    const path = `/api/reviews/tracks/${track.id}`;
    const guest = () => request(app).get(path);
    const baseline = (await guest().expect(200)).body.summary;
    assert.equal(baseline.count, 0);

    // Visibility is always an explicit choice; a private review is its author's alone.
    await ana.as('put', path).send({ rating: 2, body: 'Not for me', isPublic: false }).expect(200);
    assert.deepEqual((await guest().expect(200)).body, { summary: { count: 0, average: null, distribution: [0, 0, 0, 0, 0] }, mine: null, reviews: [] });
    const own = (await ana.as('get', path).expect(200)).body;
    assert.deepEqual([own.mine.rating, own.mine.body, own.mine.isPublic, own.reviews.length, own.summary.count], [2, 'Not for me', false, 0, 0]);
    assert.equal((await ben.as('get', path).expect(200)).body.mine, null);

    // One review per person: saving again replaces it. Public reviews count and are listed newest first.
    await ana.as('put', path).send({ rating: 5, body: 'Grew on me', isPublic: true }).expect(200);
    assert.equal(await db.review.count({ where: { userId: ana.user.id } }), 1);
    await ben.as('put', path).send({ rating: 4, isPublic: true }).expect(200);
    await cai.as('put', path).send({ rating: 1, body: 'secret', isPublic: false }).expect(200);
    const open = (await guest().expect(200)).body;
    assert.deepEqual(open.summary, { count: 2, average: 4.5, distribution: [0, 0, 0, 1, 1] });
    assert.deepEqual(open.reviews.map(review => [review.author.displayName, review.rating, review.body, review.mine]), [['Reviewer Ben', 4, '', false], ['Reviewer Ana', 5, 'Grew on me', false]]);
    assert.deepEqual(Object.keys(open.reviews[0].author).sort(), ['displayName', 'username']);
    assert.ok(!JSON.stringify(open).includes('secret'), 'a private review never appears to others');
    assert.equal((await ana.as('get', path).expect(200)).body.reviews.find(review => review.mine)?.author.username, ana.user.username);

    // Ownership: nobody can change or delete someone else's review; DELETE only ever removes your own.
    await ben.as('delete', path).expect(204);
    assert.equal((await ana.as('get', path).expect(200)).body.mine.rating, 5);
    await ben.as('put', path).send({ rating: 3, isPublic: true }).expect(200);
    assert.equal((await ana.as('get', path).expect(200)).body.mine.rating, 5, 'saving writes the caller’s own row only');

    // Blocks hide reviews both ways in the list; the public numbers stay the same for everyone.
    await ana.as('put', `/api/social/blocks/${cai.user.username}`).expect(204);
    const forCai = (await cai.as('get', path).expect(200)).body;
    assert.deepEqual(forCai.reviews.map(review => review.author.username), [ben.user.username]);
    assert.equal(forCai.summary.count, 2);
    assert.deepEqual((await ana.as('get', path).expect(200)).body.reviews.map(review => review.author.username), [ben.user.username, ana.user.username]);

    // Feed: a follower sees public reviews of people they follow; private ones never appear.
    await cai.as('put', `/api/social/follows/${ben.user.username}`).expect(204);
    const feed = (await cai.as('get', '/api/feed').expect(200)).body.entries.filter(entry => entry.kind === 'REVIEW');
    assert.deepEqual(feed.map(entry => [entry.person.username, entry.track.slug, entry.rating]), [[ben.user.username, track.slug, 3]]);
    await ben.as('put', path).send({ rating: 3, isPublic: false }).expect(200);
    assert.equal((await cai.as('get', '/api/feed').expect(200)).body.entries.filter(entry => entry.kind === 'REVIEW').length, 0);
    const profile = (await ben.as('get', `/api/feed?user=${ana.user.username}`).expect(200)).body.entries.filter(entry => entry.kind === 'REVIEW');
    assert.deepEqual(profile.map(entry => entry.body), ['Grew on me']);
    await cai.as('get', `/api/feed?user=${ana.user.username}`).expect(404);

    // The database enforces the range even if the API were bypassed.
    await assert.rejects(db.review.update({ where: { userId_trackId: { userId: ana.user.id, trackId: track.id } }, data: { rating: 6 } }), /Review_rating_range|check constraint/i);

    // Real data only: synthetic tracks cannot be reviewed and synthetic accounts' reviews never count.
    const synthetic = await db.track.findFirst({ where: { dataOrigin: 'SYNTHETIC' }, select: { id: true } });
    if (synthetic) {
      await ana.as('put', `/api/reviews/tracks/${synthetic.id}`).send({ rating: 5, isPublic: true }).expect(404);
      await request(app).get(`/api/reviews/tracks/${synthetic.id}`).expect(404);
    }
    const bot = await account('synthetic', 'SYNTHETIC');
    await db.review.create({ data: { userId: bot.user.id, trackId: track.id, rating: 1, isPublic: true } });
    assert.equal((await guest().expect(200)).body.summary.count, 1); // Ana's only (Ben's is private now)
    await request(app).get(`/api/reviews/tracks/${randomUUID()}`).expect(404);

    // Deleting your review removes it from the numbers at once.
    await ana.as('delete', path).expect(204);
    assert.deepEqual((await guest().expect(200)).body.summary, { count: 0, average: null, distribution: [0, 0, 0, 0, 0] });
  } finally {
    await db.user.deleteMany({ where: { id: { in: ids } } });
    if (artistId) { await db.track.deleteMany({ where: { artistId } }); await db.artist.delete({ where: { id: artistId } }); }
    await db.$disconnect();
  }
});
