import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  assertValidStorageKey,
  LOCAL_MEDIA_URL_PREFIX,
  type SignedDownloadOptions,
  type StorageProvider,
  type StoredObject,
  type StoredStream,
} from './storage-provider.js';

export interface S3StorageConfig {
  /** e.g. https://<account-id>.r2.cloudflarestorage.com */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `auto` for Cloudflare R2. */
  region: string;
}

/** The part of the S3 client this adapter uses (tests pass a fake). */
export type S3Sender = Pick<S3Client, 'send'>;

/** Signs a GetObject request locally (no network). Replaceable in tests. */
export type Presigner = (
  client: S3Client,
  command: GetObjectCommand,
  options: { expiresIn: number },
) => Promise<string>;

export function createS3Client(config: S3StorageConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // R2 (and most S3-compatible stores) address buckets by path, not by sub-domain.
    forcePathStyle: true,
    // Only send/require checksums where the S3 API demands them: newer SDK defaults add CRC
    // headers that some S3-compatible stores reject.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

function isNotFound(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const named = err as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  return (
    named.name === 'NoSuchKey' ||
    named.name === 'NotFound' ||
    named.$metadata?.httpStatusCode === 404
  );
}

/**
 * Private object storage on any S3-compatible service (Cloudflare R2 recommended, owner
 * decision D5). Objects are never public by bucket policy: private files (lesson resources) are
 * handed out only as short-lived presigned GET URLs, which also carry the download name and
 * type so the store answers with the same safe headers the API would send.
 */
export class S3CompatibleStorage implements StorageProvider {
  private readonly bucket: string;

  constructor(
    config: S3StorageConfig,
    private readonly client: S3Client = createS3Client(config),
    private readonly presign: Presigner = getSignedUrl,
  ) {
    this.bucket = config.bucket;
  }

  async put(key: string, body: Buffer, options: { contentType: string }): Promise<void> {
    assertValidStorageKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: options.contentType,
        ContentLength: body.length,
      }),
    );
  }

  async get(key: string): Promise<StoredObject | null> {
    assertValidStorageKey(key);
    try {
      const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!out.Body) return null;
      const bytes = await out.Body.transformToByteArray();
      return {
        body: Buffer.from(bytes),
        contentType: out.ContentType ?? 'application/octet-stream',
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async stream(key: string): Promise<StoredStream | null> {
    assertValidStorageKey(key);
    try {
      const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!(out.Body instanceof Readable)) return null;
      return {
        body: out.Body,
        contentType: out.ContentType ?? 'application/octet-stream',
        sizeBytes: out.ContentLength ?? null,
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    assertValidStorageKey(key);
    // S3 answers 204 for missing keys too, so deleting twice is not an error.
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /**
   * The bucket is never public (a public bucket domain would expose lesson resources too), so
   * public images are served through the API's media route, which reads them with `get`.
   */
  publicUrl(key: string): string {
    assertValidStorageKey(key);
    return `${LOCAL_MEDIA_URL_PREFIX}${key}`;
  }

  async signedDownloadUrl(key: string, options: SignedDownloadOptions): Promise<string | null> {
    assertValidStorageKey(key);
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: options.contentDisposition,
      ResponseContentType: options.contentType,
      ResponseCacheControl: 'private, no-store',
    });
    return this.presign(this.client, command, { expiresIn: options.expiresInSeconds });
  }
}
