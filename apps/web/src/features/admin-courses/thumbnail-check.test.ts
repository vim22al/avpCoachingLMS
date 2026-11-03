import { THUMBNAIL_MAX_BYTES } from '@avp/shared';
import { describe, expect, it } from 'vitest';
import { checkThumbnailFile } from './thumbnail-check';

const file = (name: string, type: string, size = 1024) => ({ name, type, size });

describe('checkThumbnailFile', () => {
  it.each([
    file('cover.png', 'image/png'),
    file('cover.JPG', 'image/jpeg'),
    file('cover.jpeg', 'image/jpeg'),
    file('cover.webp', 'image/webp'),
    file('exactly-5mb.png', 'image/png', THUMBNAIL_MAX_BYTES),
  ])('accepts $name ($type, $size bytes)', (candidate) => {
    expect(checkThumbnailFile(candidate)).toBeNull();
  });

  it('rejects images over 5 MB', () => {
    expect(checkThumbnailFile(file('big.png', 'image/png', THUMBNAIL_MAX_BYTES + 1))).toBe(
      'The image must be 5 MB or smaller.',
    );
  });

  it.each([
    file('notes.pdf', 'application/pdf'),
    file('cover.gif', 'image/gif'),
    file('cover.svg', 'image/svg+xml'),
    file('cover.png', 'application/pdf'),
    file('cover.pdf', 'image/png'),
    file('cover', ''),
  ])('rejects $name ($type)', (candidate) => {
    expect(checkThumbnailFile(candidate)).toBe('Choose a PNG, JPEG or WebP image.');
  });

  it('rejects empty files', () => {
    expect(checkThumbnailFile(file('cover.png', 'image/png', 0))).toBe('This file is empty.');
  });
});
