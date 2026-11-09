import { RESOURCE_DEFAULT_MAX_BYTES, RESOURCE_IMAGE_MAX_BYTES } from '@avp/shared';
import { describe, expect, it } from 'vitest';
import { checkResourceFile } from './resource-check';

const file = (name: string, type: string, size = 1024) => ({ name, type, size });

describe('checkResourceFile', () => {
  it.each([
    file('notes.pdf', 'application/pdf'),
    file('diagram.PNG', 'image/png'),
    file('photo.jpeg', 'image/jpeg'),
    file('exactly-5mb.webp', 'image/webp', RESOURCE_IMAGE_MAX_BYTES),
    file('big-but-allowed.pdf', 'application/pdf', RESOURCE_DEFAULT_MAX_BYTES),
  ])('accepts $name ($type, $size bytes)', (candidate) => {
    expect(checkResourceFile(candidate)).toBeNull();
  });

  it('rejects images over 5 MB, but not PDFs of that size', () => {
    const size = RESOURCE_IMAGE_MAX_BYTES + 1;
    expect(checkResourceFile(file('big.png', 'image/png', size))).toBe(
      'Images must be 5 MB or smaller.',
    );
    expect(checkResourceFile(file('big.pdf', 'application/pdf', size))).toBeNull();
  });

  it('rejects files over the default limit, wrong types and empty files', () => {
    expect(
      checkResourceFile(file('huge.pdf', 'application/pdf', RESOURCE_DEFAULT_MAX_BYTES + 1)),
    ).toBe('The file must be 50 MB or smaller.');
    expect(checkResourceFile(file('page.html', 'text/html'))).toBe(
      'Choose a PDF, PNG, JPEG or WebP file.',
    );
    expect(checkResourceFile(file('notes.pdf', 'application/pdf', 0))).toBe('This file is empty.');
  });
});
