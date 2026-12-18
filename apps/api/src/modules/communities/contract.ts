// Public shapes and input validation for communities (step 3b.2).
import type { PersonSummary } from '../social/contract.js';

export const MAX_OWNED = 10;
export const MAX_JOINED = 200;
export const COMMUNITY_TYPES = ['USER', 'ARTIST', 'GENRE'] as const;
export type CommunityType = typeof COMMUNITY_TYPES[number];
export type Role = 'OWNER' | 'MODERATOR' | 'MEMBER';

export type CommunityTarget = { kind: 'ARTIST' | 'GENRE'; id: string; name: string };
export type CommunitySummary = { slug: string; name: string; description: string; type: CommunityType; target: CommunityTarget | null; memberCount: number; createdAt: string; myRole: Role | null };
export type CommunityDetail = CommunitySummary & { owner: PersonSummary | null };
export type Member = PersonSummary & { role: Role; joinedAt: string };
export type Ban = PersonSummary & { bannedBy: PersonSummary | null; createdAt: string };
// Lower rank number = more authority. Non-members count as MEMBER.
export const RANK = { OWNER: 0, MODERATOR: 1, MEMBER: 2 } as const;

export type CommunityCreate = { slug: string; name: string; description: string; type: CommunityType; artistId: string | null; genreId: string | null };
export type CommunityUpdate = { name?: string; description?: string };
export type ListQuery = { q: string | null; type: CommunityType | null; mine: boolean; limit: number };

const plain = (value: object) => !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const isSlug = (value: unknown): value is string => typeof value === 'string' && value.length >= 3 && value.length <= 60 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);
const name = (value: unknown) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && [...trimmed].length <= 80 && !/[\u0000-\u001f\u007f-\u009f]/u.test(trimmed) ? trimmed : null;
};
// Descriptions may contain line breaks, but no other control characters.
const description = (value: unknown) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\r\n?/g, '\n').trim();
  return [...trimmed].length <= 500 && !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u.test(trimmed) ? trimmed : null;
};

export function parseCreate(body: unknown): CommunityCreate | null {
  if (!body || typeof body !== 'object' || !plain(body)) return null;
  const data = body as Record<string, unknown>;
  if (Object.keys(data).some(key => !['slug', 'name', 'description', 'type', 'artistId', 'genreId'].includes(key))) return null;
  const parsedName = name(data.name);
  const parsedDescription = data.description === undefined ? '' : description(data.description);
  const type = data.type;
  if (!isSlug(data.slug) || parsedName === null || parsedDescription === null || !COMMUNITY_TYPES.includes(type as CommunityType)) return null;
  const artistId = data.artistId ?? null;
  const genreId = data.genreId ?? null;
  // Exactly the target the type needs.
  if (type === 'USER' && (artistId !== null || genreId !== null)) return null;
  if (type === 'ARTIST' && (!isUuid(artistId) || genreId !== null)) return null;
  if (type === 'GENRE' && (!isUuid(genreId) || artistId !== null)) return null;
  return { slug: data.slug, name: parsedName, description: parsedDescription, type: type as CommunityType, artistId: artistId as string | null, genreId: genreId as string | null };
}

export function parseUpdate(body: unknown): CommunityUpdate | null {
  if (!body || typeof body !== 'object' || !plain(body)) return null;
  const data = body as Record<string, unknown>;
  const keys = Object.keys(data);
  if (!keys.length || keys.some(key => key !== 'name' && key !== 'description')) return null;
  const update: CommunityUpdate = {};
  if ('name' in data) { const value = name(data.name); if (value === null) return null; update.name = value; }
  if ('description' in data) { const value = description(data.description); if (value === null) return null; update.description = value; }
  return update;
}

export function parseRole(body: unknown): 'MODERATOR' | 'MEMBER' | null {
  if (!body || typeof body !== 'object' || !plain(body)) return null;
  const data = body as Record<string, unknown>;
  if (Object.keys(data).length !== 1 || (data.role !== 'MODERATOR' && data.role !== 'MEMBER')) return null;
  return data.role;
}

export function parseListQuery(query: Record<string, unknown>): ListQuery | null {
  if (Object.keys(query).some(key => !['q', 'type', 'mine', 'limit'].includes(key))) return null;
  const { q, type, mine, limit } = query;
  if ([q, type, mine, limit].some(value => value !== undefined && typeof value !== 'string')) return null;
  const search = typeof q === 'string' ? q.trim() : '';
  if ([...search].length > 80 || /[\u0000-\u001f\u007f]/u.test(search)) return null;
  if (type !== undefined && !COMMUNITY_TYPES.includes(type as CommunityType)) return null;
  if (mine !== undefined && mine !== 'true' && mine !== 'false') return null;
  const count = limit === undefined ? 20 : Number(limit);
  if (!Number.isInteger(count) || count < 1 || count > 50 || (limit !== undefined && !/^\d+$/.test(limit as string))) return null;
  return { q: search || null, type: (type as CommunityType | undefined) ?? null, mine: mine === 'true', limit: count };
}
