// Reads the Last.fm 1K dataset (Celma, 2010; zenodo.org/records/6090214, non-commercial use)
// from data/lastfm-1k/ into the same EventRow shape the app's models use. Not committed:
// the data folder is git-ignored and fetched as described in docs/EVALUATION-LASTFM.md.
import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import type { EventRow } from '../analytics/math.js';

export const DATA_DIR = new URL('../../../../../data/lastfm-1k/lastfm-dataset-1K/', import.meta.url);
const PLAYS = new URL('userid-timestamp-artid-artname-traid-traname.tsv', DATA_DIR);
const PROFILES = new URL('userid-profile.tsv', DATA_DIR);

export type Profile = { userId: string; gender: string | null; age: number | null; country: string | null };
export type LastfmData = {
  events: EventRow[];                       // regionId = the user's profile country (or null)
  trackArtist: Map<string, string>;         // track id → artist key (MBID when present, else "name:<lower-case name>")
  artistName: Map<string, string>;
  profiles: Map<string, Profile>;
  window: { start: number; end: number };
  read: { lines: number; inWindow: number; malformed: number; withArtistMbid: number };
};

export function datasetPresent() { return existsSync(PLAYS) && existsSync(PROFILES); }

export async function readProfiles(): Promise<Map<string, Profile>> {
  const text = await readFile(PROFILES, 'utf8');
  const profiles = new Map<string, Profile>();
  for (const line of text.split('\n').slice(1)) {
    if (!line.trim()) continue;
    const [userId, gender, age, country] = line.split('\t');
    profiles.set(userId!, { userId: userId!, gender: gender || null, age: age ? Number(age) : null, country: country?.trim() || null });
  }
  return profiles;
}

/** Streams the plays file and keeps the plays with start ≤ time < end. Strings are interned. */
export async function readPlays(window: { start: number; end: number }, profiles: Map<string, Profile>): Promise<LastfmData> {
  const events: EventRow[] = [];
  const trackIds = new Map<string, string>(), trackArtist = new Map<string, string>(), artistName = new Map<string, string>();
  const users = new Map<string, string>(), regions = new Map<string, string | null>();
  const read = { lines: 0, inWindow: 0, malformed: 0, withArtistMbid: 0 };
  const lines = createInterface({ input: createReadStream(PLAYS, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    read.lines++;
    const fields = line.split('\t');
    if (fields.length < 6) { read.malformed++; continue; }
    const [rawUser, stamp, artistMbid, artist, trackMbid, track] = fields as [string, string, string, string, string, string];
    const at = Date.parse(stamp);
    if (!Number.isFinite(at)) { read.malformed++; continue; }
    if (at < window.start || at >= window.end) continue;
    read.inWindow++;
    if (artistMbid) read.withArtistMbid++;
    let userId = users.get(rawUser);
    if (!userId) { userId = rawUser; users.set(rawUser, userId); regions.set(userId, profiles.get(rawUser)?.country ?? null); }
    const artistKey = artistMbid || `name:${artist.toLowerCase()}`;
    const trackKey = trackMbid || `${artistKey}|${track.toLowerCase()}`;
    let trackId = trackIds.get(trackKey);
    if (!trackId) {
      trackId = `t${trackIds.size + 1}`;
      trackIds.set(trackKey, trackId);
      trackArtist.set(trackId, artistKey);
      if (!artistName.has(artistKey)) artistName.set(artistKey, artist);
    }
    events.push({ userId, trackId, at, regionId: regions.get(userId)! });
  }
  events.sort((a, b) => a.at - b.at || a.userId.localeCompare(b.userId) || a.trackId.localeCompare(b.trackId));
  return { events, trackArtist, artistName, profiles, window, read };
}
