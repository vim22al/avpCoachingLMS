import { Readable } from 'node:stream';
import type { GetObjectCommand } from '@aws-sdk/client-s3';
import { DeleteObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import {
  createS3Client,
  S3CompatibleStorage,
  type S3StorageConfig,
} from './s3-compatible-storage.js';

// The S3 adapter against a mocked client: no network. Presigning is computed locally by the
// real presigner, so its URL is checked as produced.

const CONFIG: S3StorageConfig = {
  endpoint: 'https://0123456789abcdef.r2.cloudflarestorage.com',
  bucket: 'lms-files',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  region: 'auto',
};

const KEY =
  'resources/0190a0b0-0000-7000-8000-000000000000/0190a0b0-0000-7000-8000-00000000000a.pdf';

function setup() {
  const client = createS3Client(CONFIG);
  const send = vi.fn();
  (client as unknown as { send: typeof send }).send = send;
  return { client, send, storage: new S3CompatibleStorage(CONFIG, client) };
}

/** What the SDK returns as `Body` in Node: a Readable with `transformToByteArray`. */
function body(text: string) {
  return Object.assign(Readable.from([Buffer.from(text)]), {
    transformToByteArray: () => Promise.resolve(new Uint8Array(Buffer.from(text))),
  });
}

function notFoundError() {
  return Object.assign(new Error('The specified key does not exist.'), {
    name: 'NoSuchKey',
    $metadata: { httpStatusCode: 404 },
  });
}

describe('S3CompatibleStorage', () => {
  it('uploads with the bucket, key, type and length', async () => {
    const { send, storage } = setup();
    send.mockResolvedValue({});
    await storage.put(KEY, Buffer.from('%PDF-1.7'), { contentType: 'application/pdf' });
    const command = send.mock.calls[0]?.[0] as PutObjectCommand;
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: 'lms-files',
      Key: KEY,
      ContentType: 'application/pdf',
      ContentLength: 8,
    });
  });

  it('reads objects and maps a missing key to null', async () => {
    const { send, storage } = setup();
    send.mockResolvedValueOnce({ Body: body('hello'), ContentType: 'image/webp' });
    expect(await storage.get('thumbnails/a/b-640.webp')).toEqual({
      body: Buffer.from('hello'),
      contentType: 'image/webp',
    });
    expect((send.mock.calls[0]?.[0] as GetObjectCommand).input).toEqual({
      Bucket: 'lms-files',
      Key: 'thumbnails/a/b-640.webp',
    });
    send.mockRejectedValueOnce(notFoundError());
    expect(await storage.get(KEY)).toBeNull();
    send.mockRejectedValueOnce(notFoundError());
    expect(await storage.stream(KEY)).toBeNull();
  });

  it('streams objects with their length', async () => {
    const { send, storage } = setup();
    send.mockResolvedValueOnce({
      Body: body('abc'),
      ContentType: 'application/pdf',
      ContentLength: 3,
    });
    const stored = await storage.stream(KEY);
    expect(stored?.sizeBytes).toBe(3);
    const chunks: Buffer[] = [];
    for await (const chunk of stored?.body ?? []) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('abc');
  });

  it('passes other errors through', async () => {
    const { send, storage } = setup();
    send.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'AccessDenied' }));
    await expect(storage.get(KEY)).rejects.toThrow('denied');
  });

  it('deletes by key', async () => {
    const { send, storage } = setup();
    send.mockResolvedValue({});
    await storage.delete(KEY);
    const command = send.mock.calls[0]?.[0] as DeleteObjectCommand;
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect(command.input).toEqual({ Bucket: 'lms-files', Key: KEY });
  });

  it('rejects unsafe keys before calling the store', async () => {
    const { send, storage } = setup();
    for (const key of ['../secret', '/abs/path', 'Resources/A.pdf', 'a//b']) {
      await expect(storage.put(key, Buffer.alloc(1), { contentType: 'x/y' })).rejects.toThrow(
        'Invalid storage key',
      );
      await expect(storage.get(key)).rejects.toThrow('Invalid storage key');
      expect(() => storage.publicUrl(key)).toThrow('Invalid storage key');
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('serves public images through the API, never from the bucket', () => {
    const { storage } = setup();
    expect(storage.publicUrl('thumbnails/a/b-640.webp')).toBe(
      '/api/v1/media/thumbnails/a/b-640.webp',
    );
  });

  it('presigns a 5-minute download carrying the safe headers, without any network call', async () => {
    const { send, storage } = setup();
    const disposition = `attachment; filename="notes.pdf"; filename*=UTF-8''notes.pdf`;
    const url = new URL(
      (await storage.signedDownloadUrl(KEY, {
        contentDisposition: disposition,
        contentType: 'application/pdf',
        expiresInSeconds: 300,
      })) ?? '',
    );
    expect(send).not.toHaveBeenCalled();
    expect(url.origin).toBe(CONFIG.endpoint);
    expect(url.pathname).toBe(`/lms-files/${KEY}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get('response-content-disposition')).toBe(disposition);
    expect(url.searchParams.get('response-content-type')).toBe('application/pdf');
    expect(url.searchParams.get('X-Amz-Credential')).toMatch(/^AKIDEXAMPLE\//);
    expect(url.toString()).not.toContain(CONFIG.secretAccessKey);
  });

  it('uses an injected presigner when given', async () => {
    const presign = vi.fn().mockResolvedValue('https://signed.example/x');
    const client = createS3Client(CONFIG);
    const storage = new S3CompatibleStorage(CONFIG, client, presign);
    expect(
      await storage.signedDownloadUrl(KEY, {
        contentDisposition: 'attachment',
        contentType: 'image/png',
        expiresInSeconds: 60,
      }),
    ).toBe('https://signed.example/x');
    const [usedClient, command, options] = presign.mock.calls[0] as [
      S3Client,
      GetObjectCommand,
      { expiresIn: number },
    ];
    expect(usedClient).toBe(client);
    expect(command.input).toMatchObject({ Bucket: 'lms-files', Key: KEY });
    expect(options).toEqual({ expiresIn: 60 });
  });
});
