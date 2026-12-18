import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Prisma, type PrismaClient } from '@prisma/client';
import { toCatalogTrack } from '../catalog/contract.js';
import { trackSelect } from '../catalog/service.js';
import { rightsStatement, uploadSlug, UPLOAD_LIMITS, type UploadedTrack, type UploadInput } from './contract.js';
import { AUDIO_MIME, IMAGE_MIME, inspectAudio, inspectImage, type AudioFormat, type ImageFormat } from './inspect.js';
import type { MediaStorage } from './storage.js';

export class UploadError extends Error {
  constructor(public code: 'INVALID_FILE' | 'INVALID_INPUT' | 'DUPLICATE' | 'LIMIT' | 'NOT_FOUND', message: string) { super(message); }
}
export type MediaFile = { key: string; mime: string; bytes: number; etag: string | null };
export type UploadRequest = { input: UploadInput; audioTemp: string; cover: Buffer | null };

export type UploadService = {
  /** The genres an upload may use, and your uploads newest first. */
  mine(userId: string): Promise<{ genres: string[]; uploads: UploadedTrack[] }>;
  /** Uploads by this person in the last 24 hours (the daily limit is checked before a body is read). */
  recentCount(userId: string): Promise<number>;
  create(userId: string, request: UploadRequest): Promise<UploadedTrack>;
  /** Deletes your upload, its files, and everything that refers to it (likes, playlist entries, listens, reviews). */
  remove(userId: string, trackId: string): Promise<void>;
  /** Uploaded files of REAL tracks, for streaming; null for anything else (demo tracks are static files). */
  audio(trackId: string): Promise<MediaFile | null>;
  cover(trackId: string): Promise<MediaFile | null>;
  /** Removes temporary and unreferenced files older than an hour. */
  sweep(): Promise<number>;
};

const uploadSelect = { ...trackSelect, audioFormat: true, audioBytes: true, coverFormat: true, rightsStatement: true, rightsDeclaredAt: true } as const;
type UploadRow = Prisma.TrackGetPayload<{ select: typeof uploadSelect }>;
const toUploaded = (row: UploadRow): UploadedTrack => ({
  track: toCatalogTrack(row),
  audio: { format: row.audioFormat!, bytes: row.audioBytes! },
  cover: row.coverFormat ? { format: row.coverFormat } : null,
  rightsStatement: row.rightsStatement,
  declaredAt: row.rightsDeclaredAt!.toISOString(),
});

