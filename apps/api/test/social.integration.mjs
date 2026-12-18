import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { sessionService, tokenDigest } from '../dist/modules/auth/sessions.js';
import { socialService } from '../dist/modules/social/service.js';

const origin = 'http://localhost:5173';
// Uniquely named fixture accounts; deleting them in finally cascades their
// sessions, follows and blocks. Nothing else in the database is removed.
test('live social: follows, friends, blocks, visibility, constraints and concurrency', async () => {
  const userIds = [];
  try {
    const account = async (dataOrigin = 'REAL') => {
      const username = `fx_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username, displayName: `Fixture ${username}`, passwordHash: 'not-a-login-hash', dataOrigin } });
      userIds.push(user.id);
      const token = randomBytes(32).toString('hex');
      await db.session.create({ data: { userId: user.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
      return { user, cookie: `musicsphere_session=${token}` };
    };
    const [ani, ben, cat] = [await account(), await account(), await account()];
    const synthetic = await account('SYNTHETIC');
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), social: socialService(db), allowedOrigins: [origin] });
    const as = (who, method, path) => request(app)[method](`/api/social${path}`).set('Cookie', who.cookie).set('Origin', origin);
    const me = async who => (await as(who, 'get', '/me').expect(200)).body.social;
    const names = list => list.map(person => person.username);
    const profile = async (who, other) => (await as(who, 'get', `/users/${other.user.username}`).expect(200)).body.profile;

    // Following is idempotent; mutual follows make friends.
    await as(ani, 'put', `/follows/${ben.user.username}`).expect(204);
    await as(ani, 'put', `/follows/${ben.user.username}`).expect(204);
    assert.deepEqual(names((await me(ani)).following), [ben.user.username]);
    assert.deepEqual((await me(ani)).friends, []);
    await as(ben, 'put', `/follows/${ani.user.username}`).expect(204);
    assert.deepEqual(names((await me(ani)).friends), [ben.user.username]);
    assert.deepEqual(names((await me(ben)).friends), [ani.user.username]);
    const seen = await profile(cat, ani);
    assert.equal(seen.followerCount, 1);
    assert.equal(seen.followingCount, 1);
    assert.deepEqual(seen.relationship, { self: false, following: false, followedBy: false, friends: false, blocking: false });
    assert.equal('email' in seen, false);
    assert.deepEqual((await profile(ani, ben)).relationship, { self: false, following: true, followedBy: true, friends: true, blocking: false });
    assert.equal((await profile(ani, ani)).relationship.self, true);

    // Self-follow, unknown and synthetic accounts are refused.
    await as(ani, 'put', `/follows/${ani.user.username}`).expect(400);
    await as(ani, 'put', '/follows/nobody_here_xyz').expect(404);
    await as(ani, 'put', `/follows/${synthetic.user.username}`).expect(404);
    await as(ani, 'get', `/users/${synthetic.user.username}`).expect(404);

    // A block removes follows both ways, hides the blocker and stops new follows either way.
    await as(cat, 'put', `/follows/${ani.user.username}`).expect(204);
    await as(ani, 'put', `/blocks/${cat.user.username}`).expect(204);
    await as(ani, 'put', `/blocks/${cat.user.username}`).expect(204);
    assert.deepEqual(names((await me(ani)).followers), [ben.user.username]);
    assert.deepEqual(names((await me(ani)).blocked), [cat.user.username]);
    await as(cat, 'get', `/users/${ani.user.username}`).expect(404);
    await as(cat, 'put', `/follows/${ani.user.username}`).expect(404);
    assert.equal((await as(ani, 'put', `/follows/${cat.user.username}`).expect(409)).body.error.code, 'BLOCKED');
    assert.equal((await profile(ani, cat)).relationship.blocking, true);
    await as(ani, 'put', `/blocks/${ani.user.username}`).expect(400);

    // Unblocking does not restore follows.
    await as(ani, 'delete', `/blocks/${cat.user.username}`).expect(204);
    assert.deepEqual((await me(ani)).blocked, []);
    assert.deepEqual(names((await me(ani)).followers), [ben.user.username]);
    await as(cat, 'get', `/users/${ani.user.username}`).expect(200);
    await as(ani, 'delete', `/follows/${ben.user.username}`).expect(204);
    await as(ani, 'delete', `/follows/${ben.user.username}`).expect(204);
    assert.deepEqual((await me(ani)).friends, []);

    // The database itself refuses self-edges, even if the API were bypassed.
    await assert.rejects(db.userFollow.create({ data: { followerId: ani.user.id, followedId: ani.user.id } }));
    await assert.rejects(db.userBlock.create({ data: { blockerId: ani.user.id, blockedId: ani.user.id } }));

    // Race: a follow and a block between the same people, many times in parallel.
    // Whatever order they run in, no follow may survive while a block exists.
    for (let round = 0; round < 15; round++) {
      await as(ben, 'delete', `/blocks/${cat.user.username}`).expect(204);
      await Promise.allSettled([as(cat, 'put', `/follows/${ben.user.username}`), as(ben, 'put', `/blocks/${cat.user.username}`), as(cat, 'put', `/follows/${ben.user.username}`)]);
      const blocked = await db.userBlock.count({ where: { blockerId: ben.user.id, blockedId: cat.user.id } });
      const follows = await db.userFollow.count({ where: { OR: [{ followerId: cat.user.id, followedId: ben.user.id }, { followerId: ben.user.id, followedId: cat.user.id }] } });
      assert.equal(blocked, 1);
      assert.equal(follows, 0);
    }

    // Deleting an account removes its edges (cascade).
    await db.user.delete({ where: { id: ben.user.id } });
    userIds.splice(userIds.indexOf(ben.user.id), 1);
    assert.deepEqual((await me(ani)).followers, []);
    assert.equal(await db.userBlock.count({ where: { blockedId: cat.user.id } }), 0);
  } finally {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});
