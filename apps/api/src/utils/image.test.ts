import { describe, expect, it } from 'vitest';
import { assertAcceptedImage, sniffImageType } from './image.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');
const PDF = Buffer.from('%PDF-1.7\n');

describe('sniffImageType', () => {
  it('detects formats from magic bytes only', () => {
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(JPEG)).toBe('image/jpeg');
    expect(sniffImageType(WEBP)).toBe('image/webp');
    expect(sniffImageType(PDF)).toBeNull();
    expect(sniffImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('assertAcceptedImage', () => {
  it('requires the extension and declared type to agree with the bytes', () => {
    expect(assertAcceptedImage({ buffer: PNG, originalname: 'a.PNG', mimetype: 'image/png' })).toBe(
      'image/png',
    );
    expect(
      assertAcceptedImage({ buffer: JPEG, originalname: 'a.jpeg', mimetype: 'image/jpg' }),
    ).toBe('image/jpeg');
    expect(
      assertAcceptedImage({
        buffer: WEBP,
        originalname: 'noext',
        mimetype: 'application/octet-stream',
      }),
    ).toBe('image/webp');
    for (const file of [
      { buffer: PDF, originalname: 'a.png', mimetype: 'image/png' },
      { buffer: PNG, originalname: 'a.jpg', mimetype: 'image/png' },
      { buffer: PNG, originalname: 'a.png', mimetype: 'image/webp' },
    ]) {
      expect(() => assertAcceptedImage(file)).toThrow(/image|match/i);
    }
  });
});
