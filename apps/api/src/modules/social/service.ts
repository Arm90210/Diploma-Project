import type { Prisma, PrismaClient } from '@prisma/client';
import { MAX_BLOCKS, MAX_FOLLOWING, MAX_PROFILE_PLAYLISTS, type PersonSummary, type PublicProfile, type SocialOverview } from './contract.js';

export class SocialError extends Error {
  constructor(public code: 'NOT_FOUND' | 'SELF' | 'BLOCKED' | 'LIMIT', message: string) { super(message); }
}

// shareLikes: likes appear to followers (3b.5). discoverable: taste and memberships count in community suggestions (6b.2).
export type Settings = { shareLikes: boolean; discoverable: boolean };
export const SETTING_KEYS = ['shareLikes', 'discoverable'] as const;
const settingsSelect = { shareLikes: true, discoverable: true } as const;
export type SocialService = {
  settings(viewerId: string): Promise<Settings>;
  updateSettings(viewerId: string, input: Partial<Settings>): Promise<Settings>;
  overview(viewerId: string): Promise<SocialOverview>;
  profile(viewerId: string, username: string): Promise<PublicProfile>;
  follow(viewerId: string, username: string): Promise<void>;
  unfollow(viewerId: string, username: string): Promise<void>;
  block(viewerId: string, username: string): Promise<void>;
  unblock(viewerId: string, username: string): Promise<void>;
};

type Tx = Prisma.TransactionClient;
const summary = { username: true, displayName: true } as const;
const byUsername = (a: PersonSummary, b: PersonSummary) => a.username < b.username ? -1 : a.username > b.username ? 1 : 0;

