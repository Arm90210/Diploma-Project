// Shapes of the social API (steps 3b.1–3b.5) as the web app uses them.
export type Person = { username: string; displayName: string };
export type Role = 'OWNER' | 'MODERATOR' | 'MEMBER';
export type CommunityType = 'USER' | 'ARTIST' | 'GENRE';
export type Community = {
  slug: string; name: string; description: string; type: CommunityType; target: { kind: 'ARTIST' | 'GENRE'; id: string; name: string } | null;
  memberCount: number; createdAt: string; myRole: Role | null; owner?: Person | null;
};
export type Member = Person & { role: Role; joinedAt: string };
export type Ban = Person & { bannedBy: Person | null; createdAt: string };
export const REACTIONS = ['LIKE', 'LOVE', 'FIRE', 'WOW'] as const;
export type Reaction = typeof REACTIONS[number];
export const REACTION_LABEL: Record<Reaction, string> = { LIKE: '👍', LOVE: '❤️', FIRE: '🔥', WOW: '😮' };
export const REACTION_NAME: Record<Reaction, string> = { LIKE: 'Like', LOVE: 'Love', FIRE: 'Fire', WOW: 'Wow' };
export type PostTrack = { slug: string; title: string; artist: string };
export type Post = {
  id: string; community: { slug: string; name: string }; author: Person; body: string; track: PostTrack | null;
  createdAt: string; editedAt: string | null; commentCount: number; reactions: Record<Reaction, number>; myReaction: Reaction | null; mine: boolean;
};
export type Comment = { id: string; author: Person | null; body: string | null; deleted: boolean; removed: boolean; createdAt: string; editedAt: string | null; mine: boolean };
export type Thread = Comment & { replies: Comment[] };
export const REPORT_REASONS = ['SPAM', 'HARASSMENT', 'HATE', 'OFF_TOPIC', 'OTHER'] as const;
export type ReportReason = typeof REPORT_REASONS[number];
export const REPORT_REASON_LABEL: Record<ReportReason, string> = { SPAM: 'Spam', HARASSMENT: 'Harassment', HATE: 'Hate', OFF_TOPIC: 'Off topic', OTHER: 'Something else' };
export type Report = {
  id: string; reason: ReportReason; note: string; reporter: Person; createdAt: string;
  target: { kind: 'POST' | 'COMMENT'; id: string; postId: string; body: string | null; author: Person; deleted: boolean };
  resolution: 'REMOVED' | 'DISMISSED' | null; resolvedAt: string | null; resolvedBy: Person | null;
};
export type Relationship = { self: boolean; following: boolean; followedBy: boolean; friends: boolean; blocking: boolean };
export type PublicProfile = Person & { joinedAt: string; followerCount: number; followingCount: number; relationship: Relationship; playlists: { id: string; title: string; trackCount: number }[] };
export type SocialOverview = { following: Person[]; followers: Person[]; friends: Person[]; blocked: Person[] };
export type FeedEntry =
  | { kind: 'POST'; at: string; key: string; post: Post }
  | { kind: 'LIKE'; at: string; key: string; person: Person; track: PostTrack }
  | { kind: 'REVIEW'; at: string; key: string; person: Person; track: PostTrack; rating: number; body: string };
export type FeedPage = { entries: FeedEntry[]; next: string | null };

// Hash routes: #community/<slug>, #user/<username>, #track/<slug>.
export const communityHref = (slug: string) => `#community/${encodeURIComponent(slug)}`;
export const personHref = (username: string) => `#user/${encodeURIComponent(username)}`;
export const trackHref = (slug: string) => `#track/${encodeURIComponent(slug)}`;

const minute = 60_000;
export function timeAgo(iso: string): string {
  const elapsed = Date.now() - new Date(iso).getTime();
  if (elapsed < minute) return 'just now';
  if (elapsed < 60 * minute) return `${Math.floor(elapsed / minute)} min ago`;
  if (elapsed < 24 * 60 * minute) return `${Math.floor(elapsed / (60 * minute))} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: elapsed > 300 * 24 * 60 * minute ? 'numeric' : undefined });
}
export const initial = (person: Person | null) => (person?.displayName.trim()[0] ?? '?').toUpperCase();
// Same rule as the API: 3–60 of a–z, 0–9 and single hyphens.
export const slugify = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

// Step 6b.2: sharing settings and community suggestions (GET /api/discovery/communities).
export type Settings = { shareLikes: boolean; discoverable: boolean };
export type Suggestion = {
  community: Community;
  basis: 'match' | 'metadata' | 'popular';
  score: number | null;
  used: ('similarity' | 'artists' | 'friends')[];
  similarity: number | null;
  artists: number | null;
  friendsHere: boolean;
};
export type Suggestions = { suggestions: Suggestion[]; rules: { historyDays: number; minimumMembers: number; weights: Record<'similarity' | 'artists' | 'friends', number> }; discoverable: boolean };
/** Plain-language reasons for a suggestion; never names or counts other people. */
export function suggestionReasons(item: Suggestion): string[] {
  const reasons: string[] = [];
  if (item.basis === 'match') {
    if (item.similarity !== null) reasons.push(`Your genre mix is ${Math.round(item.similarity * 100)}% like its members’`);
    if (item.artists !== null && item.artists > 0) reasons.push('Its members play artists you play');
  } else if (item.basis === 'metadata') {
    reasons.push(`Based on its ${item.community.target?.kind === 'ARTIST' ? 'artist' : 'genre'}, ${item.community.target?.name ?? ''}: too few members share their taste yet`);
  } else {
    reasons.push('Popular here: listen to more music for personal suggestions');
  }
  if (item.friendsHere) reasons.push('Some of your friends are members');
  return reasons;
}
