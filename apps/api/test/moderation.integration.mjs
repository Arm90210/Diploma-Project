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
import { socialService } from '../dist/modules/social/service.js';
import { POSTS_PER_HOUR } from '../dist/modules/posts/contract.js';

const origin = 'http://localhost:5173';
// Fixture accounts and communities with unique names; both are removed in finally
// (communities first: their owner is RESTRICT; bans, reports and content cascade).
test('live moderation: removal by rank, bans, reports and posting limits', async () => {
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
    const [ann, mo, ben, cat, out] = [await account(), await account(), await account(), await account(), await account()];
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), communities: communityService(db), posts: postService(db), social: socialService(db), allowedOrigins: [origin] });
    const as = (who, method, path) => request(app)[method](`/api${path}`).set('Cookie', who.cookie).set('Origin', origin);
    const slug = `fx-${randomUUID().slice(0, 13)}`;
    slugs.push(slug);
    const c = `/communities/${slug}`;
    await as(ann, 'post', '/communities').send({ slug, name: 'Fixture moderation', type: 'USER' }).expect(201);
    for (const who of [mo, ben, cat]) await as(who, 'put', `${c}/membership`).expect(204);
    await as(ann, 'put', `${c}/members/${mo.name}/role`).send({ role: 'MODERATOR' }).expect(204);
    const post = async (who, body) => (await as(who, 'post', `${c}/posts`).send({ body }).expect(201)).body.post;
    const comment = async (who, postId, body, parentId) => (await as(who, 'post', `/posts/${postId}/comments`).send({ body, ...(parentId ? { parentId } : {}) }).expect(201)).body.comment;
    const community = await db.community.findUnique({ where: { slug }, select: { id: true } });

    // Removal by rank: moderators remove members' content, the owner also moderators'; nobody removes upward.
    const p1 = await post(ben, 'Ben post');
    const c1 = await comment(cat, p1.id, 'Cat comment');
    await comment(ben, p1.id, 'Ben reply', c1.id);
    const c2 = await comment(mo, p1.id, 'Mod comment');
    const annPost = await post(ann, 'Owner post');
    await as(cat, 'delete', `/posts/${p1.id}`).expect(403);
    await as(ben, 'delete', `/comments/${c2.id}`).expect(403);
    await as(mo, 'delete', `/posts/${annPost.id}`).expect(403);
    await as(mo, 'delete', `/comments/${c1.id}`).expect(204);
    await as(ann, 'delete', `/comments/${c2.id}`).expect(204);
    const thread = (await as(ben, 'get', `/posts/${p1.id}/comments`).expect(200)).body.comments;
    assert.deepEqual(thread.map(t => [t.deleted, t.removed, t.body, t.replies.length]), [[true, true, null, 1]]);
    assert.equal((await db.postComment.findUnique({ where: { id: c1.id } })).deletedById, mo.user.id);
    // An author deleting their own comment is not a removal.
    const own = await comment(cat, p1.id, 'Mine');
    await comment(ben, p1.id, 'Reply to mine', own.id);
    await as(cat, 'delete', `/comments/${own.id}`).expect(204);
    assert.deepEqual((await as(ben, 'get', `/posts/${p1.id}/comments`).expect(200)).body.comments.map(t => t.removed), [true, false]);

    // A former member counts as a member; a block cannot shield content from removal.
    const p2 = await post(cat, 'Cat post');
    await request(app).put(`/api/social/blocks/${mo.name}`).set('Cookie', cat.cookie).set('Origin', origin).expect(204);
    await as(mo, 'get', `/posts/${p2.id}`).expect(404);
    await as(mo, 'delete', `/posts/${p2.id}`).expect(204);
    await request(app).delete(`/api/social/blocks/${mo.name}`).set('Cookie', cat.cookie).set('Origin', origin).expect(204);
    await as(ben, 'delete', `${c}/membership`).expect(204);
    await as(mo, 'delete', `/posts/${p1.id}`).expect(204);
    await as(ben, 'put', `${c}/membership`).expect(204);
    await as(ben, 'get', `/posts/${p1.id}`).expect(404);
    assert.equal((await db.communityPost.findUnique({ where: { id: p1.id } })).deletedById, mo.user.id);

    // Bans: only moderators and the owner, only downward, never yourself; a ban ends membership and refuses rejoining.
    await as(cat, 'put', `${c}/bans/${ben.name}`).expect(403);
    await as(mo, 'put', `${c}/bans/${ann.name}`).expect(403);
    await as(mo, 'put', `${c}/bans/${mo.name}`).expect(400);
    await as(mo, 'put', `${c}/bans/fx_nobody_${randomUUID().slice(0, 8)}`).expect(404);
    await as(ann, 'put', `${c}/members/${ben.name}/role`).send({ role: 'MODERATOR' }).expect(204);
    await as(mo, 'put', `${c}/bans/${ben.name}`).expect(403); // moderator over moderator
    await as(ann, 'put', `${c}/members/${ben.name}/role`).send({ role: 'MEMBER' }).expect(204);
    await as(ann, 'put', `${c}/bans/${mo.name}`).expect(204);
    await as(ann, 'put', `${c}/bans/${mo.name}`).expect(204); // idempotent
    assert.equal((await as(mo, 'put', `${c}/membership`).expect(403)).body.error.code, 'BANNED');
    assert.equal((await as(mo, 'post', `${c}/posts`).send({ body: 'Still here?' }).expect(403)).body.error.code, 'MEMBERS_ONLY');
    await as(mo, 'get', `${c}/bans`).expect(403);
    await as(cat, 'get', `${c}/bans`).expect(403);
    const moPeriods = await db.membershipPeriod.findMany({ where: { communityId: community.id, userId: mo.user.id } });
    assert.ok(moPeriods.length === 1 && moPeriods[0].leftAt);
    assert.equal(await db.communityMember.count({ where: { communityId: community.id, userId: mo.user.id } }), 0);
    // A non-member can be banned before they ever join; lifting the ban lets them in.
    await as(ann, 'put', `${c}/members/${cat.name}/role`).send({ role: 'MODERATOR' }).expect(204);
    await as(cat, 'put', `${c}/bans/${out.name}`).expect(204);
    await as(out, 'put', `${c}/membership`).expect(403);
    const bans = (await as(ann, 'get', `${c}/bans`).expect(200)).body.bans;
    assert.deepEqual(bans.map(b => [b.username, b.bannedBy.username]).sort(), [[mo.name, ann.name], [out.name, cat.name]].sort());
    await as(cat, 'delete', `${c}/bans/${out.name}`).expect(204);
    await as(cat, 'delete', `${c}/bans/${out.name}`).expect(204);
    await as(out, 'put', `${c}/membership`).expect(204);
    await as(out, 'delete', `${c}/membership`).expect(204);
    await as(ann, 'put', `${c}/members/${cat.name}/role`).send({ role: 'MEMBER' }).expect(204);

    // Reports: anyone who can see the content, never their own, one open report each; moderators only read them.
    const p3 = await post(ben, 'Buy cheap followers');
    await as(ben, 'post', `/posts/${p3.id}/report`).send({ reason: 'SPAM' }).expect(400);
    await as(out, 'post', `/posts/${p3.id}/report`).send({ reason: 'SPAM', note: 'Ads' }).expect(204);
    await as(out, 'post', `/posts/${p3.id}/report`).send({ reason: 'OTHER' }).expect(204);
    await as(cat, 'post', `/posts/${p3.id}/report`).send({ reason: 'SPAM' }).expect(204);
    assert.equal(await db.contentReport.count({ where: { postId: p3.id } }), 2);
    await as(cat, 'get', `${c}/reports`).expect(403);
    let open = (await as(ann, 'get', `${c}/reports`).expect(200)).body.reports;
    assert.deepEqual(open.map(r => [r.reporter.username, r.reason, r.note, r.target.kind, r.target.body, r.target.author.username]), [[out.name, 'SPAM', 'Ads', 'POST', 'Buy cheap followers', ben.name], [cat.name, 'SPAM', '', 'POST', 'Buy cheap followers', ben.name]]);
    // DISMISS closes every open report on that content; resolving again is refused.
    await as(ben, 'put', `/reports/${open[0].id}`).send({ action: 'DISMISS' }).expect(403);
    await as(ann, 'put', `/reports/${open[0].id}`).send({ action: 'DISMISS' }).expect(204);
    assert.equal((await as(ann, 'put', `/reports/${open[1].id}`).send({ action: 'REMOVE' }).expect(409)).body.error.code, 'RESOLVED');
    assert.deepEqual((await as(ann, 'get', `${c}/reports`).expect(200)).body.reports, []);
    const resolved = (await as(ann, 'get', `${c}/reports?status=RESOLVED`).expect(200)).body.reports;
    assert.deepEqual(resolved.map(r => [r.resolution, r.resolvedBy.username]), [['DISMISSED', ann.name], ['DISMISSED', ann.name]]);
    await as(ann, 'get', `/posts/${p3.id}`).expect(200);
    // After a dismissal the same person may report again.
    await as(out, 'post', `/posts/${p3.id}/report`).send({ reason: 'SPAM' }).expect(204);
    // REMOVE deletes the content and closes its reports as REMOVED.
    const c3 = await comment(ben, annPost.id, 'Rude words');
    await as(out, 'post', `/comments/${c3.id}/report`).send({ reason: 'HARASSMENT' }).expect(204);
    await as(cat, 'post', `/comments/${c3.id}/report`).send({ reason: 'HATE' }).expect(204);
    open = (await as(ann, 'get', `${c}/reports`).expect(200)).body.reports;
    const onComment = open.filter(r => r.target.kind === 'COMMENT');
    assert.deepEqual(onComment.map(r => [r.target.id, r.target.postId]), [[c3.id, annPost.id], [c3.id, annPost.id]]);
    await as(ann, 'put', `/reports/${onComment[0].id}`).send({ action: 'REMOVE' }).expect(204);
    const c3row = await db.postComment.findUnique({ where: { id: c3.id } });
    assert.deepEqual([c3row.body, c3row.deletedById], ['', ann.user.id]);
    assert.deepEqual((await db.contentReport.findMany({ where: { commentId: c3.id } })).map(r => [r.resolution, r.resolvedById]), [['REMOVED', ann.user.id], ['REMOVED', ann.user.id]]);
    // An author deleting reported content closes its reports as REMOVED too.
    await as(ben, 'delete', `/posts/${p3.id}`).expect(204);
    assert.equal(await db.contentReport.count({ where: { postId: p3.id, resolvedAt: null } }), 0);
    // Content you cannot see cannot be reported; deleted content is gone.
    const p4 = await post(cat, 'Cat again');
    await request(app).put(`/api/social/blocks/${out.name}`).set('Cookie', cat.cookie).set('Origin', origin).expect(204);
    await as(out, 'post', `/posts/${p4.id}/report`).send({ reason: 'SPAM' }).expect(404);
    await as(out, 'post', `/comments/${c3.id}/report`).send({ reason: 'SPAM' }).expect(404);
    await as(out, 'post', `/posts/${p4.id}/report`).send({ reason: 'SPAM' }).expect(404);
    await as(out, 'post', `/comments/${randomUUID()}/report`).send({ reason: 'SPAM' }).expect(404);

    // Posting limits: a person's posts per hour, also when sent in parallel.
    const [fast, burst] = [await account(), await account()];
    for (const who of [fast, burst]) await as(who, 'put', `${c}/membership`).expect(204);
    for (let i = 0; i < POSTS_PER_HOUR; i++) await post(fast, `Post ${i}`);
    assert.equal((await as(fast, 'post', `${c}/posts`).send({ body: 'One too many' }).expect(429)).body.error.code, 'RATE_LIMITED');
    // Deleting does not give a post back.
    const last = (await as(fast, 'get', `${c}/posts?limit=1`).expect(200)).body.posts[0];
    await as(fast, 'delete', `/posts/${last.id}`).expect(204);
    await as(fast, 'post', `${c}/posts`).send({ body: 'Still too many' }).expect(429);
    const results = await Promise.all(Array.from({ length: POSTS_PER_HOUR + 5 }, (_, i) => as(burst, 'post', `${c}/posts`).send({ body: `Burst ${i}` })));
    assert.equal(results.filter(r => r.status === 201).length, POSTS_PER_HOUR);
    assert.ok(results.every(r => r.status === 201 || r.status === 429));
    assert.equal(await db.communityPost.count({ where: { authorId: burst.user.id } }), POSTS_PER_HOUR);
    // Parallel identical reports leave one open report.
    const p5 = await post(ann, 'Report me');
    await Promise.all(Array.from({ length: 6 }, () => as(burst, 'post', `/posts/${p5.id}/report`).send({ reason: 'OTHER' }).expect(204)));
    assert.equal(await db.contentReport.count({ where: { postId: p5.id, reporterId: burst.user.id } }), 1);

    // The database refuses invalid rows even if the API were bypassed.
    await assert.rejects(db.communityBan.create({ data: { communityId: community.id, userId: ben.user.id, bannedById: ben.user.id } }));
    await assert.rejects(db.contentReport.create({ data: { communityId: community.id, reporterId: ben.user.id, postId: p5.id, commentId: c3.id, reason: 'SPAM' } }));
    await assert.rejects(db.contentReport.create({ data: { communityId: community.id, reporterId: ben.user.id, reason: 'SPAM' } }));
    await assert.rejects(db.contentReport.create({ data: { communityId: community.id, reporterId: ben.user.id, postId: p5.id, reason: 'SPAM', resolvedAt: new Date() } }));
    await assert.rejects(db.contentReport.create({ data: { communityId: community.id, reporterId: burst.user.id, postId: p5.id, reason: 'SPAM' } })); // second open report
    await assert.rejects(db.communityPost.update({ where: { id: p5.id }, data: { deletedById: ann.user.id } }));

    // Deleting the community removes its bans and reports.
    await as(ann, 'delete', c).expect(204);
    assert.equal(await db.communityBan.count({ where: { communityId: community.id } }), 0);
    assert.equal(await db.contentReport.count({ where: { communityId: community.id } }), 0);
  } finally {
    await db.community.deleteMany({ where: { slug: { in: slugs } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});