export function uploadService(database: PrismaClient, storage: MediaStorage): UploadService {
  const DAY = 24 * 60 * 60 * 1000;
  const recentCount = (userId: string) => database.track.count({ where: { uploaderId: userId, createdAt: { gte: new Date(Date.now() - DAY) } } });
  return {
    async mine(userId) {
      const [genres, rows] = await Promise.all([
        database.genre.findMany({ select: { name: true }, orderBy: { name: 'asc' } }),
        database.track.findMany({ where: { uploaderId: userId }, select: uploadSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
      ]);
      return { genres: genres.map(genre => genre.name), uploads: rows.map(toUploaded) };
    },
    recentCount,

    async create(userId, { input, audioTemp, cover }) {
      // 1. What the files really are (bytes, not names). Nothing is stored until both pass.
      const audioBytes = await readFile(audioTemp);
      const audio = inspectAudio(audioBytes);
      if (!audio.ok) throw new UploadError('INVALID_FILE', audio.reason);
      const image = cover ? inspectImage(cover) : null;
      if (image && !image.ok) throw new UploadError('INVALID_FILE', image.reason);
      const sha256 = createHash('sha256').update(audioBytes).digest('hex');

      // 2. Checks against the database.
      const genres = await database.genre.findMany({ where: { name: { in: input.genres } }, select: { id: true } });
      if (genres.length !== input.genres.length) throw new UploadError('INVALID_INPUT', 'Choose genres from the list.');
      if (await database.track.findFirst({ where: { uploaderId: userId, audioSha256: sha256 }, select: { id: true } })) throw new UploadError('DUPLICATE', 'You have already uploaded this audio file.');
      if (await recentCount(userId) >= UPLOAD_LIMITS.perDay) throw new UploadError('LIMIT', 'You can upload up to 10 tracks a day.');

      // 3. Store the files, then the rows. If the rows fail, the files are removed again.
      const audioKey = storage.newKey('audio', audio.info.format);
      const coverKey = image?.ok ? storage.newKey('covers', image.info.format) : null;
      const declaredAt = new Date();
      try {
        await storage.moveIn(audioTemp, audioKey);
        if (coverKey && image?.ok) await storage.write(coverKey, image.info.data);
        const row = await database.$transaction(async tx => {
          // Reuse an artist only if every track under that name is yours, so nobody can add tracks to someone else's artist.
          const own = await tx.artist.findFirst({
            where: { name: { equals: input.artist, mode: 'insensitive' }, tracks: { some: { uploaderId: userId }, every: { uploaderId: userId } } },
            select: { id: true },
          });
          const artistId = own?.id ?? (await tx.artist.create({ data: { name: input.artist }, select: { id: true } })).id;
          return tx.track.create({
            data: {
              slug: uploadSlug(input.title, randomBytes(4).toString('hex')), title: input.title, artistId, uploaderId: userId,
              durationMs: audio.info.durationMs, audioKey, coverKey, rightsStatement: rightsStatement(declaredAt, input.rightsNote),
              audioFormat: audio.info.format, audioBytes: audioBytes.length, audioSha256: sha256, coverFormat: image?.ok ? image.info.format : null,
              rightsDeclaredAt: declaredAt, dataOrigin: 'REAL', genres: { create: genres.map(genre => ({ genreId: genre.id })) },
            },
            select: uploadSelect,
          });
        });
        return toUploaded(row);
      } catch (error) {
        await Promise.all([storage.remove(audioKey), coverKey ? storage.remove(coverKey) : null]).catch(() => {});
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new UploadError('DUPLICATE', 'You have already uploaded this audio file.');
        throw error;
      }
    },

    async remove(userId, trackId) {
      const track = await database.track.findFirst({ where: { id: trackId, uploaderId: userId }, select: { id: true, artistId: true, audioKey: true, coverKey: true } });
      if (!track) throw new UploadError('NOT_FOUND', 'Upload not found');
      await database.$transaction(async tx => {
        await tx.track.delete({ where: { id: track.id } });
        // An artist created for uploads goes when its last track does (unless a community is about it).
        await tx.artist.deleteMany({ where: { id: track.artistId, tracks: { none: {} }, communities: { none: {} } } });
      });
      // Files go after the rows: a failure here leaves an unreferenced file for the sweep, never a broken track.
      await Promise.all([storage.remove(track.audioKey), track.coverKey ? storage.remove(track.coverKey) : null]).catch(() => {});
    },

    async audio(trackId) {
      const row = await database.track.findFirst({ where: { id: trackId, dataOrigin: 'REAL', audioFormat: { not: null }, audioKey: { startsWith: 'uploads/' } }, select: { audioKey: true, audioFormat: true, audioBytes: true, audioSha256: true } });
      return row ? { key: row.audioKey, mime: AUDIO_MIME[row.audioFormat as AudioFormat], bytes: row.audioBytes!, etag: row.audioSha256 } : null;
    },
    async cover(trackId) {
      const row = await database.track.findFirst({ where: { id: trackId, dataOrigin: 'REAL', coverFormat: { not: null }, coverKey: { startsWith: 'uploads/' } }, select: { coverKey: true, coverFormat: true } });
      // The stored name is a fresh UUID per file, so it identifies this exact cover.
      return row?.coverKey ? { key: row.coverKey, mime: IMAGE_MIME[row.coverFormat as ImageFormat], bytes: 0, etag: row.coverKey.slice(row.coverKey.lastIndexOf('/') + 1, row.coverKey.lastIndexOf('.')) } : null;
    },

    sweep: () => storage.sweep(async keys => {
      const rows = await database.track.findMany({ where: { OR: [{ audioKey: { in: keys } }, { coverKey: { in: keys } }] }, select: { audioKey: true, coverKey: true } });
      return new Set(rows.flatMap(row => [row.audioKey, row.coverKey ?? '']));
    }),
  };
}
