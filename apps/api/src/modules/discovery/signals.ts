// Community Discovery signals (docs/COMMUNITIES.md, «Community Discovery մոդելը», step 6b.1).
// Pure: no database, clock or HTTP. Everything is computed "as of" a cutoff time, from listens
// before it and membership, follows and blocks in force at it, so an evaluation can build
// features at a training cutoff without seeing later data. For one user u and community c:
//   S(u,c)  cosine between u's genre vector and c's genre centroid
//   A(u,c)  Jaccard overlap of u's top 10 artists and c's top 10 artists
//   F(u,c)  share of u's eligible friends who are current members of c
// Each signal is in [0, 1], or null when unavailable. Combining them into a match score with
// fallbacks and explanations is step 6b.2.
import type { EventRow } from '../analytics/math.js';
import { cosine, preferenceVectors, type Vector } from '../recommend/model.js';

export const MIN_COMMUNITY_MEMBERS = 10; // eligible members (besides the candidate) for a centroid
export const TOP_ARTISTS = 10;

export type Period = { communityId: string; userId: string; joinedAt: number; leftAt: number | null };
export type Follow = { followerId: string; followedId: string; at: number };
export type Block = { blockerId: string; blockedId: string; at: number };
export type SignalInput = {
  at: number;                              // cutoff (exclusive for listens)
  events: EventRow[];                      // qualified listens; the caller picks the history window and origin
  trackGenres: Map<string, string[]>;
  trackArtists: Map<string, string[]>;
  periods: Period[];
  follows?: Follow[];
  blocks?: Block[];
  /** Who may contribute to aggregates and friend counts (discovery participation). Default: everyone. */
  eligible?: (userId: string) => boolean;
  minMembers?: number;
};
// eligibleMembers: members with genre history who may contribute, without the candidate (also below the threshold).
export type Signals = { similarity: number | null; artists: number | null; friends: number | null; eligibleMembers: number; friendCount: number };
type Profile = { members: Set<string>; genreSum: Vector; artistSum: Vector; genreCount: number; artistCount: number };

/** Scale a non-negative vector to sum to one; a zero vector stays empty. */
export function normalise(vector: Vector | undefined): Vector {
  const total = [...(vector?.values() ?? [])].reduce((sum, value) => sum + value, 0);
  return total > 0 ? new Map([...vector!].filter(([, value]) => value > 0).map(([key, value]) => [key, value / total])) : new Map();
}

/** Members of each community at time t: a period [joinedAt, leftAt) containing t. */
export function membersAt(periods: Period[], at: number): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const period of periods) {
    if (period.joinedAt > at || (period.leftAt !== null && period.leftAt <= at)) continue;
    result.set(period.communityId, (result.get(period.communityId) ?? new Set()).add(period.userId));
  }
  return result;
}

/** Mutual follows that both exist at time t, without a block either way at t. */
export function friendsAt(follows: Follow[], blocks: Block[], at: number): Map<string, Set<string>> {
  const edges = new Set(follows.filter(follow => follow.at <= at).map(follow => `${follow.followerId}|${follow.followedId}`));
  const blocked = new Set(blocks.filter(block => block.at <= at).flatMap(block => [`${block.blockerId}|${block.blockedId}`, `${block.blockedId}|${block.blockerId}`]));
  const result = new Map<string, Set<string>>();
  for (const edge of edges) {
    const [a, b] = edge.split('|') as [string, string];
    if (a === b || !edges.has(`${b}|${a}`) || blocked.has(edge)) continue;
    result.set(a, (result.get(a) ?? new Set()).add(b));
  }
  return result;
}

/** The k keys with the largest values, ties broken by key (deterministic). */
export function topKeys(vector: Vector | undefined, k: number): string[] {
  return [...(vector ?? [])].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, k).map(([key]) => key);
}

