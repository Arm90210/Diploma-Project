import type { PrismaClient } from '@prisma/client';
import { REVIEWS_SHOWN, summarize, type MyReview, type ReviewInput, type TrackReviews } from './contract.js';

export class ReviewError extends Error {
  constructor(public code: 'NOT_FOUND', message: string) { super(message); }
}
export type ReviewService = {
  /** Anyone: public reviews and their summary. Signed in: also your own review, and people you blocked or who blocked you are left out of the list. */
  forTrack(viewerId: string | null, trackId: string): Promise<TrackReviews>;
  /** Create or replace your review (one per track). */
  save(userId: string, trackId: string, input: ReviewInput): Promise<MyReview>;
  remove(userId: string, trackId: string): Promise<void>;
};

// Rules: only REAL tracks can be reviewed and only REAL accounts' reviews are shown.
// Private reviews are returned to their author only and are left out of every count.
export function reviewService(database: PrismaClient): ReviewService {
  const realTrack = async (trackId: string) => {
    if (!(await database.track.findFirst({ where: { id: trackId, dataOrigin: 'REAL' }, select: { id: true } }))) throw new ReviewError('NOT_FOUND', 'Track not found');
  };
  const own = (row: { rating: number; body: string; isPublic: boolean; createdAt: Date; updatedAt: Date }): MyReview => ({
    rating: row.rating, body: row.body, isPublic: row.isPublic, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  });
  const ownFields = { rating: true, body: true, isPublic: true, createdAt: true, updatedAt: true } as const;
  return {
    async forTrack(viewerId, trackId) {
      await realTrack(trackId);
      const blocks = viewerId ? await database.userBlock.findMany({ where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] }, select: { blockerId: true, blockedId: true } }) : [];
      const hidden = blocks.map(row => row.blockerId === viewerId ? row.blockedId : row.blockerId);
      const published = { trackId, isPublic: true, user: { dataOrigin: 'REAL' as const } };
      const [counts, rows, mine] = await Promise.all([
        database.review.groupBy({ by: ['rating'], where: published, _count: { _all: true } }),
        database.review.findMany({
          where: { ...published, userId: { notIn: hidden } },
          select: { userId: true, rating: true, body: true, createdAt: true, user: { select: { username: true, displayName: true } } },
          orderBy: [{ createdAt: 'desc' }, { userId: 'desc' }], take: REVIEWS_SHOWN,
        }),
        viewerId ? database.review.findUnique({ where: { userId_trackId: { userId: viewerId, trackId } }, select: ownFields }) : null,
      ]);
      return {
        summary: summarize(counts.map(row => ({ rating: row.rating, count: row._count._all }))),
        mine: mine ? own(mine) : null,
        reviews: rows.map(row => ({ author: row.user, rating: row.rating, body: row.body, createdAt: row.createdAt.toISOString(), mine: row.userId === viewerId })),
      };
    },
    async save(userId, trackId, input) {
      await realTrack(trackId);
      return own(await database.review.upsert({
        where: { userId_trackId: { userId, trackId } },
        create: { userId, trackId, ...input },
        update: input,
        select: ownFields,
      }));
    },
    async remove(userId, trackId) {
      await database.review.deleteMany({ where: { userId, trackId } });
    },
  };
}
