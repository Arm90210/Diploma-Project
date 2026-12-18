// Public shapes for the social API (step 3b.1). Email, password hash, region and
// consent details never leave the server: people are identified by username.
export const MAX_FOLLOWING = 1000;
export const MAX_BLOCKS = 1000;

export type PersonSummary = { username: string; displayName: string };
export type Relationship = { self: boolean; following: boolean; followedBy: boolean; friends: boolean; blocking: boolean };
export type ProfilePlaylist = { id: string; title: string; trackCount: number };
export const MAX_PROFILE_PLAYLISTS = 50;
export type PublicProfile = PersonSummary & { joinedAt: string; followerCount: number; followingCount: number; relationship: Relationship; playlists: ProfilePlaylist[] };
export type SocialOverview = { following: PersonSummary[]; followers: PersonSummary[]; friends: PersonSummary[]; blocked: PersonSummary[] };

// Same rule as registration: usernames are stored lower-case, 3–40 of a–z, 0–9, _.
export const isUsername = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9_]{3,40}$/.test(value);
