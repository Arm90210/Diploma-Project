import type { PersonSummary } from '../social/contract.js';

// Step 3.4: track ratings and reviews (docs/ARCHITECTURE.md, «Գնահատականներ և կարծիքներ»).
export const REVIEW_MAX = 1000;
export const REVIEWS_SHOWN = 50;
export type ReviewInput = { rating: number; body: string; isPublic: boolean };
/** Your own review, public or private. */
export type MyReview = ReviewInput & { createdAt: string; updatedAt: string };
export type PublicReview = { author: PersonSummary; rating: number; body: string; createdAt: string; mine: boolean };
/**
 * summary counts public ratings only (the same for everyone), so a private rating never shows in any number.
 * distribution[i] is the number of public (i + 1)-star ratings.
 */
export type TrackReviews = {
  summary: { count: number; average: number | null; distribution: number[] };
  mine: MyReview | null;
  reviews: PublicReview[];
};

const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

// Optional text: line breaks allowed, no other control characters; blank means "rating only".
function reviewText(value: unknown): string | null {
  if (value === undefined) return '';
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\r\n?/g, '\n').trim();
  return [...trimmed].length <= REVIEW_MAX && !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u.test(trimmed) ? trimmed : null;
}

/** Exactly { rating: 1–5 integer, isPublic: boolean, body?: string }. Visibility is always an explicit choice. */
export function parseReview(body: unknown): ReviewInput | null {
  if (!plain(body) || Object.keys(body).some(key => !['rating', 'body', 'isPublic'].includes(key))) return null;
  const { rating, isPublic } = body;
  const text = reviewText(body.body);
  if (!Number.isInteger(rating) || (rating as number) < 1 || (rating as number) > 5 || typeof isPublic !== 'boolean' || text === null) return null;
  return { rating: rating as number, body: text, isPublic };
}

/** Mean of public ratings to one decimal place, or null when there are none. */
export function summarize(counts: { rating: number; count: number }[]): TrackReviews['summary'] {
  const distribution = [0, 0, 0, 0, 0];
  for (const { rating, count } of counts) distribution[rating - 1]! += count;
  const count = distribution.reduce((sum, value) => sum + value, 0);
  const total = distribution.reduce((sum, value, index) => sum + value * (index + 1), 0);
  return { count, average: count ? Math.round((total / count) * 10) / 10 : null, distribution };
}
