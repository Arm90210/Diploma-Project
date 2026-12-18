import { Prisma, type PrismaClient } from '@prisma/client';
import { MAX_JOINED, MAX_OWNED, RANK, type Ban, type CommunityCreate, type CommunityDetail, type CommunitySummary, type CommunityUpdate, type ListQuery, type Member, type Role } from './contract.js';

export class CommunityError extends Error {
  constructor(public code: 'NOT_FOUND' | 'FORBIDDEN' | 'SLUG_TAKEN' | 'TARGET_NOT_FOUND' | 'OWNER_MUST_TRANSFER' | 'NOT_MEMBER' | 'INVALID' | 'LIMIT' | 'BANNED', message: string) { super(message); }
}

export type CommunityService = {
  list(viewerId: string, query: ListQuery): Promise<CommunitySummary[]>;
  get(viewerId: string, slug: string): Promise<CommunityDetail>;
  members(viewerId: string, slug: string): Promise<Member[]>;
  create(viewerId: string, input: CommunityCreate): Promise<CommunityDetail>;
  update(viewerId: string, slug: string, input: CommunityUpdate): Promise<CommunityDetail>;
  remove(viewerId: string, slug: string): Promise<void>;
  join(viewerId: string, slug: string): Promise<void>;
  leave(viewerId: string, slug: string): Promise<void>;
  setRole(viewerId: string, slug: string, username: string, role: 'MODERATOR' | 'MEMBER'): Promise<void>;
  transfer(viewerId: string, slug: string, username: string): Promise<void>;
  bans(viewerId: string, slug: string): Promise<Ban[]>;
  ban(viewerId: string, slug: string, username: string): Promise<void>;
  unban(viewerId: string, slug: string, username: string): Promise<void>;
};

type Tx = Prisma.TransactionClient;
const real = { dataOrigin: 'REAL' } as const;
export const summarySelect = {
  id: true, slug: true, name: true, description: true, type: true, createdAt: true, ownerId: true,
  artist: { select: { id: true, name: true } }, genre: { select: { id: true, name: true } },
  owner: { select: { username: true, displayName: true } },
  _count: { select: { members: true } },
} satisfies Prisma.CommunitySelect;
type Row = Prisma.CommunityGetPayload<{ select: typeof summarySelect }>;
export function toCommunitySummary(row: Row, myRole: Role | null): CommunitySummary {
  const target = row.artist ? { kind: 'ARTIST' as const, ...row.artist } : row.genre ? { kind: 'GENRE' as const, ...row.genre } : null;
  return { slug: row.slug, name: row.name, description: row.description, type: row.type, target, memberCount: row._count.members, createdAt: row.createdAt.toISOString(), myRole };
}
const toSummary = toCommunitySummary;

