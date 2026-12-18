// Deterministic synthetic social layer (step 4.4): communities, membership histories, follows,
// blocks and the share-likes setting for the synthetic listeners. It draws from its own random
// stream, so adding or changing it never alters the listening data (events, likes, roles) that the
// Pulse and recommendation evaluations were measured on. Planted patterns, returned as `truth`:
//   - genre communities joined according to each listener's planted taste (favourite genre first)
//   - a founding wave, ongoing joins, people leaving and some rejoining (several periods)
//   - a newcomer wave: a burst of ordinary listeners joining one community in the current week,
//     so membership growth can be told apart from a change in what members listen to
//   - a community that never reaches 10 members (privacy suppression) and one created in the
//     current week (cold start)
//   - follows that prefer the same country and similar taste, some returned (friends), a few blocks

export type SocialGenre = string;
export type SocialInput = {
  seed: number; referenceDate: number; days: number;
  genres: readonly SocialGenre[];
  users: { id: string; regionCode: string }[];
  taste: Map<string, Record<SocialGenre, number>>;
  favourite: Map<string, SocialGenre>;
};
export type SyntheticCommunity = {
  id: string; slug: string; name: string; description: string; type: 'GENRE' | 'USER';
  genre: SocialGenre | null; ownerId: string; createdAt: number; role: 'genre' | 'newcomer-wave' | 'tiny' | 'late';
};
export type SyntheticPeriod = { id: string; communityId: string; userId: string; joinedAt: number; leftAt: number | null };
export type SyntheticMember = { communityId: string; userId: string; role: 'OWNER' | 'MODERATOR' | 'MEMBER'; joinedAt: number };
export type SyntheticSocial = {
  communities: SyntheticCommunity[]; periods: SyntheticPeriod[]; members: SyntheticMember[];
  follows: { followerId: string; followedId: string; at: number }[];
  blocks: { blockerId: string; blockedId: string; at: number }[];
  shareLikes: string[];
};
export type SocialTruth = {
  newcomerWave: { communitySlug: string; joins: number; from: string; to: string };
  tinyCommunitySlug: string; lateCommunitySlug: string;
  genreOfCommunity: Record<string, SocialGenre>;
  parameters: typeof SOCIAL_PARAMETERS;
};

export const SOCIAL_PARAMETERS = {
  joinFavourite: 0.4,        // chance of joining the favourite genre's community
  joinOther: 0.3,            // times the genre's taste weight, for each other genre
  foundingShare: 0.6,        // joins in the first 14 days; the rest spread over the whole period
  leaveProbability: 0.15,    // a period ends before the reference date
  rejoinProbability: 0.3,    // someone who left joins again later
  newcomerWave: 60,          // extra joins of the wave community in the current week
  followsPerUser: 4,         // Poisson mean of follows started by each listener
  sameCountryWeight: 4,      // relative weight of a same-country target
  tasteWeight: 3,            // extra weight per unit of taste cosine similarity
  followBack: 0.35,          // chance a follow is returned
  blocks: 6,
  shareLikes: 0.3,
} as const;
const DAY = 86_400_000;
const WAVE_GENRE_INDEX = 2; // Jazz in GENRES order: the newcomer wave joins this genre's community

