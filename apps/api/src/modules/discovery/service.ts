import type { PrismaClient } from '@prisma/client';
import type { CommunitySummary } from '../communities/contract.js';
import { summarySelect, toCommunitySummary } from '../communities/service.js';
import { HISTORY_DAYS } from '../recommend/service.js';
import { MATCH_WEIGHTS, rankCommunities, type Match } from './match.js';
import { MIN_COMMUNITY_MEMBERS, discoverySignals } from './signals.js';

export type Suggestion = Omit<Match, 'communityId'> & { community: CommunitySummary };
export type Suggestions = { suggestions: Suggestion[]; rules: { historyDays: number; minimumMembers: number; weights: typeof MATCH_WEIGHTS }; discoverable: boolean };
export type DiscoveryService = { communities(viewerId: string, limit: number): Promise<Suggestions> };

// Live community suggestions from REAL data only (docs/COMMUNITIES.md, step 6b.2):
// - listening taste from counted listens in the last 180 days (as for song recommendations);
// - only people who turned on `discoverable` count in community centroids and friend shares;
//   the viewer's own taste is used for their own suggestions whatever their setting;
// - communities the viewer belongs to or is banned from are left out;
// - explanations say whether some friends are members, never who or how many.
export function discoveryService(database: PrismaClient, now: () => number = Date.now): DiscoveryService {
  return {
    async communities(viewerId, limit) {
      const at = now();
      const since = new Date(at - HISTORY_DAYS * 86_400_000);
      const real = { dataOrigin: 'REAL' } as const;
      const [events, tracks, members, follows, blocks, open, communities, mine, banned, viewer] = await Promise.all([
        database.listeningEvent.findMany({ where: { ...real, occurredAt: { gte: since }, track: real }, select: { userId: true, trackId: true, occurredAt: true } }),
        database.track.findMany({ where: real, select: { id: true, artistId: true, genres: { select: { genre: { select: { name: true } } } } } }),
        database.communityMember.findMany({ where: { community: real, user: real }, select: { communityId: true, userId: true, joinedAt: true } }),
        database.userFollow.findMany({ where: { follower: real, followed: real }, select: { followerId: true, followedId: true, createdAt: true } }),
        database.userBlock.findMany({ select: { blockerId: true, blockedId: true, createdAt: true } }),
        database.user.findMany({ where: { ...real, discoverable: true }, select: { id: true } }),
        database.community.findMany({ where: real, select: summarySelect }),
        database.communityMember.findMany({ where: { userId: viewerId }, select: { communityId: true } }),
        database.communityBan.findMany({ where: { userId: viewerId }, select: { communityId: true } }),
        database.user.findUniqueOrThrow({ where: { id: viewerId }, select: { discoverable: true } }),
      ]);
      const eligible = new Set(open.map(user => user.id));
      const model = discoverySignals({
        at: at + 1, // include everything up to now
        events: events.map(event => ({ userId: event.userId, trackId: event.trackId, at: event.occurredAt.getTime(), regionId: null })),
        trackGenres: new Map(tracks.map(track => [track.id, track.genres.map(item => item.genre.name)])),
        trackArtists: new Map(tracks.map(track => [track.id, [track.artistId]])),
        periods: members.map(member => ({ communityId: member.communityId, userId: member.userId, joinedAt: member.joinedAt.getTime(), leftAt: null })),
        follows: follows.map(follow => ({ followerId: follow.followerId, followedId: follow.followedId, at: follow.createdAt.getTime() })),
        blocks: blocks.map(block => ({ blockerId: block.blockerId, blockedId: block.blockedId, at: block.createdAt.getTime() })),
        eligible: userId => eligible.has(userId),
      });
      const byId = new Map(communities.map(row => [row.id, row]));
      const ranked = rankCommunities({
        candidates: communities.map(row => ({ id: row.id, slug: row.slug, genre: row.genre?.name ?? null, artistId: row.artist?.id ?? null, memberCount: row._count.members })),
        exclude: new Set([...mine, ...banned].map(row => row.communityId)),
        signals: communityId => model.signals(viewerId, communityId),
        genres: model.genres.get(viewerId), artists: model.artists.get(viewerId), limit,
      });
      return {
        suggestions: ranked.map(({ communityId, ...match }) => ({ ...match, community: toCommunitySummary(byId.get(communityId)!, null) })),
        rules: { historyDays: HISTORY_DAYS, minimumMembers: MIN_COMMUNITY_MEMBERS, weights: MATCH_WEIGHTS },
        discoverable: viewer.discoverable,
      };
    },
  };
}
