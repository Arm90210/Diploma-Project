import type { PrismaClient } from '@prisma/client';
import { DAY_MS, utcDayStart } from './math.js';
import { computeCommunityPulse, type CommunityPulse } from './community-pulse.js';
import type { Origin, TrackRef } from './pulse.js';
import type { DatasetInfo } from './service.js';

export class CommunityPulseError extends Error { constructor(public code: 'NO_DATASET' | 'NOT_FOUND', message: string) { super(message); } }
export type CommunityPulseService = {
  /** Synthetic demonstration communities, for the Music Pulse page. Real communities are found on their own pages. */
  communities(): Promise<{ slug: string; name: string; memberCount: number }[]>;
  pulse(origin: Origin, slug: string): Promise<CommunityPulse & { community: { slug: string; name: string }; dataset: DatasetInfo | null }>;
};

// Loads one community's membership periods and its members' listens for the two weeks before the
// window close, and hands them to the pure computeCommunityPulse. As Music Pulse: real data closes
// at today's UTC midnight, synthetic data at the dataset's reference date. Only REAL members who
// turned on `discoverable` take part; every synthetic listener does.
export function communityPulseService(database: PrismaClient, now: () => number = Date.now): CommunityPulseService {
  return {
    async communities() {
      const rows = await database.community.findMany({ where: { dataOrigin: 'SYNTHETIC' }, select: { slug: true, name: true, _count: { select: { members: true } } }, orderBy: [{ members: { _count: 'desc' } }, { slug: 'asc' }] });
      return rows.map(row => ({ slug: row.slug, name: row.name, memberCount: row._count.members }));
    },
    async pulse(origin, slug) {
      const community = await database.community.findFirst({ where: { slug, dataOrigin: origin }, select: { id: true, slug: true, name: true } });
      if (!community) throw new CommunityPulseError('NOT_FOUND', 'Community not found');
      let end = now();
      let dataset: DatasetInfo | null = null;
      if (origin === 'SYNTHETIC') {
        const row = await database.syntheticDataset.findFirst({ orderBy: { createdAt: 'desc' } });
        if (!row) throw new CommunityPulseError('NO_DATASET', 'No synthetic dataset yet. Run npm run db:synthetic.');
        end = row.referenceDate.getTime();
        dataset = { generatorVersion: row.generatorVersion, seed: row.seed, referenceDate: row.referenceDate.toISOString(), createdAt: row.createdAt.toISOString() };
      }
      const close = utcDayStart(end), from = close - 14 * DAY_MS;
      const periods = await database.membershipPeriod.findMany({
        where: { communityId: community.id, joinedAt: { lt: new Date(close) }, OR: [{ leftAt: null }, { leftAt: { gt: new Date(from) } }] },
        select: { userId: true, joinedAt: true, leftAt: true },
      });
      const memberIds = [...new Set(periods.map(period => period.userId))];
      const [events, likes, takingPart] = await Promise.all([
        database.listeningEvent.findMany({ where: { dataOrigin: origin, userId: { in: memberIds }, occurredAt: { gte: new Date(from), lt: new Date(close) } }, select: { userId: true, trackId: true, occurredAt: true } }),
        database.like.findMany({ where: { userId: { in: memberIds }, createdAt: { gte: new Date(close - 7 * DAY_MS), lt: new Date(close) }, track: { dataOrigin: origin } }, select: { userId: true, trackId: true, createdAt: true } }),
        origin === 'REAL' ? database.user.findMany({ where: { id: { in: memberIds }, dataOrigin: 'REAL', discoverable: true }, select: { id: true } }) : Promise.resolve(null),
      ]);
      const eligible = takingPart ? new Set(takingPart.map(user => user.id)) : null;
      const tracks = await database.track.findMany({
        where: { id: { in: [...new Set(events.map(event => event.trackId))] }, dataOrigin: origin },
        select: { id: true, title: true, slug: true, artist: { select: { name: true } }, genres: { select: { genre: { select: { name: true } } } } },
      });
      const result = computeCommunityPulse({
        origin, end,
        periods: periods.map(period => ({ userId: period.userId, joinedAt: period.joinedAt.getTime(), leftAt: period.leftAt?.getTime() ?? null })),
        events: events.map(event => ({ userId: event.userId, trackId: event.trackId, at: event.occurredAt.getTime(), regionId: null })),
        likes: likes.map(like => ({ userId: like.userId, trackId: like.trackId, at: like.createdAt.getTime() })),
        tracks: new Map<string, TrackRef>(tracks.map(track => [track.id, { id: track.id, title: track.title, artist: track.artist.name, slug: track.slug }])),
        trackGenres: new Map(tracks.map(track => [track.id, track.genres.map(item => item.genre.name)])),
        eligible: eligible ? userId => eligible.has(userId) : undefined,
      });
      return { ...result, community: { slug: community.slug, name: community.name }, dataset };
    },
  };
}