export function socialPrng(seed: number) {
  // mulberry32 on a separate stream: XOR with a fixed constant keeps it independent of the listening stream.
  let state = (seed ^ 0x5eed50c1) >>> 0;
  return () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const cosine = (a: Record<string, number>, b: Record<string, number>, keys: readonly string[]) => {
  let dot = 0, na = 0, nb = 0;
  for (const key of keys) { dot += a[key]! * b[key]!; na += a[key]! ** 2; nb += b[key]! ** 2; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

export function generateSocial(input: SocialInput): { social: SyntheticSocial; truth: SocialTruth } {
  const random = socialPrng(input.seed);
  const P = SOCIAL_PARAMETERS;
  const uuid = () => {
    const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16));
    hex[12] = '4'; hex[16] = '89ab'[Math.floor(random() * 4)]!;
    const h = hex.join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
  const poisson = (lambda: number) => { const limit = Math.exp(-lambda); let k = 0, p = 1; do { k++; p *= random(); } while (p > limit); return k - 1; };
  const day0 = input.referenceDate - input.days * DAY;
  const end = input.referenceDate - 1;
  const at = (fromDay: number, toDay: number) => day0 + Math.floor((fromDay + random() * (toDay - fromDay)) * DAY);
  const currentStart = input.days - 7;
  const waveGenre = input.genres[WAVE_GENRE_INDEX]!;
  const slugOf = (genre: string) => `syn-${genre.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-circle`;

  // Membership histories: for each user and community, a sorted list of non-overlapping periods.
  type Draft = { slug: string; name: string; description: string; type: 'GENRE' | 'USER'; genre: string | null; role: SyntheticCommunity['role']; periods: { userId: string; joinedAt: number; leftAt: number | null }[] };
  const drafts: Draft[] = input.genres.map(genre => ({ slug: slugOf(genre), name: `${genre} Circle`, description: `Synthetic demonstration community for ${genre} listeners.`, type: 'GENRE', genre, role: genre === waveGenre ? 'newcomer-wave' : 'genre', periods: [] }));
  const history = (userId: string, firstJoin: number) => {
    const periods: Draft['periods'] = [];
    let joinedAt = firstJoin;
    for (;;) {
      if (random() >= P.leaveProbability || joinedAt >= end - 2 * DAY) { periods.push({ userId, joinedAt, leftAt: null }); return periods; }
      const leftAt = Math.min(end, joinedAt + Math.floor((2 + random() * 20) * DAY));
      periods.push({ userId, joinedAt, leftAt });
      if (leftAt >= end - 2 * DAY || random() >= P.rejoinProbability) return periods;
      joinedAt = Math.min(end, leftAt + Math.floor((1 + random() * 10) * DAY));
    }
  };
  for (const user of input.users) {
    const taste = input.taste.get(user.id)!;
    input.genres.forEach((genre, index) => {
      const p = genre === input.favourite.get(user.id) ? P.joinFavourite : P.joinOther * taste[genre]!;
      if (random() >= p) return;
      const first = random() < P.foundingShare ? at(0, 14) : at(0, input.days);
      drafts[index]!.periods.push(...history(user.id, first));
    });
  }
  // Newcomer wave: ordinary listeners (any taste) not already in the wave community join it this week.
  const wave = drafts[WAVE_GENRE_INDEX]!;
  const inWave = new Set(wave.periods.map(period => period.userId));
  const candidates = input.users.filter(user => !inWave.has(user.id));
  let waveJoins = 0;
  for (let i = 0; i < P.newcomerWave && candidates.length; i++) {
    const [user] = candidates.splice(Math.floor(random() * candidates.length), 1);
    wave.periods.push({ userId: user!.id, joinedAt: at(currentStart, input.days), leftAt: null });
    waveJoins++;
  }
  // Tiny community: 8 Icelandic listeners, always below the 10-member threshold.
  const iceland = input.users.filter(user => user.regionCode === 'IS');
  drafts.push({ slug: 'syn-small-hours', name: 'Small Hours', description: 'Synthetic demonstration community that stays below the privacy threshold.', type: 'USER', genre: null, role: 'tiny',
    periods: iceland.slice(0, 8).map(user => ({ userId: user.id, joinedAt: at(0, input.days - 1), leftAt: null })) });
  // Late community: created in the current week, so it has no history before it (cold start).
  const lateStart = at(currentStart, currentStart + 1);
  const late: Draft = { slug: 'syn-new-releases', name: 'New Releases', description: 'Synthetic demonstration community created in the current week.', type: 'USER', genre: null, role: 'late', periods: [] };
  for (const user of input.users) if (random() < 0.03) late.periods.push({ userId: user.id, joinedAt: Math.min(end, lateStart + Math.floor(random() * 6 * DAY)), leftAt: null });
  drafts.push(late);

  const communities: SyntheticCommunity[] = [];
  const periods: SyntheticPeriod[] = [];
  const members: SyntheticMember[] = [];
  for (const draft of drafts) {
    draft.periods.sort((a, b) => a.joinedAt - b.joinedAt || (a.userId < b.userId ? -1 : 1));
    // The owner is the earliest joiner with an open period; they found the community and never leave.
    const owner = draft.periods.find(period => period.leftAt === null && !draft.periods.some(other => other.userId === period.userId && other.leftAt !== null));
    if (!owner) continue;
    const ownerFirst = owner;
    const createdAt = Math.min(...draft.periods.map(period => period.joinedAt));
    ownerFirst.joinedAt = createdAt; // the founder's period starts when the community does
    const id = uuid();
    communities.push({ id, slug: draft.slug, name: draft.name, description: draft.description, type: draft.type, genre: draft.genre, ownerId: owner.userId, createdAt, role: draft.role });
    for (const period of draft.periods) periods.push({ id: uuid(), communityId: id, ...period });
    const open = draft.periods.filter(period => period.leftAt === null && period.userId !== owner.userId);
    members.push({ communityId: id, userId: owner.userId, role: 'OWNER', joinedAt: createdAt });
    open.forEach((period, index) => members.push({ communityId: id, userId: period.userId, role: index < 2 ? 'MODERATOR' : 'MEMBER', joinedAt: period.joinedAt }));
  }

  // Follow graph with homophily: same country and similar taste are more likely targets.
  const follows: SyntheticSocial['follows'] = [];
  const followed = new Set<string>();
  const add = (followerId: string, followedId: string, when: number) => {
    const key = `${followerId}|${followedId}`;
    if (followerId === followedId || followed.has(key)) return false;
    followed.add(key); follows.push({ followerId, followedId, at: when }); return true;
  };
  for (const user of input.users) {
    const count = poisson(P.followsPerUser);
    if (!count) continue;
    const taste = input.taste.get(user.id)!;
    const others = input.users.filter(other => other.id !== user.id);
    const weights = others.map(other => (other.regionCode === user.regionCode ? P.sameCountryWeight : 1) * (1 + P.tasteWeight * cosine(taste, input.taste.get(other.id)!, input.genres)));
    for (let k = 0; k < count; k++) {
      let target = random() * weights.reduce((sum, value) => sum + value, 0), index = 0;
      while (index < others.length - 1 && (target -= weights[index]!) >= 0) index++;
      const when = at(0, input.days - 1);
      if (add(user.id, others[index]!.id, when) && random() < P.followBack) add(others[index]!.id, user.id, Math.min(end, when + Math.floor(random() * 3 * DAY)));
      weights[index] = 0; // no repeat target for this user
    }
  }
  // A few blocks between people with no follow either way (blocking removes follows in the app).
  const blocks: SyntheticSocial['blocks'] = [];
  const blocked = new Set<string>();
  for (let tries = 0; input.users.length > 1 && blocks.length < P.blocks && tries < 1000; tries++) {
    const a = input.users[Math.floor(random() * input.users.length)]!, b = input.users[Math.floor(random() * input.users.length)]!;
    if (a.id === b.id || followed.has(`${a.id}|${b.id}`) || followed.has(`${b.id}|${a.id}`) || blocked.has(`${a.id}|${b.id}`) || blocked.has(`${b.id}|${a.id}`)) continue;
    blocked.add(`${a.id}|${b.id}`); blocks.push({ blockerId: a.id, blockedId: b.id, at: at(0, input.days - 1) });
  }
  const shareLikes = input.users.filter(() => random() < P.shareLikes).map(user => user.id);

  const iso = (value: number) => new Date(value).toISOString().slice(0, 10);
  return {
    social: { communities, periods, members, follows: follows.sort((a, b) => a.at - b.at), blocks, shareLikes },
    truth: {
      newcomerWave: { communitySlug: wave.slug, joins: waveJoins, from: iso(day0 + currentStart * DAY), to: iso(input.referenceDate - DAY) },
      tinyCommunitySlug: 'syn-small-hours', lateCommunitySlug: late.slug,
      genreOfCommunity: Object.fromEntries(communities.filter(community => community.genre).map(community => [community.slug, community.genre!])),
      parameters: P,
    },
  };
}
