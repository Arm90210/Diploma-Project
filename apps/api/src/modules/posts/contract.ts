// Public shapes and input validation for community posts, replies and reactions (step 3b.3).
import { isUuid } from '../communities/contract.js';
import type { PersonSummary } from '../social/contract.js';

export const POST_MAX = 2000;
export const COMMENT_MAX = 1000;
export const MAX_COMMENTS_PER_POST = 500;
export const REACTIONS = ['LIKE', 'LOVE', 'FIRE', 'WOW'] as const;
export type Reaction = typeof REACTIONS[number];

export type PostTrack = { slug: string; title: string; artist: string };
export type Post = {
  id: string; community: { slug: string; name: string }; author: PersonSummary; body: string; track: PostTrack | null;
  createdAt: string; editedAt: string | null; commentCount: number; reactions: Record<Reaction, number>; myReaction: Reaction | null; mine: boolean;
};
// A deleted comment that still has visible replies stays as a placeholder: no author, no text.
export type Comment = { id: string; author: PersonSummary | null; body: string | null; deleted: boolean; createdAt: string; editedAt: string | null; mine: boolean };
export type Thread = Comment & { replies: Comment[] };

export type PostCreate = { body: string; trackSlug: string | null };
export type PostUpdate = { body?: string; trackSlug?: string | null };
export type CommentCreate = { body: string; parentId: string | null };
export type PostListQuery = { limit: number; before: string | null };

const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const onlyKeys = (data: Record<string, unknown>, allowed: string[]) => Object.keys(data).every(key => allowed.includes(key));
// Same public form as catalog track slugs (e.g. "study-0").
export const isTrackSlug = (value: unknown): value is string => typeof value === 'string' && value.length >= 1 && value.length <= 80 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);
// Text may contain line breaks, but no other control characters, and may not be blank.
const text = (value: unknown, max: number) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\r\n?/g, '\n').trim();
  return trimmed && [...trimmed].length <= max && !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u.test(trimmed) ? trimmed : null;
};

export function parsePostCreate(body: unknown): PostCreate | null {
  if (!plain(body) || !onlyKeys(body, ['body', 'trackSlug'])) return null;
  const parsed = text(body.body, POST_MAX);
  const trackSlug = body.trackSlug ?? null;
  if (parsed === null || (trackSlug !== null && !isTrackSlug(trackSlug))) return null;
  return { body: parsed, trackSlug };
}

export function parsePostUpdate(body: unknown): PostUpdate | null {
  if (!plain(body) || !Object.keys(body).length || !onlyKeys(body, ['body', 'trackSlug'])) return null;
  const update: PostUpdate = {};
  if ('body' in body) { const value = text(body.body, POST_MAX); if (value === null) return null; update.body = value; }
  if ('trackSlug' in body) { if (body.trackSlug !== null && !isTrackSlug(body.trackSlug)) return null; update.trackSlug = body.trackSlug as string | null; }
  return update;
}

export function parseCommentCreate(body: unknown): CommentCreate | null {
  if (!plain(body) || !onlyKeys(body, ['body', 'parentId'])) return null;
  const parsed = text(body.body, COMMENT_MAX);
  const parentId = body.parentId ?? null;
  if (parsed === null || (parentId !== null && !isUuid(parentId))) return null;
  return { body: parsed, parentId };
}

export function parseCommentUpdate(body: unknown): string | null {
  if (!plain(body) || Object.keys(body).length !== 1) return null;
  return text(body.body, COMMENT_MAX);
}

export function parseReaction(body: unknown): Reaction | null {
  if (!plain(body) || Object.keys(body).length !== 1 || !REACTIONS.includes(body.type as Reaction)) return null;
  return body.type as Reaction;
}

export function parsePostListQuery(query: Record<string, unknown>): PostListQuery | null {
  if (!onlyKeys(query, ['limit', 'before'])) return null;
  const { limit, before } = query;
  if (limit !== undefined && (typeof limit !== 'string' || !/^\d+$/.test(limit))) return null;
  const count = limit === undefined ? 20 : Number(limit);
  if (count < 1 || count > 50) return null;
  if (before !== undefined && !isUuid(before)) return null;
  return { limit: count, before: (before as string | undefined) ?? null };
}
