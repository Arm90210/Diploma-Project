import { Prisma, type PrismaClient } from '@prisma/client';
import { MAX_COMMENTS_PER_POST, REACTIONS, type Comment, type CommentCreate, type Post, type PostCreate, type PostListQuery, type PostUpdate, type Reaction, type Thread } from './contract.js';

export class PostError extends Error {
  constructor(public code: 'NOT_FOUND' | 'MEMBERS_ONLY' | 'FORBIDDEN' | 'TRACK_NOT_FOUND' | 'INVALID' | 'LIMIT', message: string) { super(message); }
}

export type PostService = {
  list(viewerId: string, slug: string, query: PostListQuery): Promise<Post[]>;
  get(viewerId: string, postId: string): Promise<Post>;
  create(viewerId: string, slug: string, input: PostCreate): Promise<Post>;
  update(viewerId: string, postId: string, input: PostUpdate): Promise<Post>;
  remove(viewerId: string, postId: string): Promise<void>;
  comments(viewerId: string, postId: string): Promise<Thread[]>;
  comment(viewerId: string, postId: string, input: CommentCreate): Promise<Comment>;
  editComment(viewerId: string, commentId: string, body: string): Promise<Comment>;
  removeComment(viewerId: string, commentId: string): Promise<void>;
  react(viewerId: string, postId: string, type: Reaction): Promise<void>;
  unreact(viewerId: string, postId: string): Promise<void>;
};

type Tx = Prisma.TransactionClient;
type Client = Tx | PrismaClient;
const live = { deletedAt: null } as const;
const person = { select: { username: true, displayName: true } } as const;
const postSelect = {
  id: true, authorId: true, body: true, createdAt: true, editedAt: true,
  community: { select: { slug: true, name: true } }, author: person,
  track: { select: { slug: true, title: true, artist: { select: { name: true } } } },
  _count: { select: { comments: { where: live } } },
} satisfies Prisma.CommunityPostSelect;
type PostRow = Prisma.CommunityPostGetPayload<{ select: typeof postSelect }>;
const commentSelect = { id: true, parentId: true, authorId: true, body: true, createdAt: true, editedAt: true, deletedAt: true, author: person } satisfies Prisma.PostCommentSelect;
type CommentRow = Prisma.PostCommentGetPayload<{ select: typeof commentSelect }>;

// Rules (docs/COMMUNITIES.md):
// - Anyone signed in can read the posts of a public (REAL) community; only current members
//   post, comment and react. Authors edit and delete their own posts and comments.
// - A post may link one REAL catalog track. Replies are one level deep and stay on their post.
// - One reaction per person and post; reacting again changes it.
// - Blocks hide content both ways: you see nothing written by someone you blocked or who
//   blocked you, and you cannot reply to or react on it (404, so a block is never revealed).
// - Deleting keeps a text-less placeholder row: a deleted post disappears with its thread,
//   a deleted comment stays as a placeholder only while it has visible replies.
// Writes take a shared lock on the community row, so they cannot interleave with a leave;
// comments also lock their post, so the per-post comment limit cannot be raced.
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
  // Shared lock: blocks a concurrent leave (FOR NO KEY UPDATE) until this write commits.
  async function requireMember(tx: Tx, communityId: string, viewerId: string) {
    await tx.$queryRaw`SELECT id FROM "Community" WHERE id = ${communityId}::uuid FOR SHARE`;
    const member = await tx.communityMember.findUnique({ where: { communityId_userId: { communityId, userId: viewerId } }, select: { role: true } });
    if (!member) throw new PostError('MEMBERS_ONLY', 'Join the community to take part');
  }
  // A live post in a REAL community, written by someone the viewer may see. Optionally row-locked.
  async function visiblePost(client: Client, viewerId: string, postId: string, lock = false) {
    if (lock) await (client as Tx).$queryRaw`SELECT id FROM "CommunityPost" WHERE id = ${postId}::uuid FOR NO KEY UPDATE`;
    const post = await client.communityPost.findFirst({ where: { id: postId, ...live, community: { dataOrigin: 'REAL' } }, select: { id: true, communityId: true, authorId: true } });
    if (!post || (post.authorId !== viewerId && (await hiddenAuthors(client, viewerId)).has(post.authorId))) throw new PostError('NOT_FOUND', 'Post not found');
    return post;
  }
  async function trackId(tx: Tx, slug: string | null) {
    if (slug === null) return null;
    const track = await tx.track.findFirst({ where: { slug, dataOrigin: 'REAL' }, select: { id: true } });
    if (!track) throw new PostError('TRACK_NOT_FOUND', 'Track not found');
    return track.id;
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
    return { id: row.id, author: deleted ? null : row.author, body: deleted ? null : row.body, deleted, createdAt: row.createdAt.toISOString(), editedAt: deleted ? null : row.editedAt?.toISOString() ?? null, mine: !deleted && row.authorId === viewerId };
  }
  async function ownComment(tx: Tx, viewerId: string, commentId: string) {
    await tx.$queryRaw`SELECT id FROM "PostComment" WHERE id = ${commentId}::uuid FOR NO KEY UPDATE`;
    const comment = await tx.postComment.findFirst({ where: { id: commentId, ...live, post: { ...live, community: { dataOrigin: 'REAL' } } }, select: { authorId: true } });
    if (!comment) throw new PostError('NOT_FOUND', 'Comment not found');
    if (comment.authorId !== viewerId) {
      if ((await hiddenAuthors(tx, viewerId)).has(comment.authorId)) throw new PostError('NOT_FOUND', 'Comment not found');
      throw new PostError('FORBIDDEN', 'Only the author can do this');
    }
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
    async create(viewerId, slug, input) {
      const id = await database.$transaction(async tx => {
        const community = await communityBySlug(tx, slug);
        await requireMember(tx, community.id, viewerId);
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
        const post = await visiblePost(tx, viewerId, postId, true);
        if (post.authorId !== viewerId) throw new PostError('FORBIDDEN', 'Only the author can do this');
        await tx.postReaction.deleteMany({ where: { postId } });
        await tx.communityPost.update({ where: { id: postId }, data: { body: '', trackId: null, deletedAt: new Date() } });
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
        return (await tx.postComment.create({ data: { postId, authorId: viewerId, parentId: input.parentId, body: input.body }, select: { id: true } })).id;
      });
      return toComment(await database.postComment.findUniqueOrThrow({ where: { id }, select: commentSelect }), viewerId);
    },
    async editComment(viewerId, commentId, body) {
      await database.$transaction(async tx => {
        await ownComment(tx, viewerId, commentId);
        await tx.postComment.update({ where: { id: commentId }, data: { body, editedAt: new Date() } });
      });
      return toComment(await database.postComment.findUniqueOrThrow({ where: { id: commentId }, select: commentSelect }), viewerId);
    },
    async removeComment(viewerId, commentId) {
      await database.$transaction(async tx => {
        await ownComment(tx, viewerId, commentId);
        await tx.postComment.update({ where: { id: commentId }, data: { body: '', deletedAt: new Date() } });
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
  };
}
