import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { sessionService, tokenDigest } from '../dist/modules/auth/sessions.js';
import { communityService } from '../dist/modules/communities/service.js';
import { socialService } from '../dist/modules/social/service.js';

const origin = 'http://localhost:5173';
// Fixture accounts and communities with unique names; both are removed in finally
// (communities first: their owner is RESTRICT). Nothing else is deleted.
test('live communities: create, roles, join/leave history, ownership, blocks, constraints and concurrency', async () => {
  const userIds = [];
  const slugs = [];
  const slug = () => { const value = `fx-${randomUUID().slice(0, 13)}`; slugs.push(value); return value; };
  try {
    const account = async () => {
      const username = `fx_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username, displayName: `Fixture ${username}`, passwordHash: 'not-a-login-hash' } });
      userIds.push(user.id);
      const token = randomBytes(32).toString('hex');
      await db.session.create({ data: { userId: user.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
      return { user, cookie: `musicsphere_session=${token}` };
    };
    const [owner, ben, cat] = [await account(), await account(), await account()];
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), communities: communityService(db), social: socialService(db), allowedOrigins: [origin] });
    const as = (who, method, path) => request(app)[method](`/api/communities${path}`).set('Cookie', who.cookie).set('Origin', origin);
    const members = async (who, s) => (await as(who, 'get', `/${s}/members`).expect(200)).body.members.map(m => [m.username, m.role]);
    const periods = (s, who) => db.membershipPeriod.findMany({ where: { community: { slug: s }, userId: who.user.id }, orderBy: { joinedAt: 'asc' } });

    // Create: the creator becomes the single owner with an open period.
    const s1 = slug();
    const created = (await as(owner, 'post', '').send({ slug: s1, name: '  Fixture Jazz  ', description: 'Hello', type: 'USER' }).expect(201)).body.community;
    assert.equal(created.name, 'Fixture Jazz');
    assert.equal(created.myRole, 'OWNER');
    assert.equal(created.memberCount, 1);
    assert.deepEqual(created.owner, { username: owner.user.username, displayName: owner.user.displayName });
    assert.equal((await periods(s1, owner)).length, 1);
    assert.equal((await as(ben, 'post', '').send({ slug: s1, name: 'Copy', type: 'USER' }).expect(409)).body.error.code, 'SLUG_TAKEN');

    // Genre community needs an existing genre; unknown targets are refused.
    const genre = await db.genre.findFirst({ select: { id: true, name: true } });
    if (genre) {
      const s2 = slug();
      const g = (await as(ben, 'post', '').send({ slug: s2, name: 'Genre fans', type: 'GENRE', genreId: genre.id }).expect(201)).body.community;
      assert.deepEqual(g.target, { kind: 'GENRE', id: genre.id, name: genre.name });
      await as(ben, 'delete', `/${s2}`).expect(204);
    }
    await as(ben, 'post', '').send({ slug: slug(), name: 'Ghost', type: 'ARTIST', artistId: randomUUID() }).expect(404);

    // Join/leave are idempotent and keep history: two joins, one leave → two periods, one closed.
    await as(ben, 'put', `/${s1}/membership`).expect(204);
    await as(ben, 'put', `/${s1}/membership`).expect(204);
    await as(ben, 'delete', `/${s1}/membership`).expect(204);
    await as(ben, 'delete', `/${s1}/membership`).expect(204);
    await as(ben, 'put', `/${s1}/membership`).expect(204);
    const benPeriods = await periods(s1, ben);
    assert.equal(benPeriods.length, 2);
    assert.ok(benPeriods[0].leftAt && benPeriods[0].leftAt >= benPeriods[0].joinedAt);
    assert.equal(benPeriods[1].leftAt, null);
    assert.equal((await as(ben, 'get', `/${s1}`).expect(200)).body.community.myRole, 'MEMBER');

    // Only the owner edits, deletes and manages roles.
    await as(ben, 'patch', `/${s1}`).send({ name: 'Hijack' }).expect(403);
    await as(ben, 'delete', `/${s1}`).expect(403);
    await as(ben, 'put', `/${s1}/members/${ben.user.username}/role`).send({ role: 'MODERATOR' }).expect(403);
    assert.equal((await as(owner, 'patch', `/${s1}`).send({ description: 'Updated' }).expect(200)).body.community.description, 'Updated');
    await as(owner, 'put', `/${s1}/members/${ben.user.username}/role`).send({ role: 'MODERATOR' }).expect(204);
    await as(owner, 'put', `/${s1}/members/${cat.user.username}/role`).send({ role: 'MODERATOR' }).expect(404);
    await as(owner, 'put', `/${s1}/members/${owner.user.username}/role`).send({ role: 'MEMBER' }).expect(400);
    assert.deepEqual(await members(cat, s1), [[owner.user.username, 'OWNER'], [ben.user.username, 'MODERATOR']]);

    // The owner must transfer before leaving; afterwards the old owner is a moderator.
    assert.equal((await as(owner, 'delete', `/${s1}/membership`).expect(409)).body.error.code, 'OWNER_MUST_TRANSFER');
    await as(owner, 'put', `/${s1}/owner/${cat.user.username}`).expect(404);
    await as(owner, 'put', `/${s1}/owner/${ben.user.username}`).expect(204);
    assert.deepEqual(await members(cat, s1), [[ben.user.username, 'OWNER'], [owner.user.username, 'MODERATOR']]);
    assert.equal((await db.community.findUnique({ where: { slug: s1 }, select: { ownerId: true } })).ownerId, ben.user.id);
    await as(owner, 'delete', `/${s1}/membership`).expect(204);
    assert.notEqual((await periods(s1, owner))[0].leftAt, null);

    // Someone who blocked you is left out of member lists and as owner.
    await request(app).put(`/api/social/blocks/${cat.user.username}`).set('Cookie', ben.cookie).set('Origin', origin).expect(204);
    assert.deepEqual(await members(cat, s1), []);
    assert.equal((await as(cat, 'get', `/${s1}`).expect(200)).body.community.owner, null);
    assert.equal((await as(owner, 'get', `/${s1}`).expect(200)).body.community.owner.username, ben.user.username);

    // List: search, mine, member counts and my role.
    await as(cat, 'put', `/${s1}/membership`).expect(204);
    const listed = (await as(cat, 'get', `?q=fixture jazz&mine=true`).expect(200)).body.communities;
    assert.deepEqual(listed.map(c => [c.slug, c.memberCount, c.myRole]), [[s1, 2, 'MEMBER']]);

    // The database refuses invalid rows even if the API were bypassed.
    const community = await db.community.findUnique({ where: { slug: s1 }, select: { id: true } });
    await assert.rejects(db.communityMember.update({ where: { communityId_userId: { communityId: community.id, userId: cat.user.id } }, data: { role: 'OWNER' } })); // second owner
    await assert.rejects(db.membershipPeriod.create({ data: { communityId: community.id, userId: cat.user.id } })); // second open period
    await assert.rejects(db.community.create({ data: { slug: 'Bad Slug', name: 'x', type: 'USER', ownerId: cat.user.id } }));
    await assert.rejects(db.community.create({ data: { slug: slug(), name: 'x', type: 'ARTIST', ownerId: cat.user.id } })); // ARTIST without artist
    await assert.rejects(db.membershipPeriod.create({ data: { communityId: community.id, userId: owner.user.id, joinedAt: new Date(), leftAt: new Date(Date.now() - 60_000) } }));

    // Concurrency: parallel joins and leaves never leave two open periods or a member without one.
    for (let round = 0; round < 10; round++) {
      await Promise.allSettled([as(owner, 'put', `/${s1}/membership`), as(owner, 'put', `/${s1}/membership`), as(owner, 'delete', `/${s1}/membership`), as(owner, 'put', `/${s1}/membership`)]);
      const isMember = await db.communityMember.count({ where: { communityId: community.id, userId: owner.user.id } });
      const open = await db.membershipPeriod.count({ where: { communityId: community.id, userId: owner.user.id, leftAt: null } });
      assert.equal(open, isMember);
    }

    // Deleting the community removes its members and history.
    await as(ben, 'delete', `/${s1}`).expect(204);
    assert.equal(await db.membershipPeriod.count({ where: { communityId: community.id } }), 0);
    await as(cat, 'get', `/${s1}`).expect(404);
  } finally {
    await db.community.deleteMany({ where: { slug: { in: slugs } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});
