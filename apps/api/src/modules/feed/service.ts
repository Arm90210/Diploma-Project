import type { PrismaClient } from '@prisma/client';
import type { Post, PostTrack } from '../posts/contract.js';
import type { PostService } from '../posts/service.js';
import type { PersonSummary } from '../social/contract.js';

// Step 3b.5: the activity feed (docs/COMMUNITIES.md). Entries are ordered newest first by
// (at, key); a cursor is "<ISO time>~<key>" of the last entry seen.
export type FeedEntry =
  | { kind: 'POST'; at: string; key: string; post: Post }
  | { kind: 'LIKE'; at: string; key: string; person: PersonSummary; track: PostTrack }
  | { kind: 'REVIEW'; at: string; key: string; person: PersonSummary; track: PostTrack; rating: number; body: string };
export type FeedQuery = { limit: number; before: { at: Date; key: string } | null; username: string | null };
export type FeedPage = { entries: FeedEntry[]; next: string | null };
export type FeedService = { feed(viewerId: string, query: FeedQuery): Promise<FeedPage> };

export class FeedError extends Error {
  constructor(public code: 'NOT_FOUND', message: string) { super(message); }
}

// Rules:
// - Your feed: live posts in REAL communities you belong to or written by people you follow,
//   the likes of REAL tracks by people you follow who turned on shareLikes, and their public
//   reviews of REAL tracks (step 3.4; a review is placed at the time it was first written).
// - One person's activity (their profile): their live posts in REAL communities, and their
//   likes only if they share likes (or it is you), and their public reviews (private ones never).
// - Blocks hide everything both ways; a person who blocked you, or whom you blocked, is 404.
// - Only REAL accounts and REAL tracks appear (synthetic analytics data never does).
// Each source is read up to `limit + SLACK` rows at or before the cursor time and the rest is
// filtered in memory by (at, key); more than SLACK entries in the same millisecond could be skipped.
const SLACK = 20;
export function feedService(database: PrismaClient, posts: PostService): FeedService {
  return {
    async feed(viewerId, query) {
      const blocks = await database.userBlock.findMany({ where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] }, select: { blockerId: true, blockedId: true } });
      const hidden = blocks.map(row => row.blockerId === viewerId ? row.blockedId : row.blockerId);
      const take = query.limit + SLACK;
      const time = query.before ? { lte: query.before.at } : undefined;
      let postWhere, likeWhere, reviewWhere;
      if (query.username) {
        const person = await database.user.findFirst({ where: { username: query.username, dataOrigin: 'REAL' }, select: { id: true, shareLikes: true } });
        if (!person || hidden.includes(person.id)) throw new FeedError('NOT_FOUND', 'User not found');
        postWhere = { authorId: person.id };
        likeWhere = person.shareLikes || person.id === viewerId ? { userId: person.id } : null;
        reviewWhere = { userId: person.id };
      } else {
        const [following, memberships] = await Promise.all([
          database.userFollow.findMany({ where: { followerId: viewerId, followed: { dataOrigin: 'REAL' } }, select: { followedId: true } }),
          database.communityMember.findMany({ where: { userId: viewerId }, select: { communityId: true } }),
        ]);
        const followed = following.map(row => row.followedId).filter(id => !hidden.includes(id));
        postWhere = { authorId: { notIn: hidden }, OR: [{ communityId: { in: memberships.map(row => row.communityId) } }, { authorId: { in: followed } }] };
        likeWhere = { userId: { in: followed }, user: { shareLikes: true } };
        reviewWhere = { userId: { in: followed } };
      }
      const [postRows, likeRows, reviewRows] = await Promise.all([
        database.communityPost.findMany({ where: { ...postWhere, deletedAt: null, community: { dataOrigin: 'REAL' }, createdAt: time }, select: { id: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take }),
        likeWhere ? database.like.findMany({
          where: { ...likeWhere, track: { dataOrigin: 'REAL' }, createdAt: time },
          select: { userId: true, trackId: true, createdAt: true, user: { select: { username: true, displayName: true } }, track: { select: { slug: true, title: true, artist: { select: { name: true } } } } },
          orderBy: [{ createdAt: 'desc' }, { userId: 'desc' }, { trackId: 'desc' }], take,
        }) : [],
        database.review.findMany({
          where: { ...reviewWhere, isPublic: true, user: { dataOrigin: 'REAL' }, track: { dataOrigin: 'REAL' }, createdAt: time },
          select: { userId: true, trackId: true, createdAt: true, rating: true, body: true, user: { select: { username: true, displayName: true } }, track: { select: { slug: true, title: true, artist: { select: { name: true } } } } },
          orderBy: [{ createdAt: 'desc' }, { userId: 'desc' }, { trackId: 'desc' }], take,
        }),
      ]);
      type Item = { at: Date; key: string; build: () => FeedEntry | null };
      const byPost = new Map<string, Post>();
      const items: Item[] = [
        ...postRows.map(row => ({ at: row.createdAt, key: `p:${row.id}`, build: () => { const post = byPost.get(row.id); return post ? { kind: 'POST' as const, at: row.createdAt.toISOString(), key: `p:${row.id}`, post } : null; } })),
        ...likeRows.map(row => ({ at: row.createdAt, key: `l:${row.userId}:${row.trackId}`, build: () => ({ kind: 'LIKE' as const, at: row.createdAt.toISOString(), key: `l:${row.userId}:${row.trackId}`, person: row.user, track: { slug: row.track.slug, title: row.track.title, artist: row.track.artist.name } }) })),
        ...reviewRows.map(row => ({ at: row.createdAt, key: `r:${row.userId}:${row.trackId}`, build: () => ({ kind: 'REVIEW' as const, at: row.createdAt.toISOString(), key: `r:${row.userId}:${row.trackId}`, person: row.user, track: { slug: row.track.slug, title: row.track.title, artist: row.track.artist.name }, rating: row.rating, body: row.body }) })),
      ];
      const newer = (a: Item, b: { at: Date; key: string }) => a.at.getTime() - b.at.getTime() || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      const page = items
        .filter(item => !query.before || newer(item, query.before) < 0)
        .sort((a, b) => newer(b, a))
        .slice(0, query.limit);
      const postIds = page.filter(item => item.key.startsWith('p:')).map(item => item.key.slice(2));
      for (const post of await posts.many(viewerId, postIds)) byPost.set(post.id, post);
      const entries = page.flatMap(item => item.build() ?? []);
      const last = page.at(-1);
      return { entries, next: page.length === query.limit && last ? `${last.at.toISOString()}~${last.key}` : null };
    },
  };
}
