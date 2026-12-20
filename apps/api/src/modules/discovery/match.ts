// Community matching (docs/COMMUNITIES.md, «Community Discovery մոդելը», step 6b.2). Pure.
//   C(u,c) = Σ w_i·x_i / Σ w_i over the available signals x_i ∈ {S, A, F},
//   with w = 0.60 (S), 0.25 (A), 0.15 (F): renormalised, so a missing signal is neither 0 nor 1.
// Fallbacks, each labelled in `basis`:
//   metadata  no S or A (fewer than 10 eligible members) but the community declares a genre or an
//             artist: similarity to that one genre or artist, cos(v_u, e_g) = v_u[g] / ‖v_u‖
//   popular   nothing personal is known: communities by current member count
// 100·C is a match score for ranking, not a probability of liking a community.
import type { Vector } from '../recommend/model.js';
import type { Signals } from './signals.js';

export const MATCH_WEIGHTS = { similarity: 0.60, artists: 0.25, friends: 0.15 } as const;
export type SignalName = keyof typeof MATCH_WEIGHTS;
export type Candidate = { id: string; slug: string; genre: string | null; artistId: string | null; memberCount: number };
export type Match = {
  communityId: string;
  basis: 'match' | 'metadata' | 'popular';
  score: number | null;                           // in [0, 1]; null for popular
  used: SignalName[];                             // signals in the score, in weight order
  similarity: number | null; artists: number | null;
  friendsHere: boolean;                           // only whether some friends are members, never how many
};

/** Weighted mean over the available signals; null when none is available. */
export function combine(signals: Pick<Signals, SignalName>, weights: Record<SignalName, number> = MATCH_WEIGHTS): { score: number; used: SignalName[] } | null {
  const used = (Object.keys(weights) as SignalName[]).filter(name => signals[name] !== null && weights[name] > 0);
  if (!used.length) return null;
  const total = used.reduce((sum, name) => sum + weights[name], 0);
  return { score: used.reduce((sum, name) => sum + weights[name] * signals[name]!, 0) / total, used };
}

/** Cosine between a vector and the unit vector of one key: v[key] / ‖v‖ (0 for an empty vector). */
export function oneHotCosine(vector: Vector | undefined, key: string): number {
  if (!vector) return 0;
  const norm = Math.sqrt([...vector.values()].reduce((sum, value) => sum + value * value, 0));
  return norm ? (vector.get(key) ?? 0) / norm : 0;
}

export type RankInput = {
  candidates: Candidate[];
  exclude: Set<string>;                            // joined or banned communities
  signals: (communityId: string) => Signals;
  genres: Vector | undefined;                      // the user's own vectors, for the metadata fallback
  artists: Vector | undefined;
  limit: number;
  weights?: Record<SignalName, number>;
};

/**
 * Personal matches (full or metadata) first, by score, then member count, then slug; the rest of
 * the list is filled with popular communities by member count, then slug. Deterministic.
 */
export function rankCommunities(input: RankInput): Match[] {
  const personal: (Match & { slug: string; members: number })[] = [];
  const rest: Candidate[] = [];
  for (const candidate of input.candidates) {
    if (input.exclude.has(candidate.id)) continue;
    const signals = input.signals(candidate.id);
    const friendsHere = (signals.friends ?? 0) > 0;
    const combined = combine(signals, input.weights);
    // A full match needs S or A: friends alone say nothing about the community's music.
    if (combined && (signals.similarity !== null || signals.artists !== null)) {
      personal.push({ communityId: candidate.id, basis: 'match', score: combined.score, used: combined.used, similarity: signals.similarity, artists: signals.artists, friendsHere, slug: candidate.slug, members: candidate.memberCount });
      continue;
    }
    const declared = candidate.genre !== null && input.genres?.size ? oneHotCosine(input.genres, candidate.genre)
      : candidate.artistId !== null && input.artists?.size ? oneHotCosine(input.artists, candidate.artistId) : null;
    if (declared !== null) {
      personal.push({ communityId: candidate.id, basis: 'metadata', score: declared, used: [], similarity: null, artists: null, friendsHere, slug: candidate.slug, members: candidate.memberCount });
      continue;
    }
    rest.push(candidate);
  }
  personal.sort((a, b) => b.score! - a.score! || b.members - a.members || (a.slug < b.slug ? -1 : 1));
  const popular = rest.filter(candidate => candidate.memberCount > 0).sort((a, b) => b.memberCount - a.memberCount || (a.slug < b.slug ? -1 : 1));
  return [
    ...personal.map(({ slug: _slug, members: _members, ...match }) => match),
    ...popular.map(candidate => ({ communityId: candidate.id, basis: 'popular' as const, score: null, used: [], similarity: null, artists: null, friendsHere: (input.signals(candidate.id).friends ?? 0) > 0 })),
  ].slice(0, input.limit);
}
