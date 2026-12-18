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

const origin = 'http://localhost:5173';
// Fixture accounts and communities with unique names; both are removed in finally
// (communities first: their owner is RESTRICT; posts, comments and reactions cascade).
test('live posts: membership, tracks, replies, reactions, blocks, deletion, constraints and concurrency', async () => {
  const userIds = [];
  const slugs = [];
  try {
    const account = async () => {
      const username = `fx_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username, displayName: `Fixture ${username}`, passwordHash: 'not-a-login-hash' } });
      userIds.push(user.id);
      const token = randomBytes(32).toString('hex');
      await db.session.create({ data: { userId: user.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
      return { user, cookie: `musicsphere_session=${token}` };
    };
    const [ann, ben, cat, dan] = [await account(), await account(), await account(), await account()];
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), communities: communityService(db), posts: postService(db), social: socialService(db), allowedOrigins: [origin] });
    const as = (who, method, path) => request(app)[method](`/api${path}`).set('Cookie', who.cookie).set('Origin', origin);
    const slug = `fx-${randomUUID().slice(0, 13)}`;
    slugs.push(slug);
    await as(ann, 'post', '/communities').send({ slug, name: 'Fixture posts', type: 'USER' }).expect(201);
    await as(ben, 'put', `/communities/${slug}/membership`).expect(204);
    const realTrack = await db.track.findFirst({ where: { dataOrigin: 'REAL' }, select: { slug: true, title: true } });
    const syntheticTrack = await db.track.findFirst({ where: { dataOrigin: 'SYNTHETIC' }, select: { slug: true } });

    // Only members post; tracks must be REAL catalog tracks.
    assert.equal((await as(cat, 'post', `/communities/${slug}/posts`).send({ body: 'Hello?' }).expect(403)).body.error.code, 'MEMBERS_ONLY');
    await as(ann, 'post', `/communities/${slug}/posts`).send({ body: 'x', trackSlug: 'no-such-track' }).expect(404);
    if (syntheticTrack) await as(ann, 'post', `/communities/${slug}/posts`).send({ body: 'x', trackSlug: syntheticTrack.slug }).expect(404);
    await as(ann, 'post', '/communities/fx-missing-community/posts').send({ body: 'x' }).expect(404);
    const first = (await as(ann, 'post', `/communities/${slug}/posts`).send({ body: '  First\r\npost ', ...(realTrack ? { trackSlug: realTrack.slug } : {}) }).expect(201)).body.post;
    assert.equal(first.body, 'First\npost');
    assert.equal(first.mine, true);
    assert.deepEqual(first.community, { slug, name: 'Fixture posts' });
    if (realTrack) assert.deepEqual([first.track.slug, first.track.title], [realTrack.slug, realTrack.title]);
    const second = (await as(ben, 'post', `/communities/${slug}/posts`).send({ body: 'Second' }).expect(201)).body.post;
    const third = (await as(ann, 'post', `/communities/${slug}/posts`).send({ body: 'Third' }).expect(201)).body.post;

    // Anyone signed in reads, newest first, with a stable cursor.
    const page1 = (await as(cat, 'get', `/communities/${slug}/posts?limit=2`).expect(200)).body.posts;
    assert.deepEqual(page1.map(p => p.id), [third.id, second.id]);
    assert.equal(page1[0].mine, false);
    const page2 = (await as(cat, 'get', `/communities/${slug}/posts?limit=2&before=${second.id}`).expect(200)).body.posts;
    assert.deepEqual(page2.map(p => p.id), [first.id]);
    await as(cat, 'get', `/communities/${slug}/posts?before=${randomUUID()}`).expect(400);

    // Only the author edits; edits are stamped; the track can be removed.
    assert.equal((await as(ben, 'patch', `/posts/${first.id}`).send({ body: 'Hijack' }).expect(403)).body.error.code, 'FORBIDDEN');
    const edited = (await as(ann, 'patch', `/posts/${first.id}`).send({ body: 'First, edited', trackSlug: null }).expect(200)).body.post;
    assert.equal(edited.body, 'First, edited');
    assert.equal(edited.track, null);
    assert.ok(edited.editedAt);

    // Reactions: members only, one per person, changing replaces it, removing is idempotent.
    assert.equal((await as(cat, 'put', `/posts/${first.id}/reaction`).send({ type: 'LIKE' }).expect(403)).body.error.code, 'MEMBERS_ONLY');
    await as(ben, 'put', `/posts/${first.id}/reaction`).send({ type: 'LIKE' }).expect(204);
    await as(ben, 'put', `/posts/${first.id}/reaction`).send({ type: 'FIRE' }).expect(204);
    await as(ann, 'put', `/posts/${first.id}/reaction`).send({ type: 'FIRE' }).expect(204);
    let seen = (await as(ben, 'get', `/posts/${first.id}`).expect(200)).body.post;
    assert.deepEqual(seen.reactions, { LIKE: 0, LOVE: 0, FIRE: 2, WOW: 0 });
    assert.equal(seen.myReaction, 'FIRE');
    await as(ann, 'delete', `/posts/${first.id}/reaction`).expect(204);
    await as(ann, 'delete', `/posts/${first.id}/reaction`).expect(204);
    assert.deepEqual((await as(cat, 'get', `/posts/${first.id}`).expect(200)).body.post.reactions.FIRE, 1);

    // Comments: one reply level, parents on the same post, members only.
    const top = (await as(ben, 'post', `/posts/${first.id}/comments`).send({ body: 'Great pick' }).expect(201)).body.comment;
    const reply = (await as(ann, 'post', `/posts/${first.id}/comments`).send({ body: 'Thanks', parentId: top.id }).expect(201)).body.comment;
    assert.equal((await as(ben, 'post', `/posts/${first.id}/comments`).send({ body: 'Deeper', parentId: reply.id }).expect(400)).body.error.code, 'INVALID');
    await as(ben, 'post', `/posts/${second.id}/comments`).send({ body: 'Wrong post', parentId: top.id }).expect(404);
    await as(cat, 'post', `/posts/${first.id}/comments`).send({ body: 'Not a member' }).expect(403);
    let thread = (await as(cat, 'get', `/posts/${first.id}/comments`).expect(200)).body.comments;
    assert.deepEqual(thread.map(c => [c.body, c.replies.map(r => r.body)]), [['Great pick', ['Thanks']]]);
    assert.equal((await as(cat, 'get', `/posts/${first.id}`).expect(200)).body.post.commentCount, 2);
    await as(ann, 'patch', `/comments/${top.id}`).send({ body: 'Not mine' }).expect(403);
    assert.equal((await as(ben, 'patch', `/comments/${top.id}`).send({ body: 'Great pick!' }).expect(200)).body.comment.body, 'Great pick!');

    // A deleted comment with replies stays as a text-less placeholder; without replies it disappears.
    await as(ben, 'delete', `/comments/${top.id}`).expect(204);
    await as(ben, 'delete', `/comments/${top.id}`).expect(404);
    thread = (await as(cat, 'get', `/posts/${first.id}/comments`).expect(200)).body.comments;
    assert.deepEqual(thread.map(c => [c.deleted, c.body, c.author, c.replies.length]), [[true, null, null, 1]]);
    assert.equal((await db.postComment.findUnique({ where: { id: top.id } })).body, '');
    await as(ann, 'delete', `/comments/${reply.id}`).expect(204);
    assert.deepEqual((await as(cat, 'get', `/posts/${first.id}/comments`).expect(200)).body.comments, []);
    await as(ann, 'post', `/posts/${first.id}/comments`).send({ body: 'x', parentId: top.id }).expect(404);

    // Blocks hide content both ways and refuse interaction with it (404, never revealed).
    await as(dan, 'put', `/communities/${slug}/membership`).expect(204);
    const danComment = (await as(dan, 'post', `/posts/${second.id}/comments`).send({ body: 'From Dan' }).expect(201)).body.comment;
    await as(ben, 'post', `/posts/${second.id}/comments`).send({ body: 'Reply to Dan', parentId: danComment.id }).expect(201);
    await request(app).put(`/api/social/blocks/${dan.user.username}`).set('Cookie', ben.cookie).set('Origin', origin).expect(204);
    assert.deepEqual((await as(dan, 'get', `/communities/${slug}/posts`).expect(200)).body.posts.map(p => p.id), [third.id, first.id]);
    await as(dan, 'get', `/posts/${second.id}`).expect(404);
    await as(dan, 'put', `/posts/${second.id}/reaction`).send({ type: 'WOW' }).expect(404);
    await as(dan, 'post', `/posts/${second.id}/comments`).send({ body: 'Hi' }).expect(404);
    // Ben blocked Dan: Dan's comment and the replies under it are left out for Ben.
    assert.deepEqual((await as(ben, 'get', `/posts/${second.id}/comments`).expect(200)).body.comments, []);
    assert.equal((await as(cat, 'get', `/posts/${second.id}/comments`).expect(200)).body.comments[0].replies.length, 1);
    await request(app).delete(`/api/social/blocks/${dan.user.username}`).set('Cookie', ben.cookie).set('Origin', origin).expect(204);

    // Leaving stops writing but not reading; your own content stays yours to take back.
    await as(ben, 'delete', `/communities/${slug}/membership`).expect(204);
    await as(ben, 'post', `/communities/${slug}/posts`).send({ body: 'After leaving' }).expect(403);
    await as(ben, 'delete', `/posts/${first.id}/reaction`).expect(204);
    await as(ben, 'patch', `/posts/${second.id}`).send({ body: 'Still mine' }).expect(200);

    // Deleting a post hides it and its thread, clears its text and drops its reactions.
    await as(ann, 'put', `/posts/${third.id}/reaction`).send({ type: 'WOW' }).expect(204);
    await as(ben, 'delete', `/posts/${third.id}`).expect(403);
    await as(ann, 'delete', `/posts/${third.id}`).expect(204);
    await as(ann, 'get', `/posts/${third.id}`).expect(404);
    await as(ann, 'get', `/posts/${third.id}/comments`).expect(404);
    await as(ann, 'delete', `/posts/${third.id}`).expect(404);
    const gone = await db.communityPost.findUnique({ where: { id: third.id }, include: { _count: { select: { reactions: true } } } });
    assert.deepEqual([gone.body, gone.trackId, gone._count.reactions, gone.deletedAt !== null], ['', null, 0, true]);

    // The database refuses invalid rows even if the API were bypassed.
    const community = await db.community.findUnique({ where: { slug }, select: { id: true } });
    const p2 = await db.postComment.create({ data: { postId: second.id, authorId: ann.user.id, body: 'top' } });
    const r2 = await db.postComment.create({ data: { postId: second.id, authorId: ann.user.id, body: 'reply', parentId: p2.id } });
    await assert.rejects(db.postComment.create({ data: { postId: second.id, authorId: ann.user.id, body: 'deep', parentId: r2.id } })); // two levels
    await assert.rejects(db.postComment.create({ data: { postId: first.id, authorId: ann.user.id, body: 'cross', parentId: p2.id } })); // other post
    await assert.rejects(db.postComment.update({ where: { id: p2.id }, data: { parentId: danComment.id } })); // has replies
    await assert.rejects(db.postComment.update({ where: { id: r2.id }, data: { postId: first.id, parentId: null } })); // move post
    await assert.rejects(db.communityPost.create({ data: { communityId: community.id, authorId: ann.user.id, body: '   ' } }));
    await assert.rejects(db.communityPost.update({ where: { id: second.id }, data: { deletedAt: new Date() } })); // deleted with text
    await assert.rejects(db.postComment.update({ where: { id: p2.id }, data: { editedAt: new Date(Date.now() - 86_400_000) } }));
    await assert.rejects(db.postReaction.create({ data: { postId: second.id, userId: ann.user.id, type: 'LIKE' } }).then(() => db.postReaction.create({ data: { postId: second.id, userId: ann.user.id, type: 'LOVE' } })));

    // Concurrency: parallel reactions from one person leave exactly one; parallel comments
    // and a leave never leave a comment written after the leave committed.
    for (let round = 0; round < 10; round++) {
      await Promise.allSettled(['LIKE', 'LOVE', 'FIRE', 'WOW'].map(type => as(cat, 'put', `/communities/${slug}/membership`).then(() => as(cat, 'put', `/posts/${first.id}/reaction`).send({ type }))));
      assert.equal(await db.postReaction.count({ where: { postId: first.id, userId: cat.user.id } }), 1);
      const results = await Promise.allSettled([
        as(cat, 'post', `/posts/${first.id}/comments`).send({ body: `c${round}a` }),
        as(cat, 'delete', `/communities/${slug}/membership`),
        as(cat, 'post', `/posts/${first.id}/comments`).send({ body: `c${round}b` }),
      ]);
      const leftAt = (await db.membershipPeriod.findFirst({ where: { communityId: community.id, userId: cat.user.id }, orderBy: { joinedAt: 'desc' } })).leftAt;
      assert.ok(leftAt, 'cat left');
      const late = await db.postComment.count({ where: { postId: first.id, authorId: cat.user.id, createdAt: { gt: leftAt } } });
      assert.equal(late, 0);
      for (const r of results) assert.equal(r.status, 'fulfilled');
    }

    // Deleting the community removes its posts, comments and reactions.
    await as(ann, 'delete', `/communities/${slug}`).expect(204);
    assert.equal(await db.communityPost.count({ where: { communityId: community.id } }), 0);
    assert.equal(await db.postComment.count({ where: { postId: { in: [first.id, second.id] } } }), 0);
    await as(cat, 'get', `/posts/${first.id}`).expect(404);
  } finally {
    await db.community.deleteMany({ where: { slug: { in: slugs } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});
