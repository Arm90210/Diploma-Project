import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DEFAULT_CONFIG, GENRES, generateSynthetic } from '../src/modules/analytics/synthetic.js';
import { generateSocial, SOCIAL_PARAMETERS } from '../src/modules/analytics/social.js';

const DAY = 86_400_000;
const small = { ...DEFAULT_CONFIG, users: 150, days: 28 };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('the social layer leaves the listening data exactly as in synthetic-v2', () => {
  // Pinned on the synthetic-v2 code before the social layer existed. Pulse and recommendation
  // evaluations were measured on this data; a change here must be a deliberate new version.
  const data = generateSynthetic(DEFAULT_CONFIG);
  assert.equal(digest({ users: data.users, tracks: data.tracks, events: data.events, likes: data.likes }), '7f4b5d4eb90a7c389986e02650b53aa5a20130fc83f249a807fedf0f2e760d14');
});

test('social data is deterministic and changes with the seed', () => {
  const a = generateSynthetic(small).social, b = generateSynthetic(small).social, c = generateSynthetic({ ...small, seed: small.seed + 1 }).social;
  assert.equal(digest(a), digest(b));
  assert.notEqual(digest(a), digest(c));
});

test('membership histories are consistent: periods, one owner, members equal open periods', () => {
  const data = generateSynthetic(small), { communities, periods, members } = data.social;
  const start = small.referenceDate - small.days * DAY;
  const users = new Set(data.users.map(user => user.id));
  assert.equal(new Set(communities.map(community => community.slug)).size, communities.length);
  assert.ok(communities.every(community => /^syn-[a-z0-9]+(-[a-z0-9]+)*$/.test(community.slug) && (community.type === 'GENRE') === (community.genre !== null)));
  for (const community of communities) {
    const own = periods.filter(period => period.communityId === community.id);
    assert.ok(own.every(period => users.has(period.userId) && period.joinedAt >= start && period.joinedAt >= community.createdAt && period.joinedAt < small.referenceDate));
    assert.ok(own.every(period => period.leftAt === null || (period.leftAt >= period.joinedAt && period.leftAt < small.referenceDate)));
    assert.equal(Math.min(...own.map(period => period.joinedAt)), community.createdAt, 'created when the first member joined');
    // Per user: sorted, non-overlapping, at most one open period, and only the last one open.
    const byUser = Map.groupBy(own, period => period.userId);
    for (const list of byUser.values()) {
      list.sort((a, b) => a.joinedAt - b.joinedAt);
      list.forEach((period, i) => { if (i < list.length - 1) assert.ok(period.leftAt !== null && period.leftAt <= list[i + 1]!.joinedAt); });
    }
    const open = own.filter(period => period.leftAt === null);
    const rows = members.filter(member => member.communityId === community.id);
    assert.deepEqual(rows.map(member => member.userId).sort(), open.map(period => period.userId).sort(), 'current members = open periods');
    const owners = rows.filter(member => member.role === 'OWNER');
    assert.equal(owners.length, 1);
    assert.equal(owners[0]!.userId, community.ownerId);
    assert.equal(byUser.get(community.ownerId)!.length, 1, 'the founder never left');
    assert.ok(rows.every(member => member.joinedAt === open.find(period => period.userId === member.userId)!.joinedAt));
  }
});

test('planted social patterns: taste-driven joins, churn, newcomer wave, tiny and late communities', () => {
  const data = generateSynthetic(DEFAULT_CONFIG), { communities, periods } = data.social, truth = data.truth.social;
  const current = DEFAULT_CONFIG.referenceDate - 7 * DAY, previous = current - 7 * DAY;
  const bySlug = new Map(communities.map(community => [community.slug, community]));
  const joins = (slug: string, from: number, to: number) => periods.filter(period => period.communityId === bySlug.get(slug)!.id && period.joinedAt >= from && period.joinedAt < to).length;
  // Newcomer wave: at least the planted 60 joins this week, several times last week's.
  assert.equal(truth.newcomerWave.joins, SOCIAL_PARAMETERS.newcomerWave);
  assert.ok(joins(truth.newcomerWave.communitySlug, current, Infinity) >= 60);
  assert.ok(joins(truth.newcomerWave.communitySlug, current, Infinity) > 5 * joins(truth.newcomerWave.communitySlug, previous, current));
  // Tiny: never 10 distinct members. Late: nobody before the current week.
  const tiny = bySlug.get(truth.tinyCommunitySlug)!;
  assert.ok(new Set(periods.filter(period => period.communityId === tiny.id).map(period => period.userId)).size < 10);
  assert.ok(bySlug.get(truth.lateCommunitySlug)!.createdAt >= current);
  // Churn and rejoining exist.
  assert.ok(periods.some(period => period.leftAt !== null));
  assert.ok(periods.length > new Set(periods.map(period => `${period.communityId}|${period.userId}`)).size, 'someone rejoined');
  // Genre communities reflect taste: members listen to the community's genre clearly more than the average listener.
  const result = listeningShares();
  for (const [slug, genre] of Object.entries(truth.genreOfCommunity)) {
    if (slug === truth.newcomerWave.communitySlug) continue; // the wave adds ordinary listeners on purpose
    const ids = new Set(periods.filter(period => period.communityId === bySlug.get(slug)!.id && result.taste.has(period.userId)).map(period => period.userId));
    const mean = (list: string[]) => list.reduce((sum, id) => sum + result.taste.get(id)![genre]!, 0) / list.length;
    assert.ok(mean([...ids]) > 1.3 * mean([...result.taste.keys()]), `${slug} members prefer ${genre}`);
  }
});

