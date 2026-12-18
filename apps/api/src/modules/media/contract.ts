import type { CatalogTrack } from '../catalog/contract.js';

// Step 2b.1: what an upload request carries besides its files.
// The declaration is versioned: the form sends the version it showed, so an upload is only
// accepted against the text the person actually saw.
export const RIGHTS_DECLARATION = {
  version: '1',
  text: 'I made this recording, or I hold all the rights needed to share it publicly on MusicSphere, and I have the right to use the cover image.',
} as const;
export const UPLOAD_LIMITS = { titleMax: 200, artistMax: 150, genresMax: 3, noteMax: 300, perDay: 10 } as const;

export type UploadInput = { title: string; artist: string; genres: string[]; rightsNote: string };
export type UploadedTrack = {
  track: CatalogTrack;
  audio: { format: string; bytes: number };
  cover: { format: string } | null;
  rightsStatement: string;
  declaredAt: string;
};

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const line = (value: string | undefined, max: number, optional = false): string | null => {
  if (value === undefined) return optional ? '' : null;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (CONTROL.test(value.replace(/[\t\n\r]/g, ' ')) || [...trimmed].length > max || (!optional && !trimmed)) return null;
  return trimmed;
};

/** Multipart text fields, each name sent once except `genres` (1–3). */
export function parseUploadFields(fields: Record<string, string[]>): { ok: true; value: UploadInput } | { ok: false; reason: string } {
  const allowed = ['title', 'artist', 'genres', 'rights', 'rightsNote'];
  if (Object.keys(fields).some(key => !allowed.includes(key))) return { ok: false, reason: 'Unknown form field.' };
  if (['title', 'artist', 'rights', 'rightsNote'].some(key => (fields[key]?.length ?? 0) > 1)) return { ok: false, reason: 'Each field may be sent once.' };
  if (fields.rights?.[0] !== RIGHTS_DECLARATION.version) return { ok: false, reason: 'Confirm the rights declaration to upload.' };
  const title = line(fields.title?.[0], UPLOAD_LIMITS.titleMax);
  if (title === null) return { ok: false, reason: 'Add a title of up to 200 characters.' };
  const artist = line(fields.artist?.[0], UPLOAD_LIMITS.artistMax);
  if (artist === null) return { ok: false, reason: 'Add an artist name of up to 150 characters.' };
  if (/musicsphere/i.test(artist.replace(/[\s._-]/g, ''))) return { ok: false, reason: 'That artist name is reserved for the platform.' };
  const genres = [...new Set((fields.genres ?? []).map(value => value.trim()))];
  if (!genres.length || genres.length > UPLOAD_LIMITS.genresMax || genres.length !== (fields.genres ?? []).length || genres.some(value => !value || value.length > 80)) return { ok: false, reason: 'Choose one to three different genres.' };
  const rightsNote = line(fields.rightsNote?.[0], UPLOAD_LIMITS.noteMax, true);
  if (rightsNote === null) return { ok: false, reason: 'The source or licence note can be up to 300 characters.' };
  return { ok: true, value: { title, artist, genres, rightsNote } };
}

/** The stored rights statement: the declaration as accepted, when, and the uploader's note. */
export function rightsStatement(declaredAt: Date, note: string): string {
  return `Uploader declaration v${RIGHTS_DECLARATION.version}, accepted ${declaredAt.toISOString()}: ${RIGHTS_DECLARATION.text}${note ? ` Source or licence: ${note}` : ''}`;
}

/** A URL-safe slug from a title (letters folded to ASCII), with a random suffix so uploads never collide. */
export function uploadSlug(title: string, suffix: string): string {
  const base = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return `${base || 'track'}-${suffix}`;
}

/**
 * One byte range from a Range header (RFC 9110). Returns null to send the whole file (no header,
 * a header we do not support such as several ranges, or bad syntax), or 'unsatisfiable' for 416.
 */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]), end = match[2] ? Number(match[2]) : Number.MAX_SAFE_INTEGER;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null;
  if (start >= size) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}
