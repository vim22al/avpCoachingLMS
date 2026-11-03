import { resolve } from 'node:path';
import type { Env } from '../../config/env.js';
import { LocalDiskStorage } from './local-disk-storage.js';
import { S3CompatibleStorage } from './s3-compatible-storage.js';
import type { StorageProvider } from './storage-provider.js';

export type {
  SignedDownloadOptions,
  StorageProvider,
  StoredObject,
  StoredStream,
} from './storage-provider.js';

/** A value env.ts guarantees when STORAGE_DRIVER=s3. */
function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required when STORAGE_DRIVER=s3`);
  return value;
}

const FACTORIES: Record<Env['STORAGE_DRIVER'], (env: Env) => StorageProvider> = {
  local: (env) => new LocalDiskStorage(resolve(process.cwd(), env.STORAGE_LOCAL_DIR)),
  s3: (env) =>
    new S3CompatibleStorage({
      endpoint: required(env.OBJECT_STORAGE_ENDPOINT, 'OBJECT_STORAGE_ENDPOINT'),
      bucket: required(env.OBJECT_STORAGE_BUCKET, 'OBJECT_STORAGE_BUCKET'),
      accessKeyId: required(env.OBJECT_STORAGE_ACCESS_KEY, 'OBJECT_STORAGE_ACCESS_KEY'),
      secretAccessKey: required(env.OBJECT_STORAGE_SECRET_KEY, 'OBJECT_STORAGE_SECRET_KEY'),
      region: env.OBJECT_STORAGE_REGION,
    }),
};

/** Builds the storage adapter selected by STORAGE_DRIVER. */
export function createStorageProvider(env: Env): StorageProvider {
  return FACTORIES[env.STORAGE_DRIVER](env);
}
