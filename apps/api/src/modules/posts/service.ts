import { Prisma, type PrismaClient } from '@prisma/client';
import { RANK, type Role } from '../communities/contract.js';
import {
  COMMENTS_PER_HOUR, MAX_COMMENTS_PER_POST, POSTS_PER_HOUR, REACTIONS, REPORTS_PER_DAY,
  type Comment, type CommentCreate, type Post, type PostCreate, type PostListQuery, type PostUpdate, type Reaction,
  type Report, type ReportAction, type ReportInput, type ReportQuery, type Thread,
} from './contract.js';

export class PostError extends Error {
  constructor(public code: 'NOT_FOUND' | 'MEMBERS_ONLY' | 'FORBIDDEN' | 'TRACK_NOT_FOUND' | 'INVALID' | 'LIMIT' | 'RATE_LIMITED' | 'RESOLVED', message: string) { super(message); }
}

export type PostService = {
  list(viewerId: string, slug: string, query: PostListQuery): Promise<Post[]>;
  get(viewerId: string, postId: string): Promise<Post>;
  // Posts by id in the given order, for the feed; the caller has already applied visibility.
  many(viewerId: string, ids: string[]): Promise<Post[]>;
  create(viewerId: string, slug: string, input: PostCreate): Promise<Post>;
  update(viewerId: string, postId: string, input: PostUpdate): Promise<Post>;
  remove(viewerId: string, postId: string): Promise<void>;
  comments(viewerId: string, postId: string): Promise<Thread[]>;
  comment(viewerId: string, postId: string, input: CommentCreate): Promise<Comment>;
  editComment(viewerId: string, commentId: string, body: string): Promise<Comment>;
  removeComment(viewerId: string, commentId: string): Promise<void>;
  react(viewerId: string, postId: string, type: Reaction): Promise<void>;
  unreact(viewerId: string, postId: string): Promise<void>;
  report(viewerId: string, target: { kind: 'POST' | 'COMMENT'; id: string }, input: ReportInput): Promise<void>;
  reports(viewerId: string, slug: string, query: ReportQuery): Promise<Report[]>;
  resolve(viewerId: string, reportId: string, action: ReportAction): Promise<void>;
};

type Tx = Prisma.TransactionClient;
type Client = Tx | PrismaClient;
type Target = { kind: 'POST' | 'COMMENT'; id: string };
const live = { deletedAt: null } as const;
const person = { select: { username: true, displayName: true } } as const;
const postSelect = {
  id: true, authorId: true, body: true, createdAt: true, editedAt: true,
  community: { select: { slug: true, name: true } }, author: person,
  track: { select: { slug: true, title: true, artist: { select: { name: true } } } },
  _count: { select: { comments: { where: live } } },
} satisfies Prisma.CommunityPostSelect;
type PostRow = Prisma.CommunityPostGetPayload<{ select: typeof postSelect }>;
const commentSelect = { id: true, parentId: true, authorId: true, body: true, createdAt: true, editedAt: true, deletedAt: true, deletedById: true, author: person } satisfies Prisma.PostCommentSelect;
type CommentRow = Prisma.PostCommentGetPayload<{ select: typeof commentSelect }>;
const reportSelect = {
  id: true, reason: true, note: true, createdAt: true, resolution: true, resolvedAt: true, reporter: person, resolvedBy: person,
  post: { select: { id: true, body: true, deletedAt: true, author: person } },
  comment: { select: { id: true, postId: true, body: true, deletedAt: true, author: person } },
} satisfies Prisma.ContentReportSelect;
type ReportRow = Prisma.ContentReportGetPayload<{ select: typeof reportSelect }>;

