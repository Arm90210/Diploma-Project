import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { WINDOW } from './modules/lastfm/evaluate.js';
import { artistFamily, type Tag } from './modules/lastfm/genres.js';
import { DATA_DIR, datasetPresent, readPlays, readProfiles } from './modules/lastfm/load.js';

// Usage: npm run lastfm:genres (needs data/lastfm-1k, see docs/EVALUATION-LASTFM.md).
// Looks up the community tags (CC BY-NC-SA) of the evaluation window's most-played artists in
// MusicBrainz: first by search, 100 artist IDs per request; then one by one for IDs the search
// does not return (e.g. artists merged since 2009, which the lookup endpoint redirects). At most
// one request per 1.5 s, with a generic User-Agent. Every answer is cached in
// data/lastfm-1k/musicbrainz-tags.jsonl, so an interrupted run resumes where it stopped.
// Writes src/modules/lastfm/artist-families.json (artist MBID → broad family), which is
// committed so that the evaluation can be reproduced without repeating the lookups.
const TOP_ARTISTS = Number(process.env.TOP_ARTISTS ?? 6000);
const BATCH = 100;
const USER_AGENT = 'thesis-evaluation-script/1.0 ( offline research use )';
const CACHE = new URL('../musicbrainz-tags.jsonl', DATA_DIR);
const TARGET = new URL('./modules/lastfm/artist-families.json', import.meta.url);

type Cached = { mbid: string; found: boolean; name: string | null; tags: Tag[] };
type Artist = { id: string; name?: string; tags?: Tag[] };
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const keep = (list?: Tag[]) => (list ?? []).map(({ name, count }) => ({ name, count }));
let last = 0;

/** GET with the rate limit, retrying on 503/429 and network errors; null on 404. */
async function get(url: string): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    await sleep(Math.max(0, last + 1500 - Date.now()));
    last = Date.now();
    try {
      const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
      if (response.status === 404) return null;
      if (response.ok) return await response.json();
      if (response.status !== 503 && response.status !== 429) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (attempt % 5 === 0) console.warn(`${(error as Error).message}, attempt ${attempt}`);
    }
    await sleep(Math.min(20_000, 1000 * attempt));
  }
}

if (!datasetPresent()) { console.error('Last.fm 1K not found in data/lastfm-1k/ — see docs/EVALUATION-LASTFM.md.'); process.exit(1); }
const data = await readPlays(WINDOW, await readProfiles());
const plays = new Map<string, number>();
for (const event of data.events) {
  const artist = data.trackArtist.get(event.trackId)!;
  if (!artist.startsWith('name:')) plays.set(artist, (plays.get(artist) ?? 0) + 1);
}
const ranked = [...plays].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP_ARTISTS);
const cache = new Map<string, Cached>();
const save = (row: Cached) => { cache.set(row.mbid, row); appendFileSync(CACHE, JSON.stringify(row) + '\n'); };
if (existsSync(CACHE)) for (const line of readFileSync(CACHE, 'utf8').split('\n')) if (line.trim()) { const row = JSON.parse(line) as Cached; cache.set(row.mbid, row); }

// 1. Search, 100 IDs at a time. IDs not returned are retried one by one below.
const todo = ranked.map(([mbid]) => mbid).filter(mbid => !cache.has(mbid));
console.log(`${ranked.length} artists (${(ranked.reduce((s, [, n]) => s + n, 0) / data.events.length * 100).toFixed(1)}% of plays); ${todo.length} to look up.`);
const single: string[] = [];
for (let i = 0; i < todo.length; i += BATCH) {
  const ids = todo.slice(i, i + BATCH);
  const query = ids.map(id => `arid:${id}`).join(' OR ');
  const body = await get(`https://musicbrainz.org/ws/2/artist?${new URLSearchParams({ query, limit: String(BATCH), fmt: 'json' })}`) as { artists?: Artist[] } | null;
  const found = new Map((body?.artists ?? []).map(artist => [artist.id, artist]));
  for (const id of ids) {
    const artist = found.get(id);
    if (artist) save({ mbid: id, found: true, name: artist.name ?? null, tags: keep(artist.tags) });
    else single.push(id);
  }
  console.log(`search ${Math.min(i + BATCH, todo.length)}/${todo.length}`);
}
// 2. One by one: the lookup endpoint follows merges to the current artist.
console.log(`${single.length} IDs not found by search; looking them up one by one.`);
for (const id of single) {
  const body = await get(`https://musicbrainz.org/ws/2/artist/${id}?inc=tags&fmt=json`) as Artist | null;
  save({ mbid: id, found: !!body, name: body?.name ?? null, tags: keep(body?.tags) });
}

const families: Record<string, string | null> = {};
let mapped = 0, mappedPlays = 0;
for (const [mbid, count] of ranked) {
  const row = cache.get(mbid)!;
  const family = row.found ? artistFamily(row.tags) : null;
  families[mbid] = family;
  if (family) { mapped++; mappedPlays += count; }
}
writeFileSync(TARGET, JSON.stringify({
  source: 'MusicBrainz artist tags (CC BY-NC-SA 3.0), mapped to broad families by src/modules/lastfm/genres.ts',
  fetched: new Date().toISOString().slice(0, 10), window: { start: new Date(WINDOW.start).toISOString(), end: new Date(WINDOW.end).toISOString() },
  artists: families,
}) + '\n');
console.log(`Mapped ${mapped}/${ranked.length} artists, covering ${(mappedPlays / data.events.length * 100).toFixed(1)}% of plays. Wrote ${TARGET.pathname}`);
