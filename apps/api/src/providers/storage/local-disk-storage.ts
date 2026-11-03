import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import {
  assertValidStorageKey,
  LOCAL_MEDIA_URL_PREFIX,
  type SignedDownloadOptions,
  type StorageProvider,
  type StoredObject,
  type StoredStream,
} from './storage-provider.js';

export { LOCAL_MEDIA_URL_PREFIX } from './storage-provider.js';

const CONTENT_TYPES: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.pdf': 'application/pdf',
};

const contentTypeOf = (key: string) => CONTENT_TYPES[extname(key)] ?? 'application/octet-stream';

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';

/**
 * Stores files in a folder on this machine. DEVELOPMENT AND TESTS ONLY: production refuses the
 * `local` driver (config/env.ts) because the files would not survive redeploys or scale out.
 * Every key is validated and the resolved path is asserted to stay inside the root folder.
 */
export class LocalDiskStorage implements StorageProvider {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = resolve(rootDir);
  }

  private pathFor(key: string): string {
    assertValidStorageKey(key);
    const path = resolve(this.root, key);
    const rel = relative(this.root, path);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new Error('Storage key escapes the storage root');
    }
    return path;
  }

  // The content type is derived from the key's extension on read, so it is not stored.
  async put(key: string, body: Buffer, _options?: { contentType: string }): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }

  async get(key: string): Promise<StoredObject | null> {
    const path = this.pathFor(key);
    try {
      return { body: await readFile(path), contentType: contentTypeOf(key) };
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }

  async stream(key: string): Promise<StoredStream | null> {
    const path = this.pathFor(key);
    try {
      const info = await stat(path);
      if (!info.isFile()) return null;
      return {
        body: createReadStream(path),
        contentType: contentTypeOf(key),
        sizeBytes: info.size,
      };
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  publicUrl(key: string): string {
    assertValidStorageKey(key);
    return `${LOCAL_MEDIA_URL_PREFIX}${key}`;
  }

  /** Local files cannot be signed: the download route streams them through the API. */
  signedDownloadUrl(key: string, _options?: SignedDownloadOptions): Promise<string | null> {
    assertValidStorageKey(key);
    return Promise.resolve(null);
  }
}