// Rules (docs/COMMUNITIES.md):
// - Anyone signed in can read the posts of a public (REAL) community; only current members
//   post, comment and react. Authors edit and delete their own posts and comments.
// - Owners and moderators remove content by people below their role (moderators: members
//   and former members; the owner: moderators too). Removal is a deletion that records who.
// - A post may link one REAL catalog track. Replies are one level deep and stay on their post.
// - One reaction per person and post; reacting again changes it.
// - Blocks hide content both ways: you see nothing written by someone you blocked or who
//   blocked you, and you cannot reply to, react on or report it (404, so a block is never
//   revealed). Moderation ignores blocks: a block cannot shield content from removal.
// - Deleting keeps a text-less placeholder row: a deleted post disappears with its thread,
//   a deleted comment stays as a placeholder only while it has visible replies. Deleting
//   resolves the open reports on that content as REMOVED.
// - Anyone signed in reports content they can see (not their own): one open report per
//   person and target. Owners and moderators list reports and resolve them: REMOVE deletes
//   the content, DISMISS keeps it; either closes every open report on that content.
// - Posting limits per person: POSTS_PER_HOUR, COMMENTS_PER_HOUR, REPORTS_PER_DAY.
// Writes take a shared lock on the community row, so they cannot interleave with a leave or
// ban; each person's limited writes lock their user row, so limits cannot be raced; comments
// and reactions also lock their post, so the per-post comment limit cannot be raced.
export function postService(database: PrismaClient): PostService {
  async function hiddenAuthors(client: Client, viewerId: string) {
    const rows = await client.userBlock.findMany({ where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] }, select: { blockerId: true, blockedId: true } });
    return new Set(rows.map(row => row.blockerId === viewerId ? row.blockedId : row.blockerId));
  }
  async function communityBySlug(client: Client, slug: string) {
    const community = await client.community.findFirst({ where: { slug, dataOrigin: 'REAL' }, select: { id: true } });
    if (!community) throw new PostError('NOT_FOUND', 'Community not found');
    return community;
  }
  async function roleOf(client: Client, communityId: string, userId: string): Promise<Role | null> {
    const member = await client.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } }, select: { role: true } });
    return member?.role ?? null;
  }
  // Shared lock: blocks a concurrent leave or ban (FOR NO KEY UPDATE) until this write commits.
  async function requireMember(tx: Tx, communityId: string, viewerId: string) {
    await tx.$queryRaw`SELECT id FROM "Community" WHERE id = ${communityId}::uuid FOR SHARE`;
    if (!await roleOf(tx, communityId, viewerId)) throw new PostError('MEMBERS_ONLY', 'Join the community to take part');
  }
  async function requireModerator(client: Client, communityId: string, viewerId: string) {
    const role = await roleOf(client, communityId, viewerId);
    if (role !== 'OWNER' && role !== 'MODERATOR') throw new PostError('FORBIDDEN', 'Only the owner and moderators can do this');
    return role;
  }
  // Author, or a moderator/owner above the author's current role (a former member counts as MEMBER).
  async function mayRemove(client: Client, communityId: string, actorId: string, authorId: string) {
    if (actorId === authorId) return true;
    const actor = await roleOf(client, communityId, actorId);
    if (actor !== 'OWNER' && actor !== 'MODERATOR') return false;
    return RANK[actor] < RANK[await roleOf(client, communityId, authorId) ?? 'MEMBER'];
  }
  // Counts this person's rows in the window after locking their user row, so parallel writes cannot pass the limit together.
  async function checkRate(tx: Tx, userId: string, kind: 'post' | 'comment' | 'report') {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
    const hour = new Date(Date.now() - 3600_000);
    const day = new Date(Date.now() - 86_400_000);
    const [count, limit, label] = kind === 'post' ? [await tx.communityPost.count({ where: { authorId: userId, createdAt: { gt: hour } } }), POSTS_PER_HOUR, `${POSTS_PER_HOUR} posts an hour`]
      : kind === 'comment' ? [await tx.postComment.count({ where: { authorId: userId, createdAt: { gt: hour } } }), COMMENTS_PER_HOUR, `${COMMENTS_PER_HOUR} comments an hour`]
      : [await tx.contentReport.count({ where: { reporterId: userId, createdAt: { gt: day } } }), REPORTS_PER_DAY, `${REPORTS_PER_DAY} reports a day`];
    if (count >= limit) throw new PostError('RATE_LIMITED', `You can make up to ${label}; try again later`);
  }
  // A live post in a REAL community, written by someone the viewer may see. Optionally row-locked.
  async function visiblePost(client: Client, viewerId: string, postId: string, lock = false) {
    if (lock) await (client as Tx).$queryRaw`SELECT id FROM "CommunityPost" WHERE id = ${postId}::uuid FOR NO KEY UPDATE`;
    const post = await client.communityPost.findFirst({ where: { id: postId, ...live, community: { dataOrigin: 'REAL' } }, select: { id: true, communityId: true, authorId: true } });
    if (!post || (post.authorId !== viewerId && (await hiddenAuthors(client, viewerId)).has(post.authorId))) throw new PostError('NOT_FOUND', 'Post not found');
    return post;
  }
  // A live comment on a live post in a REAL community, row-locked; blocks are applied by the caller.
  async function liveComment(tx: Tx, commentId: string) {
    await tx.$queryRaw`SELECT id FROM "PostComment" WHERE id = ${commentId}::uuid FOR NO KEY UPDATE`;
    const comment = await tx.postComment.findFirst({ where: { id: commentId, ...live, post: { ...live, community: { dataOrigin: 'REAL' } } }, select: { id: true, postId: true, authorId: true, post: { select: { communityId: true } } } });
    if (!comment) throw new PostError('NOT_FOUND', 'Comment not found');
    return { id: comment.id, postId: comment.postId, authorId: comment.authorId, communityId: comment.post.communityId };
  }
  async function trackId(tx: Tx, slug: string | null) {
    if (slug === null) return null;
    const track = await tx.track.findFirst({ where: { slug, dataOrigin: 'REAL' }, select: { id: true } });
    if (!track) throw new PostError('TRACK_NOT_FOUND', 'Track not found');
    return track.id;
  }
  // Deletes a post or comment (text cleared, who recorded) and closes its open reports as REMOVED.
  async function deleteTarget(tx: Tx, target: Target, actorId: string) {
    const now = new Date();
    const resolved = { resolvedAt: now, resolvedById: actorId, resolution: 'REMOVED' as const };
    if (target.kind === 'POST') {
      await tx.postReaction.deleteMany({ where: { postId: target.id } });
      await tx.communityPost.update({ where: { id: target.id }, data: { body: '', trackId: null, deletedAt: now, deletedById: actorId } });
      await tx.contentReport.updateMany({ where: { postId: target.id, resolvedAt: null }, data: resolved });
    } else {
      await tx.postComment.update({ where: { id: target.id }, data: { body: '', deletedAt: now, deletedById: actorId } });
      await tx.contentReport.updateMany({ where: { commentId: target.id, resolvedAt: null }, data: resolved });
    }
  }
  async function toPosts(client: Client, viewerId: string, rows: PostRow[]): Promise<Post[]> {
    const ids = rows.map(row => row.id);
    const [counts, mine] = await Promise.all([
      client.postReaction.groupBy({ by: ['postId', 'type'], where: { postId: { in: ids } }, _count: { _all: true } }),
      client.postReaction.findMany({ where: { postId: { in: ids }, userId: viewerId }, select: { postId: true, type: true } }),
    ]);
    const myReaction = new Map(mine.map(row => [row.postId, row.type]));
    return rows.map(row => {
      const reactions = Object.fromEntries(REACTIONS.map(type => [type, 0])) as Record<Reaction, number>;
      for (const count of counts) if (count.postId === row.id) reactions[count.type] = count._count._all;
      return {
        id: row.id, community: row.community, author: row.author, body: row.body,
        track: row.track ? { slug: row.track.slug, title: row.track.title, artist: row.track.artist.name } : null,
        createdAt: row.createdAt.toISOString(), editedAt: row.editedAt?.toISOString() ?? null,
        commentCount: row._count.comments, reactions, myReaction: myReaction.get(row.id) ?? null, mine: row.authorId === viewerId,
      };
    });
  }
  async function readPost(viewerId: string, postId: string): Promise<Post> {
    const row = await database.communityPost.findUniqueOrThrow({ where: { id: postId }, select: postSelect });
    const [post] = await toPosts(database, viewerId, [row]);
    return post!;
  }
  function toComment(row: CommentRow, viewerId: string): Comment {
    const deleted = row.deletedAt !== null;
    return {
      id: row.id, author: deleted ? null : row.author, body: deleted ? null : row.body, deleted, removed: deleted && row.deletedById !== row.authorId,
      createdAt: row.createdAt.toISOString(), editedAt: deleted ? null : row.editedAt?.toISOString() ?? null, mine: !deleted && row.authorId === viewerId,
    };
  }
  function toReport(row: ReportRow): Report {
    const target = row.post
      ? { kind: 'POST' as const, id: row.post.id, postId: row.post.id, deleted: row.post.deletedAt !== null, body: row.post.deletedAt ? null : row.post.body, author: row.post.author }
      : { kind: 'COMMENT' as const, id: row.comment!.id, postId: row.comment!.postId, deleted: row.comment!.deletedAt !== null, body: row.comment!.deletedAt ? null : row.comment!.body, author: row.comment!.author };
    return { id: row.id, reason: row.reason, note: row.note, reporter: row.reporter, createdAt: row.createdAt.toISOString(), target, resolution: row.resolution, resolvedAt: row.resolvedAt?.toISOString() ?? null, resolvedBy: row.resolvedBy };
  }

  return {
    async list(viewerId, slug, query) {
      const community = await communityBySlug(database, slug);
      const hidden = [...await hiddenAuthors(database, viewerId)];
      let page: Prisma.CommunityPostWhereInput = {};
      if (query.before) {
        // The cursor must be a post of this community; its position is (createdAt, id).
        const cursor = await database.communityPost.findFirst({ where: { id: query.before, communityId: community.id }, select: { id: true, createdAt: true } });
        if (!cursor) throw new PostError('INVALID', 'Unknown page cursor');
        page = { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] };
      }
      const rows = await database.communityPost.findMany({
        where: { communityId: community.id, ...live, authorId: { notIn: hidden }, ...page },
        select: postSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit,
      });
      return toPosts(database, viewerId, rows);
    },
    async get(viewerId, postId) {
      await visiblePost(database, viewerId, postId);
      return readPost(viewerId, postId);
    },
    async many(viewerId, ids) {
      const rows = await database.communityPost.findMany({ where: { id: { in: ids } }, select: postSelect });
      const byId = new Map((await toPosts(database, viewerId, rows)).map(post => [post.id, post]));
      return ids.flatMap(id => byId.get(id) ?? []);
    },
    async create(viewerId, slug, input) {
      const id = await database.$transaction(async tx => {
        const community = await communityBySlug(tx, slug);
        await requireMember(tx, community.id, viewerId);
        await checkRate(tx, viewerId, 'post');
        const post = await tx.communityPost.create({ data: { communityId: community.id, authorId: viewerId, body: input.body, trackId: await trackId(tx, input.trackSlug) }, select: { id: true } });
        return post.id;
      });
      return readPost(viewerId, id); // after commit, as in communities: nested selects run in parallel
    },
    async update(viewerId, postId, input) {
      await database.$transaction(async tx => {
        const post = await visiblePost(tx, viewerId, postId, true);
        if (post.authorId !== viewerId) throw new PostError('FORBIDDEN', 'Only the author can do this');
        const data: Prisma.CommunityPostUncheckedUpdateInput = { editedAt: new Date() };
        if (input.body !== undefined) data.body = input.body;
        if (input.trackSlug !== undefined) data.trackId = await trackId(tx, input.trackSlug);
        await tx.communityPost.update({ where: { id: postId }, data });
      });
      return readPost(viewerId, postId);
    },
    async remove(viewerId, postId) {
      await database.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "CommunityPost" WHERE id = ${postId}::uuid FOR NO KEY UPDATE`;
        const post = await tx.communityPost.findFirst({ where: { id: postId, ...live, community: { dataOrigin: 'REAL' } }, select: { communityId: true, authorId: true } });
        if (!post) throw new PostError('NOT_FOUND', 'Post not found');
        if (!await mayRemove(tx, post.communityId, viewerId, post.authorId)) {
          if ((await hiddenAuthors(tx, viewerId)).has(post.authorId)) throw new PostError('NOT_FOUND', 'Post not found');
          throw new PostError('FORBIDDEN', 'Only the author or a moderator above them can do this');
        }
        await deleteTarget(tx, { kind: 'POST', id: postId }, viewerId);
      });
    },
    async comments(viewerId, postId) {
      await visiblePost(database, viewerId, postId);
      const [rows, hidden] = await Promise.all([
        database.postComment.findMany({ where: { postId }, select: commentSelect, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
        hiddenAuthors(database, viewerId),
      ]);
      // Comments by hidden authors are left out together with the replies under them.
      const visible = rows.filter(row => !hidden.has(row.authorId));
      const replies = new Map<string, Comment[]>();
      for (const row of visible) {
        if (row.parentId === null || row.deletedAt !== null) continue;
        replies.set(row.parentId, [...replies.get(row.parentId) ?? [], toComment(row, viewerId)]);
      }
      return visible
        .filter(row => row.parentId === null && (row.deletedAt === null || replies.has(row.id)))
        .map(row => ({ ...toComment(row, viewerId), replies: replies.get(row.id) ?? [] }));
    },
    async comment(viewerId, postId, input) {
      const id = await database.$transaction(async tx => {
        const post = await visiblePost(tx, viewerId, postId, true);
        await requireMember(tx, post.communityId, viewerId);
        if (input.parentId) {
          const parent = await tx.postComment.findFirst({ where: { id: input.parentId, postId, ...live }, select: { parentId: true, authorId: true } });
          if (!parent || (parent.authorId !== viewerId && (await hiddenAuthors(tx, viewerId)).has(parent.authorId))) throw new PostError('NOT_FOUND', 'Comment not found');
          if (parent.parentId !== null) throw new PostError('INVALID', 'Reply to the top-level comment: replies are one level deep');
        }
        if (await tx.postComment.count({ where: { postId } }) >= MAX_COMMENTS_PER_POST) throw new PostError('LIMIT', `A post can have up to ${MAX_COMMENTS_PER_POST} comments`);
        await checkRate(tx, viewerId, 'comment');
        return (await tx.postComment.create({ data: { postId, authorId: viewerId, parentId: input.parentId, body: input.body }, select: { id: true } })).id;
      });
      return toComment(await database.postComment.findUniqueOrThrow({ where: { id }, select: commentSelect }), viewerId);
    },
    async editComment(viewerId, commentId, body) {
      await database.$transaction(async tx => {
        const comment = await liveComment(tx, commentId);
        if (comment.authorId !== viewerId) {
          if ((await hiddenAuthors(tx, viewerId)).has(comment.authorId)) throw new PostError('NOT_FOUND', 'Comment not found');
          throw new PostError('FORBIDDEN', 'Only the author can do this');
        }
        await tx.postComment.update({ where: { id: commentId }, data: { body, editedAt: new Date() } });
      });
      return toComment(await database.postComment.findUniqueOrThrow({ where: { id: commentId }, select: commentSelect }), viewerId);
    },
    async removeComment(viewerId, commentId) {
      await database.$transaction(async tx => {
        const comment = await liveComment(tx, commentId);
        if (!await mayRemove(tx, comment.communityId, viewerId, comment.authorId)) {
          if ((await hiddenAuthors(tx, viewerId)).has(comment.authorId)) throw new PostError('NOT_FOUND', 'Comment not found');
          throw new PostError('FORBIDDEN', 'Only the author or a moderator above them can do this');
        }
        await deleteTarget(tx, { kind: 'COMMENT', id: commentId }, viewerId);
      });
    },
    async react(viewerId, postId, type) {
      await database.$transaction(async tx => {
        const post = await visiblePost(tx, viewerId, postId, true);
        await requireMember(tx, post.communityId, viewerId);
        await tx.postReaction.upsert({ where: { postId_userId: { postId, userId: viewerId } }, create: { postId, userId: viewerId, type }, update: { type } });
      });
    },
    async unreact(viewerId, postId) {
      // Allowed after leaving: nobody is stuck with a reaction they cannot take back.
      await visiblePost(database, viewerId, postId);
      await database.postReaction.deleteMany({ where: { postId, userId: viewerId } });
    },
    async report(viewerId, target, input) {
      try {
        await database.$transaction(async tx => {
          let content: { communityId: string; authorId: string; postId: string | null; commentId: string | null };
          if (target.kind === 'POST') {
            const post = await visiblePost(tx, viewerId, target.id);
            content = { communityId: post.communityId, authorId: post.authorId, postId: post.id, commentId: null };
          } else {
            const comment = await liveComment(tx, target.id);
            const hidden = await hiddenAuthors(tx, viewerId);
            const postAuthor = (await tx.communityPost.findUniqueOrThrow({ where: { id: comment.postId }, select: { authorId: true } })).authorId;
            if ([comment.authorId, postAuthor].some(id => id !== viewerId && hidden.has(id))) throw new PostError('NOT_FOUND', 'Comment not found');
            content = { communityId: comment.communityId, authorId: comment.authorId, postId: null, commentId: comment.id };
          }
          if (content.authorId === viewerId) throw new PostError('INVALID', 'You cannot report your own content');
          const open = await tx.contentReport.findFirst({ where: { reporterId: viewerId, postId: content.postId, commentId: content.commentId, resolvedAt: null }, select: { id: true } });
          if (open) return; // idempotent: one open report per person and target
          await checkRate(tx, viewerId, 'report');
          await tx.contentReport.create({ data: { communityId: content.communityId, reporterId: viewerId, postId: content.postId, commentId: content.commentId, reason: input.reason, note: input.note } });
        });
      } catch (error) {
        // A parallel identical report won the partial unique index: the report exists, which is what was asked.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return;
        throw error;
      }
    },
    async reports(viewerId, slug, query) {
      const community = await communityBySlug(database, slug);
      await requireModerator(database, community.id, viewerId);
      const rows = await database.contentReport.findMany({
        where: { communityId: community.id, resolvedAt: query.status === 'OPEN' ? null : { not: null } },
        select: reportSelect, orderBy: query.status === 'OPEN' ? [{ createdAt: 'asc' }, { id: 'asc' }] : [{ resolvedAt: 'desc' }, { id: 'desc' }], take: query.limit,
      });
      return rows.map(toReport);
    },
    async resolve(viewerId, reportId, action) {
      await database.$transaction(async tx => {
        const report = await tx.contentReport.findFirst({ where: { id: reportId, community: { dataOrigin: 'REAL' } }, select: { communityId: true, postId: true, commentId: true } });
        if (!report) throw new PostError('NOT_FOUND', 'Report not found');
        await requireModerator(tx, report.communityId, viewerId);
        const target: Target = report.postId ? { kind: 'POST', id: report.postId } : { kind: 'COMMENT', id: report.commentId! };
        // Lock the content first, the same order deletion uses, then re-read the report under that lock.
        if (target.kind === 'POST') await tx.$queryRaw`SELECT id FROM "CommunityPost" WHERE id = ${target.id}::uuid FOR NO KEY UPDATE`;
        else await tx.$queryRaw`SELECT id FROM "PostComment" WHERE id = ${target.id}::uuid FOR NO KEY UPDATE`;
        if ((await tx.contentReport.findUniqueOrThrow({ where: { id: reportId }, select: { resolvedAt: true } })).resolvedAt) throw new PostError('RESOLVED', 'This report is already resolved');
        if (action === 'DISMISS') {
          await tx.contentReport.updateMany({ where: { ...(target.kind === 'POST' ? { postId: target.id } : { commentId: target.id }), resolvedAt: null }, data: { resolvedAt: new Date(), resolvedById: viewerId, resolution: 'DISMISSED' } });
          return;
        }
        const content = target.kind === 'POST'
          ? await tx.communityPost.findUniqueOrThrow({ where: { id: target.id }, select: { authorId: true } })
          : await tx.postComment.findUniqueOrThrow({ where: { id: target.id }, select: { authorId: true } });
        if (!await mayRemove(tx, report.communityId, viewerId, content.authorId)) throw new PostError('FORBIDDEN', 'You can only remove content by people below your role');
        await deleteTarget(tx, target, viewerId); // also closes every open report on it as REMOVED
      });
    },
  };
}