// Rules (docs/COMMUNITIES.md):
// - Only REAL communities are visible. Anyone signed in can join a public community.
// - The creator is the single OWNER; ownership must be transferred before the owner can leave.
// - Only the owner edits, deletes, assigns moderators and transfers ownership.
// - Every join opens a MembershipPeriod and every leave closes it (history for analytics).
// - People who blocked the viewer are left out of member lists (and as owner).
// - Owners and moderators ban people of lower rank (moderators ban members and
//   non-members; the owner also bans moderators). A ban ends membership, closing its
//   period, and refuses rejoining until lifted. Only they see and lift bans.
// Membership changes lock the community row, so concurrent joins, leaves and transfers serialize.
export function communityService(database: PrismaClient): CommunityService {
  async function blockedViewerIds(client: Tx | PrismaClient, viewerId: string) {
    const rows = await client.userBlock.findMany({ where: { blockedId: viewerId }, select: { blockerId: true } });
    return new Set(rows.map(row => row.blockerId));
  }
  async function roleOf(client: Tx | PrismaClient, communityId: string, userId: string): Promise<Role | null> {
    const member = await client.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } }, select: { role: true } });
    return member?.role ?? null;
  }
  async function detail(client: PrismaClient, viewerId: string, slug: string): Promise<CommunityDetail> {
    const row = await client.community.findFirst({ where: { slug, ...real }, select: summarySelect });
    if (!row) throw new CommunityError('NOT_FOUND', 'Community not found');
    const [myRole, blockers] = await Promise.all([roleOf(client, row.id, viewerId), blockedViewerIds(client, viewerId)]);
    return { ...toSummary(row, myRole), owner: blockers.has(row.ownerId) ? null : row.owner };
  }
  async function lock(tx: Tx, slug: string) {
    const rows = await tx.$queryRaw<{ id: string; ownerId: string }[]>`SELECT id, "ownerId" FROM "Community" WHERE slug = ${slug} AND "dataOrigin" = 'REAL' FOR NO KEY UPDATE`;
    const [community] = rows;
    if (!community) throw new CommunityError('NOT_FOUND', 'Community not found');
    return community;
  }
  async function requireOwner(tx: Tx, slug: string, viewerId: string) {
    const community = await lock(tx, slug);
    if (community.ownerId !== viewerId) throw new CommunityError('FORBIDDEN', 'Only the owner can do this');
    return community;
  }
  async function memberByUsername(tx: Tx, communityId: string, username: string) {
    const member = await tx.communityMember.findFirst({ where: { communityId, user: { username } }, select: { userId: true, role: true } });
    if (!member) throw new CommunityError('NOT_MEMBER', 'That person is not a member of this community');
    return member;
  }
  async function addMember(tx: Tx, communityId: string, userId: string, role: Role) {
    const now = new Date();
    await tx.communityMember.create({ data: { communityId, userId, role, joinedAt: now } });
    await tx.membershipPeriod.create({ data: { communityId, userId, joinedAt: now } });
  }
  async function lockUser(tx: Tx, userId: string) { await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR NO KEY UPDATE`; }
  async function requireModerator(tx: Tx, communityId: string, viewerId: string) {
    const role = await roleOf(tx, communityId, viewerId);
    if (role !== 'OWNER' && role !== 'MODERATOR') throw new CommunityError('FORBIDDEN', 'Only the owner and moderators can do this');
    return role;
  }
  async function realUser(tx: Tx, username: string) {
    const user = await tx.user.findFirst({ where: { username, dataOrigin: 'REAL' }, select: { id: true } });
    if (!user) throw new CommunityError('NOT_FOUND', 'User not found');
    return user;
  }
  async function checkJoinLimit(tx: Tx, userId: string) {
    if (await tx.communityMember.count({ where: { userId } }) >= MAX_JOINED) throw new CommunityError('LIMIT', `You can be in up to ${MAX_JOINED} communities`);
  }

  return {
    async list(viewerId, query) {
      const where: Prisma.CommunityWhereInput = {
        ...real,
        ...(query.type ? { type: query.type } : {}),
        ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
        ...(query.mine ? { members: { some: { userId: viewerId } } } : {}),
      };
      const rows = await database.community.findMany({ where, select: summarySelect, orderBy: [{ members: { _count: 'desc' } }, { createdAt: 'desc' }, { id: 'asc' }], take: query.limit });
      const mine = await database.communityMember.findMany({ where: { userId: viewerId, communityId: { in: rows.map(row => row.id) } }, select: { communityId: true, role: true } });
      const roles = new Map(mine.map(row => [row.communityId, row.role]));
      return rows.map(row => toSummary(row, roles.get(row.id) ?? null));
    },
    get: (viewerId, slug) => detail(database, viewerId, slug),
    async members(viewerId, slug) {
      const community = await database.community.findFirst({ where: { slug, ...real }, select: { id: true } });
      if (!community) throw new CommunityError('NOT_FOUND', 'Community not found');
      const [rows, blockers] = await Promise.all([
        database.communityMember.findMany({ where: { communityId: community.id }, select: { userId: true, role: true, joinedAt: true, user: { select: { username: true, displayName: true } } } }),
        blockedViewerIds(database, viewerId),
      ]);
      const rank = { OWNER: 0, MODERATOR: 1, MEMBER: 2 } as const;
      return rows.filter(row => !blockers.has(row.userId))
        .sort((a, b) => rank[a.role] - rank[b.role] || a.joinedAt.getTime() - b.joinedAt.getTime() || (a.user.username < b.user.username ? -1 : 1))
        .map(row => ({ ...row.user, role: row.role, joinedAt: row.joinedAt.toISOString() }));
    },
    async create(viewerId, input) {
      try {
        await database.$transaction(async tx => {
          await lockUser(tx, viewerId); // the two limits below cannot be raced
          if (await tx.community.count({ where: { ownerId: viewerId } }) >= MAX_OWNED) throw new CommunityError('LIMIT', `You can own up to ${MAX_OWNED} communities`);
          await checkJoinLimit(tx, viewerId);
          if (input.artistId && !await tx.artist.findUnique({ where: { id: input.artistId }, select: { id: true } })) throw new CommunityError('TARGET_NOT_FOUND', 'Artist not found');
          if (input.genreId && !await tx.genre.findUnique({ where: { id: input.genreId }, select: { id: true } })) throw new CommunityError('TARGET_NOT_FOUND', 'Genre not found');
          const community = await tx.community.create({ data: { ...input, ownerId: viewerId }, select: { id: true } });
          await addMember(tx, community.id, viewerId, 'OWNER');
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new CommunityError('SLUG_TAKEN', 'That community address is already taken');
        throw error;
      }
      // Read back after commit: Prisma runs nested selects in parallel, which a
      // transaction's single connection should not be asked to do.
      return detail(database, viewerId, input.slug);
    },
    async update(viewerId, slug, input) {
      await database.$transaction(async tx => {
        const community = await requireOwner(tx, slug, viewerId);
        await tx.community.update({ where: { id: community.id }, data: input });
      });
      return detail(database, viewerId, slug);
    },
    async remove(viewerId, slug) {
      await database.$transaction(async tx => {
        const community = await requireOwner(tx, slug, viewerId);
        await tx.community.delete({ where: { id: community.id } }); // members and history cascade
      });
    },
    async join(viewerId, slug) {
      await database.$transaction(async tx => {
        const community = await lock(tx, slug);
        if (await roleOf(tx, community.id, viewerId)) return; // idempotent
        if (await tx.communityBan.findUnique({ where: { communityId_userId: { communityId: community.id, userId: viewerId } }, select: { userId: true } })) throw new CommunityError('BANNED', 'You are banned from this community');
        await lockUser(tx, viewerId);
        await checkJoinLimit(tx, viewerId);
        await addMember(tx, community.id, viewerId, 'MEMBER');
      });
    },
    async leave(viewerId, slug) {
      await database.$transaction(async tx => {
        const community = await lock(tx, slug);
        const role = await roleOf(tx, community.id, viewerId);
        if (!role) return; // idempotent
        if (role === 'OWNER') throw new CommunityError('OWNER_MUST_TRANSFER', 'Transfer ownership before leaving');
        await tx.communityMember.delete({ where: { communityId_userId: { communityId: community.id, userId: viewerId } } });
        await tx.membershipPeriod.updateMany({ where: { communityId: community.id, userId: viewerId, leftAt: null }, data: { leftAt: new Date() } });
      });
    },
    async setRole(viewerId, slug, username, role) {
      await database.$transaction(async tx => {
        const community = await requireOwner(tx, slug, viewerId);
        const member = await memberByUsername(tx, community.id, username);
        if (member.role === 'OWNER') throw new CommunityError('INVALID', 'Use ownership transfer to change the owner');
        await tx.communityMember.update({ where: { communityId_userId: { communityId: community.id, userId: member.userId } }, data: { role } });
      });
    },
    async transfer(viewerId, slug, username) {
      await database.$transaction(async tx => {
        const community = await requireOwner(tx, slug, viewerId);
        const member = await memberByUsername(tx, community.id, username);
        if (member.userId === viewerId) throw new CommunityError('INVALID', 'You already own this community');
        // Demote first: the partial unique index allows only one OWNER row at a time.
        await tx.communityMember.update({ where: { communityId_userId: { communityId: community.id, userId: viewerId } }, data: { role: 'MODERATOR' } });
        await tx.communityMember.update({ where: { communityId_userId: { communityId: community.id, userId: member.userId } }, data: { role: 'OWNER' } });
        await tx.community.update({ where: { id: community.id }, data: { ownerId: member.userId } });
      });
    },
    async bans(viewerId, slug) {
      const community = await database.community.findFirst({ where: { slug, ...real }, select: { id: true } });
      if (!community) throw new CommunityError('NOT_FOUND', 'Community not found');
      const role = await roleOf(database, community.id, viewerId);
      if (role !== 'OWNER' && role !== 'MODERATOR') throw new CommunityError('FORBIDDEN', 'Only the owner and moderators can do this');
      const rows = await database.communityBan.findMany({ where: { communityId: community.id }, orderBy: [{ createdAt: 'desc' }, { userId: 'asc' }], take: 500, select: { createdAt: true, user: { select: { username: true, displayName: true } }, bannedBy: { select: { username: true, displayName: true } } } });
      return rows.map(row => ({ ...row.user, bannedBy: row.bannedBy, createdAt: row.createdAt.toISOString() }));
    },
    async ban(viewerId, slug, username) {
      await database.$transaction(async tx => {
        const community = await lock(tx, slug);
        const role = await requireModerator(tx, community.id, viewerId);
        const target = await realUser(tx, username);
        if (target.id === viewerId) throw new CommunityError('INVALID', 'You cannot ban yourself');
        const targetRole = await roleOf(tx, community.id, target.id);
        if (RANK[targetRole ?? 'MEMBER'] <= RANK[role]) throw new CommunityError('FORBIDDEN', 'You can only ban people below your role');
        if (targetRole) {
          await tx.communityMember.delete({ where: { communityId_userId: { communityId: community.id, userId: target.id } } });
          await tx.membershipPeriod.updateMany({ where: { communityId: community.id, userId: target.id, leftAt: null }, data: { leftAt: new Date() } });
        }
        await tx.communityBan.upsert({ where: { communityId_userId: { communityId: community.id, userId: target.id } }, create: { communityId: community.id, userId: target.id, bannedById: viewerId }, update: {} }); // idempotent
      });
    },
    async unban(viewerId, slug, username) {
      await database.$transaction(async tx => {
        const community = await lock(tx, slug);
        await requireModerator(tx, community.id, viewerId);
        const target = await realUser(tx, username);
        await tx.communityBan.deleteMany({ where: { communityId: community.id, userId: target.id } }); // idempotent
      });
    },
  };
}