/** |A ∩ B| / |A ∪ B|; null when both are empty. */
export function jaccard(a: string[], b: string[]): number | null {
  const left = new Set(a), right = new Set(b);
  const union = new Set([...left, ...right]).size;
  if (!union) return null;
  let both = 0;
  for (const key of left) if (right.has(key)) both++;
  return both / union;
}

const add = (target: Vector, source: Vector, sign: 1 | -1) => { for (const [key, value] of source) target.set(key, (target.get(key) ?? 0) + sign * value); };

/**
 * Builds the per-user vectors and per-community sums once; `signals` then answers any
 * (user, community) pair in time proportional to the vector sizes. Centroids average each
 * eligible member's normalised vector, so every member weighs the same however much they listen,
 * and the candidate's own vector is taken out of every aggregate (leave-one-out).
 */
export function discoverySignals(input: SignalInput) {
  const eligible = input.eligible ?? (() => true);
  const minMembers = input.minMembers ?? MIN_COMMUNITY_MEMBERS;
  const events = input.events.filter(event => event.at < input.at);
  const genres = preferenceVectors(events, input.trackGenres);
  const artists = preferenceVectors(events, input.trackArtists);
  const shares = { genre: new Map([...genres].map(([user, vector]) => [user, normalise(vector)])), artist: new Map([...artists].map(([user, vector]) => [user, normalise(vector)])) };
  const members = membersAt(input.periods, input.at);
  const friends = friendsAt(input.follows ?? [], input.blocks ?? [], input.at);

  const profiles = new Map<string, Profile>();
  for (const [communityId, users] of members) {
    const profile: Profile = { members: users, genreSum: new Map(), artistSum: new Map(), genreCount: 0, artistCount: 0 };
    for (const user of users) {
      if (!eligible(user)) continue;
      const genre = shares.genre.get(user), artist = shares.artist.get(user);
      if (genre?.size) { add(profile.genreSum, genre, 1); profile.genreCount++; }
      if (artist?.size) { add(profile.artistSum, artist, 1); profile.artistCount++; }
    }
    profiles.set(communityId, profile);
  }

  /** Mean of the eligible members' normalised vectors without `userId`; vector null below the member threshold. */
  function centroid(communityId: string, kind: 'genre' | 'artist', userId?: string): { vector: Vector | null; members: number } {
    const profile = profiles.get(communityId);
    if (!profile) return { vector: null, members: 0 };
    const sum = new Map(kind === 'genre' ? profile.genreSum : profile.artistSum);
    let count = kind === 'genre' ? profile.genreCount : profile.artistCount;
    const own = userId === undefined ? undefined : shares[kind].get(userId);
    if (userId !== undefined && profile.members.has(userId) && eligible(userId) && own?.size) { add(sum, own, -1); count--; }
    if (count < minMembers) return { vector: null, members: count };
    // Leave-one-out subtraction can leave tiny rounding residue: clamp and drop it.
    return { vector: new Map([...sum].map(([key, value]) => [key, Math.max(0, value) / count] as [string, number]).filter(([, value]) => value > 1e-12)), members: count };
  }

  function signals(userId: string, communityId: string): Signals {
    const genre = centroid(communityId, 'genre', userId);
    const artist = centroid(communityId, 'artist', userId);
    const ownGenres = genres.get(userId), ownArtists = topKeys(artists.get(userId), TOP_ARTISTS);
    const circle = [...(friends.get(userId) ?? [])].filter(friend => friend !== userId && eligible(friend));
    const inside = members.get(communityId);
    return {
      similarity: genre.vector && ownGenres?.size ? cosine(ownGenres, genre.vector) : null,
      // No artist history of one's own means "unavailable", not a zero overlap.
      artists: artist.vector && ownArtists.length ? jaccard(ownArtists, topKeys(artist.vector, TOP_ARTISTS)) : null,
      friends: circle.length ? circle.filter(friend => inside?.has(friend)).length / circle.length : null,
      eligibleMembers: genre.members,
      friendCount: circle.length,
    };
  }

  return { signals, centroid, members, friends, genres, artists };
}
