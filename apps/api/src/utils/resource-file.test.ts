import { describe, expect, it } from 'vitest';
import { AppError } from './app-error.js';
import { assertAcceptedResource, sniffResourceType } from './resource-file.js';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<< >>\nendobj\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
const HTML = Buffer.from('<html><script>alert(1)</script></html>');
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]);

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    return err instanceof AppError ? `${err.status} ${err.code}` : 'other';
  }
}

describe('sniffResourceType', () => {
  it('recognises the accepted types by their bytes only', () => {
    expect(sniffResourceType(PDF)).toBe('application/pdf');
    expect(sniffResourceType(PNG)).toBe('image/png');
    expect(sniffResourceType(JPEG)).toBe('image/jpeg');
    expect(sniffResourceType(WEBP)).toBe('image/webp');
    expect(sniffResourceType(HTML)).toBeNull();
    expect(sniffResourceType(ZIP)).toBeNull();
    expect(sniffResourceType(Buffer.from(' %PDF-1.7'))).toBeNull();
    expect(sniffResourceType(Buffer.alloc(0))).toBeNull();
  });
});

describe('assertAcceptedResource', () => {
  it('accepts files whose bytes, extension and declared type agree', () => {
    expect(
      assertAcceptedResource({ buffer: PDF, originalname: 'a.PDF', mimetype: 'application/pdf' }),
    ).toEqual({ mimeType: 'application/pdf', extension: 'pdf', kind: 'PDF' });
    expect(
      assertAcceptedResource({ buffer: JPEG, originalname: 'a.jpeg', mimetype: 'image/jpg' }),
    ).toEqual({ mimeType: 'image/jpeg', extension: 'jpg', kind: 'IMAGE' });
    expect(
      assertAcceptedResource({ buffer: PDF, originalname: 'a.pdf', mimetype: 'application/x-pdf' })
        .mimeType,
    ).toBe('application/pdf');
  });

  it.each([
    ['PNG bytes named .pdf', PNG, 'notes.pdf', 'application/pdf'],
    ['PDF bytes named .png', PDF, 'notes.png', 'image/png'],
    ['HTML named .pdf', HTML, 'notes.pdf', 'application/pdf'],
    ['ZIP named .pdf', ZIP, 'notes.pdf', 'application/pdf'],
    ['no extension', PDF, 'notes', 'application/pdf'],
    ['double extension ending wrong', PDF, 'notes.pdf.html', 'application/pdf'],
    ['declared type differs', PDF, 'notes.pdf', 'image/png'],
    ['declared octet-stream', PDF, 'notes.pdf', 'application/octet-stream'],
    ['declared html', PDF, 'notes.pdf', 'text/html'],
  ])('rejects %s with 415', (_label, buffer, originalname, mimetype) => {
    expect(code(() => assertAcceptedResource({ buffer, originalname, mimetype }))).toBe(
      '415 UNSUPPORTED_MEDIA_TYPE',
    );
  });
});