// Rules (docs/COMMUNITIES.md):
// - Only REAL accounts take part; synthetic analytics users are never visible here.
// - Friends = mutual follows. Nobody can follow or block themselves.
// - A block deletes follows in both directions and stops new ones either way.
// - Someone who blocked you does not exist for you (404), so a block is never revealed.
// The viewer always comes from the session, never from the request.
export function socialService(database: PrismaClient): SocialService {
  async function findTarget(client: Tx | PrismaClient, username: string) {
    const user = await client.user.findFirst({ where: { username, dataOrigin: 'REAL' }, select: { id: true, username: true, displayName: true, createdAt: true } });
    if (!user) throw new SocialError('NOT_FOUND', 'User not found');
    return user;
  }
  async function blockBetween(client: Tx | PrismaClient, viewerId: string, targetId: string) {
    const rows = await client.userBlock.findMany({ where: { OR: [{ blockerId: viewerId, blockedId: targetId }, { blockerId: targetId, blockedId: viewerId }] }, select: { blockerId: true } });
    return { blocking: rows.some(row => row.blockerId === viewerId), blockedBy: rows.some(row => row.blockerId === targetId) };
  }
  // Lock both accounts in a fixed order so a follow and a block between the same
  // two people cannot interleave (no follow can survive a concurrent block).
  async function lockPair(tx: Tx, a: string, b: string) {
    const [first, second] = a < b ? [a, b] : [b, a];
    await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${first}::uuid, ${second}::uuid) ORDER BY id FOR NO KEY UPDATE`;
  }
  async function visibleTarget(client: Tx | PrismaClient, viewerId: string, username: string) {
    const target = await findTarget(client, username);
    if (target.id !== viewerId && (await blockBetween(client, viewerId, target.id)).blockedBy) throw new SocialError('NOT_FOUND', 'User not found');
    return target;
  }

  return {
    async settings(viewerId) {
      return database.user.findUniqueOrThrow({ where: { id: viewerId }, select: settingsSelect });
    },
    async updateSettings(viewerId, input) {
      return database.user.update({ where: { id: viewerId }, data: input, select: settingsSelect });
    },
    async overview(viewerId) {
      const [following, followers, blocked] = await database.$transaction([
        database.userFollow.findMany({ where: { followerId: viewerId, followed: { dataOrigin: 'REAL' } }, select: { followed: { select: summary } } }),
        database.userFollow.findMany({ where: { followedId: viewerId, follower: { dataOrigin: 'REAL' } }, select: { follower: { select: summary } } }),
        database.userBlock.findMany({ where: { blockerId: viewerId }, select: { blocked: { select: summary } } }),
      ]);
      const out = following.map(row => row.followed).sort(byUsername);
      const inc = followers.map(row => row.follower).sort(byUsername);
      const followerNames = new Set(inc.map(person => person.username));
      return { following: out, followers: inc, friends: out.filter(person => followerNames.has(person.username)), blocked: blocked.map(row => row.blocked).sort(byUsername) };
    },
    async profile(viewerId, username) {
      const target = await visibleTarget(database, viewerId, username);
      const self = target.id === viewerId;
      const [followerCount, followingCount, edges, blocks, playlists] = await Promise.all([
        database.userFollow.count({ where: { followedId: target.id, follower: { dataOrigin: 'REAL' } } }),
        database.userFollow.count({ where: { followerId: target.id, followed: { dataOrigin: 'REAL' } } }),
        self ? [] : database.userFollow.findMany({ where: { OR: [{ followerId: viewerId, followedId: target.id }, { followerId: target.id, followedId: viewerId }] }, select: { followerId: true } }),
        self ? { blocking: false } : blockBetween(database, viewerId, target.id),
        // Public playlists only, even on your own profile: this is how others see you.
        database.playlist.findMany({
          where: { ownerId: target.id, isPublic: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: MAX_PROFILE_PLAYLISTS,
          select: { id: true, title: true, _count: { select: { tracks: { where: { track: { dataOrigin: 'REAL' } } } } } },
        }),
      ]);
      const following = edges.some(edge => edge.followerId === viewerId);
      const followedBy = edges.some(edge => edge.followerId === target.id);
      return {
        username: target.username, displayName: target.displayName, joinedAt: target.createdAt.toISOString(), followerCount, followingCount,
        relationship: { self, following, followedBy, friends: following && followedBy, blocking: blocks.blocking },
        playlists: playlists.map(list => ({ id: list.id, title: list.title, trackCount: list._count.tracks })),
      };
    },
    async follow(viewerId, username) {
      await database.$transaction(async tx => {
        const target = await findTarget(tx, username);
        if (target.id === viewerId) throw new SocialError('SELF', 'You cannot follow yourself');
        await lockPair(tx, viewerId, target.id);
        const blocks = await blockBetween(tx, viewerId, target.id);
        if (blocks.blockedBy) throw new SocialError('NOT_FOUND', 'User not found');
        if (blocks.blocking) throw new SocialError('BLOCKED', 'Unblock this user before following them');
        if (await tx.userFollow.findUnique({ where: { followerId_followedId: { followerId: viewerId, followedId: target.id } }, select: { followerId: true } })) return; // idempotent
        if (await tx.userFollow.count({ where: { followerId: viewerId } }) >= MAX_FOLLOWING) throw new SocialError('LIMIT', `You can follow up to ${MAX_FOLLOWING} people`);
        await tx.userFollow.create({ data: { followerId: viewerId, followedId: target.id } });
      });
    },
    async unfollow(viewerId, username) {
      const target = await visibleTarget(database, viewerId, username);
      await database.userFollow.deleteMany({ where: { followerId: viewerId, followedId: target.id } }); // idempotent
    },
    async block(viewerId, username) {
      await database.$transaction(async tx => {
        const target = await findTarget(tx, username); // you may block someone who already blocked you
        if (target.id === viewerId) throw new SocialError('SELF', 'You cannot block yourself');
        await lockPair(tx, viewerId, target.id);
        await tx.userFollow.deleteMany({ where: { OR: [{ followerId: viewerId, followedId: target.id }, { followerId: target.id, followedId: viewerId }] } });
        if (await tx.userBlock.findUnique({ where: { blockerId_blockedId: { blockerId: viewerId, blockedId: target.id } }, select: { blockerId: true } })) return; // idempotent
        if (await tx.userBlock.count({ where: { blockerId: viewerId } }) >= MAX_BLOCKS) throw new SocialError('LIMIT', `You can block up to ${MAX_BLOCKS} people`);
        await tx.userBlock.create({ data: { blockerId: viewerId, blockedId: target.id } });
      });
    },
    async unblock(viewerId, username) {
      const target = await findTarget(database, username);
      await database.userBlock.deleteMany({ where: { blockerId: viewerId, blockedId: target.id } }); // follows are not restored
    },
  };
}
