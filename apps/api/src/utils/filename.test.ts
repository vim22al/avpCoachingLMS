import { describe, expect, it } from 'vitest';
import {
  attachmentDisposition,
  MAX_FILENAME_STEM_LENGTH,
  sanitizeDisplayFilename,
  titleFromFilename,
} from './filename.js';

describe('sanitizeDisplayFilename', () => {
  it.each([
    ['Week 1 notes.pdf', 'pdf', 'Week 1 notes.pdf'],
    // The extension always comes from the detected type.
    ['scan.PDF', 'pdf', 'scan.pdf'],
    ['photo.jpeg', 'jpg', 'photo.jpg'],
    ['invoice.pdf.exe', 'pdf', 'invoice.pdf.pdf'],
    // Path parts never survive.
    ['../../etc/passwd.pdf', 'pdf', 'passwd.pdf'],
    ['C:\\Users\\me\\Desktop\\report.pdf', 'pdf', 'report.pdf'],
    // Quotes, reserved and control characters become spaces (collapsed).
    ['a"b<c>d|e?f*g:h.pdf', 'pdf', 'a b c d e f g h.pdf'],
    ['line\r\nbreak\t.pdf', 'pdf', 'line break.pdf'],
    // Bidi override that would display "evil‮fdp.exe" as "evilexe.pdf".
    ['evil\u202efdp.pdf', 'pdf', 'evil fdp.pdf'],
    // Hidden-file dots and trailing dots/spaces are dropped; empty names get a default.
    ['.htaccess', 'pdf', 'htaccess.pdf'],
    ['...pdf', 'pdf', 'file.pdf'],
    ['   .pdf', 'pdf', 'file.pdf'],
    ['', 'png', 'file.png'],
    // Unicode is kept (NFC).
    ['Résumé — नोट्स.pdf', 'pdf', 'Résumé — नोट्स.pdf'],
  ])('%j → %j', (input, ext, expected) => {
    expect(sanitizeDisplayFilename(input, ext)).toBe(expected);
  });

  it('limits the length without splitting characters', () => {
    const name = sanitizeDisplayFilename(`${'😀'.repeat(300)}.pdf`, 'pdf');
    expect(Array.from(name.replace(/\.pdf$/, ''))).toHaveLength(MAX_FILENAME_STEM_LENGTH);
    expect(name.endsWith('😀.pdf')).toBe(true);
  });

  it('derives a title', () => {
    expect(titleFromFilename('Week 1 notes.pdf')).toBe('Week 1 notes');
  });
});

describe('attachmentDisposition', () => {
  it('sends an ASCII fallback and the exact UTF-8 name', () => {
    expect(attachmentDisposition('Week 1 notes.pdf')).toBe(
      `attachment; filename="Week 1 notes.pdf"; filename*=UTF-8''Week%201%20notes.pdf`,
    );
    expect(attachmentDisposition('Résumé नोट्स.pdf')).toBe(
      `attachment; filename="Resume ___.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%E0%A4%A8%E0%A5%8B%E0%A4%9F%E0%A5%8D%E0%A4%B8.pdf`,
    );
  });

  it('cannot be broken out of, whatever the name', () => {
    for (const name of [
      'a";b=c.pdf',
      "it's (1) *final*.pdf",
      'x%22y.pdf',
      'semi;colon.pdf',
      'back\\slash.pdf',
      'new\r\nSet-Cookie: x=1.pdf',
    ]) {
      const header = attachmentDisposition(name);
      // A valid header value: printable ASCII only, no CR/LF.
      expect(header).toMatch(/^[\x20-\x7e]+$/);
      const [, fallback] = /filename="([^"]*)"/.exec(header) ?? [];
      expect(fallback).toBeDefined();
      expect(fallback).not.toMatch(/[";\\%]/);
      const [, encoded] = /filename\*=UTF-8''(.*)$/.exec(header) ?? [];
      expect(encoded).toMatch(/^[A-Za-z0-9%!#$&+.^_`|~-]+$/);
      expect(decodeURIComponent(encoded ?? '')).toBe(name);
    }
  });
});
