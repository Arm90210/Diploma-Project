import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXTENSION, type AudioFormat, type ImageFormat } from './inspect.js';

// Step 2b.1: uploaded files live outside the web root under generated names. A storage key is
// "uploads/audio/<uuid>.<ext>" or "uploads/covers/<uuid>.<ext>"; the original file name is never
// used, and keys are checked against this pattern before any path is built from them.
const KEY = /^uploads\/(audio|covers)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(wav|mp3|flac|png|jpg|webp)$/;
export const isStorageKey = (key: string) => KEY.test(key);

export type MediaStorage = ReturnType<typeof mediaStorage>;
export function mediaStorage(root: string) {
  const tmp = join(root, 'tmp');
  const path = (key: string) => { if (!isStorageKey(key)) throw new Error('Invalid storage key'); return join(root, key); };
  const ignoreMissing = (error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; };
  const remove = async (key: string) => { await unlink(path(key)).catch(ignoreMissing); };
  return {
    root,
    path,
    async ready() { await Promise.all(['tmp', 'uploads/audio', 'uploads/covers'].map(dir => mkdir(join(root, dir), { recursive: true }))); },
    /** A new file name in the temporary folder, for a request body being received. */
    tempPath: () => join(tmp, `${randomUUID()}.part`),
    newKey: (kind: 'audio' | 'covers', format: AudioFormat | ImageFormat) => `uploads/${kind}/${randomUUID()}.${EXTENSION[format]}`,
    /** Moves a received temporary file into place (same file system, so this is atomic). */
    async moveIn(temp: string, key: string) { await rename(temp, path(key)); },
    async write(key: string, data: Buffer) { await writeFile(path(key), data, { flag: 'wx' }); },
    remove,
    async removeTemp(temp: string) { if (temp.startsWith(tmp)) await unlink(temp).catch(ignoreMissing); },
    /**
     * Removes what failed uploads left behind: temporary files, and stored files that no track
     * refers to. Only files older than `minAgeMs` are touched, so uploads in progress are safe.
     */
    async sweep(isReferenced: (keys: string[]) => Promise<Set<string>>, minAgeMs = 60 * 60 * 1000, now = Date.now()) {
      let removed = 0;
      const old = async (file: string) => { try { return now - (await stat(file)).mtimeMs >= minAgeMs; } catch { return false; } };
      for (const name of await readdir(tmp).catch(() => [] as string[])) {
        if (await old(join(tmp, name))) { await unlink(join(tmp, name)).catch(ignoreMissing); removed++; }
      }
      for (const kind of ['audio', 'covers']) {
        const keys = (await readdir(join(root, 'uploads', kind)).catch(() => [] as string[])).map(name => `uploads/${kind}/${name}`).filter(isStorageKey);
        const used = keys.length ? await isReferenced(keys) : new Set<string>();
        for (const key of keys) if (!used.has(key) && await old(path(key))) { await remove(key); removed++; }
      }
      return removed;
    },
  };
}
