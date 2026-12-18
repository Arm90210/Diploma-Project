import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { sessionService, tokenDigest } from '../dist/modules/auth/sessions.js';
import { communityService } from '../dist/modules/communities/service.js';
import { postService } from '../dist/modules/posts/service.js';
import { feedService } from '../dist/modules/feed/service.js';
import { socialService } from '../dist/modules/social/service.js';

const origin = 'http://localhost:5173';
// Fixture accounts and communities with unique names; both are removed in finally. Likes of
// catalog tracks by fixture accounts cascade with the accounts.
test('live feed: sources, sharing setting, blocks, profiles, paging and real-only data', async () => {
  const userIds = [];
  const slugs = [];
  try {
    const account = async () => {
      const username = `fx_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username, displayName: `Fixture ${username}`, passwordHash: 'not-a-login-hash' } });
      userIds.push(user.id);
      const token = randomBytes(32).toString('hex');
      await db.session.create({ data: { userId: user.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
      return { user, name: username, cookie: `musicsphere_session=${token}` };
    };
    const [me, friend, stranger, member] = [await account(), await account(), await account(), await account()];
    const posts = postService(db);
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), communities: communityService(db), posts, feed: feedService(db, posts), social: socialService(db), allowedOrigins: [origin] });
    const as = (who, method, path) => request(app)[method](`/api${path}`).set('Cookie', who.cookie).set('Origin', origin);
    const feed = async (who, query = '') => (await as(who, 'get', `/feed${query}`).expect(200)).body;
    const kinds = entries => entries.map(e => e.kind === 'POST' ? `post:${e.post.body}` : `like:${e.person.username}:${e.track.slug}`);
    const community = async (owner) => { const slug = `fx-${randomUUID().slice(0, 13)}`; slugs.push(slug); await as(owner, 'post', '/communities').send({ slug, name: 'Fixture feed', type: 'USER' }).expect(201); return slug; };
    const post = async (who, slug, body) => { await as(who, 'post', `/communities/${slug}/posts`).send({ body }).expect(201); await new Promise(resolve => setTimeout(resolve, 5)); };
    const tracks = await db.track.findMany({ where: { dataOrigin: 'REAL' }, select: { id: true, slug: true }, take: 2, orderBy: { slug: 'asc' } });
    const synthetic = await db.track.findFirst({ where: { dataOrigin: 'SYNTHETIC' }, select: { id: true } });
    assert.ok(tracks.length === 2, 'needs two catalog tracks');

    // Settings: off by default, validated, only your own.
    assert.deepEqual((await as(friend, 'get', '/social/settings').expect(200)).body.settings, { shareLikes: false, discoverable: false });
    await as(friend, 'put', '/social/settings').send({ shareLikes: 'yes' }).expect(400);
    await as(friend, 'put', '/social/settings').send({ shareLikes: true, other: 1 }).expect(400);
    await as(friend, 'put', '/social/settings').set('Origin', 'https://evil.invalid').send({ shareLikes: true }).expect(403);

    // Sources: my communities' posts and posts by people I follow anywhere; not strangers elsewhere.
    const mine = await community(member);
    const theirs = await community(stranger);
    await as(me, 'put', `/communities/${mine}/membership`).expect(204);
    await as(friend, 'put', `/communities/${theirs}/membership`).expect(204);
    await as(me, 'put', `/social/follows/${friend.name}`).expect(204);
    await post(member, mine, 'member in my community');
    await post(stranger, theirs, 'stranger elsewhere');
    await post(friend, theirs, 'friend elsewhere');
    await db.like.create({ data: { userId: friend.user.id, trackId: tracks[0].id } });
    if (synthetic) await db.like.create({ data: { userId: friend.user.id, trackId: synthetic.id } });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(kinds((await feed(me)).entries), ['post:friend elsewhere', 'post:member in my community']);

    // Likes appear only once the person shares them, and only REAL tracks.
    assert.deepEqual((await as(friend, 'put', '/social/settings').send({ shareLikes: true }).expect(200)).body.settings, { shareLikes: true, discoverable: false }, 'one setting changes, the other stays');
    assert.deepEqual(kinds((await feed(me)).entries), [`like:${friend.name}:${tracks[0].slug}`, 'post:friend elsewhere', 'post:member in my community']);
    // Not to non-followers' feeds; on the profile, only while shared (always to yourself).
    assert.deepEqual(kinds((await feed(stranger)).entries), ['post:friend elsewhere', 'post:stranger elsewhere']);
    assert.deepEqual(kinds((await feed(stranger, `?user=${friend.name}`)).entries), [`like:${friend.name}:${tracks[0].slug}`, 'post:friend elsewhere']);
    await as(friend, 'put', '/social/settings').send({ shareLikes: false }).expect(200);
    assert.deepEqual(kinds((await feed(stranger, `?user=${friend.name}`)).entries), ['post:friend elsewhere']);
    assert.deepEqual(kinds((await feed(friend, `?user=${friend.name}`)).entries).length, 2);
    assert.deepEqual(kinds((await feed(me)).entries), ['post:friend elsewhere', 'post:member in my community']);

    // Posts carry the viewer's own reaction state like everywhere else.
    const entry = (await feed(me)).entries[0];
    assert.equal(entry.post.mine, false);
    assert.deepEqual(entry.post.community.slug, theirs);

    // Deleted posts and unfollowing drop out.
    const friendPost = entry.post.id;
    await as(friend, 'delete', `/posts/${friendPost}`).expect(204);
    assert.deepEqual(kinds((await feed(me)).entries), ['post:member in my community']);
    await post(friend, theirs, 'friend again');
    await as(me, 'delete', `/social/follows/${friend.name}`).expect(204);
    assert.deepEqual(kinds((await feed(me)).entries), ['post:member in my community']);

    // Blocks hide everything both ways, also on profiles (404, not revealed).
    await as(me, 'put', `/social/follows/${friend.name}`).expect(204);
    await request(app).put(`/api/social/blocks/${me.name}`).set('Cookie', member.cookie).set('Origin', origin).expect(204);
    assert.deepEqual(kinds((await feed(me)).entries), ['post:friend again']);
    await as(me, 'get', `/feed?user=${member.name}`).expect(404);
    await as(member, 'get', `/feed?user=${me.name}`).expect(404);
    await request(app).delete(`/api/social/blocks/${me.name}`).set('Cookie', member.cookie).set('Origin', origin).expect(204);

    // Paging: a stable cursor walks every entry exactly once, newest first.
    for (let i = 0; i < 7; i++) await post(member, mine, `page ${i}`);
    const all = [];
    let cursor = '';
    for (let round = 0; round < 10; round++) {
      const page = await feed(me, `?limit=3${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`);
      all.push(...kinds(page.entries));
      if (!page.next) break;
      cursor = page.next;
    }
    assert.deepEqual(all, ['post:page 6', 'post:page 5', 'post:page 4', 'post:page 3', 'post:page 2', 'post:page 1', 'post:page 0', 'post:friend again', 'post:member in my community']);

    // Inputs and sessions.
    for (const bad of ['?limit=0', '?limit=51', '?before=yesterday', '?user=Bad Name', '?other=1']) await as(me, 'get', `/feed${bad}`).expect(400);
    await as(me, 'get', `/feed?user=fx_nobody_${randomUUID().slice(0, 8)}`).expect(404);
    await request(app).get('/api/feed').expect(401);
    const syntheticUser = await db.user.findFirst({ where: { dataOrigin: 'SYNTHETIC' }, select: { username: true } });
    if (syntheticUser) await as(me, 'get', `/feed?user=${syntheticUser.username}`).expect(404);
  } finally {
    await db.community.deleteMany({ where: { slug: { in: slugs } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});