test('follow graph: valid, homophilous, some mutual, blocks never alongside follows', () => {
  const data = generateSynthetic(DEFAULT_CONFIG), { follows, blocks, shareLikes } = data.social;
  const region = new Map(data.users.map(user => [user.id, user.regionCode]));
  const keys = new Set(follows.map(follow => `${follow.followerId}|${follow.followedId}`));
  assert.equal(keys.size, follows.length, 'no duplicate follows');
  assert.ok(follows.every(follow => follow.followerId !== follow.followedId && follow.at < DEFAULT_CONFIG.referenceDate));
  const mutual = follows.filter(follow => keys.has(`${follow.followedId}|${follow.followerId}`)).length;
  assert.ok(mutual > 0.2 * follows.length && mutual < 0.6 * follows.length);
  // Same-country share far above what random targets would give (sum of squared country shares).
  const counts = [...Map.groupBy(data.users, user => user.regionCode).values()].map(list => list.length / data.users.length);
  const random = counts.reduce((sum, share) => sum + share * share, 0);
  const same = follows.filter(follow => region.get(follow.followerId) === region.get(follow.followedId)).length / follows.length;
  assert.ok(same > 2.5 * random, `same-country ${same.toFixed(3)} vs random ${random.toFixed(3)}`);
  assert.equal(blocks.length, SOCIAL_PARAMETERS.blocks);
  assert.ok(blocks.every(block => block.blockerId !== block.blockedId && !keys.has(`${block.blockerId}|${block.blockedId}`) && !keys.has(`${block.blockedId}|${block.blockerId}`)));
  assert.ok(shareLikes.length > 0.2 * data.users.length && shareLikes.length < 0.4 * data.users.length);
});

test('edge cases: no users, and no Icelandic listeners for the tiny community', () => {
  const base = { seed: 1, referenceDate: DEFAULT_CONFIG.referenceDate, days: 28, genres: GENRES };
  const empty = generateSocial({ ...base, users: [], taste: new Map(), favourite: new Map() });
  assert.deepEqual([empty.social.communities.length, empty.social.follows.length, empty.social.blocks.length], [0, 0, 0]);
  const taste = Object.fromEntries(GENRES.map(genre => [genre, 1 / GENRES.length])) as Record<string, number>;
  const users = Array.from({ length: 30 }, (_, i) => ({ id: `u${i}`, regionCode: 'AM' }));
  const result = generateSocial({ ...base, users, taste: new Map(users.map(user => [user.id, taste])), favourite: new Map(users.map(user => [user.id, 'Jazz'])) });
  assert.ok(!result.social.communities.some(community => community.slug === 'syn-small-hours'), 'an empty community is not created');
});

// Each listener's observed genre shares of their listens (the planted tastes are not exported).
function listeningShares() {
  const data = generateSynthetic(DEFAULT_CONFIG);
  const genreOf = new Map(data.tracks.map(track => [track.id, track.genre]));
  const taste = new Map<string, Record<string, number>>();
  for (const event of data.events) {
    const row = taste.get(event.userId) ?? Object.fromEntries(GENRES.map(genre => [genre, 0]));
    row[genreOf.get(event.trackId)!]! += 1;
    taste.set(event.userId, row);
  }
  for (const row of taste.values()) { const total = Object.values(row).reduce((sum, value) => sum + value, 0); for (const genre of GENRES) row[genre]! /= total; }
  return { taste };
}
