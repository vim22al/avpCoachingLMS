import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { csvCell, csvRow, paiseToRupees, writeChunk } from './csv.js';

/** A stream whose buffer is always full until it drains or closes, like a slow client. */
function fullStream() {
  return new Writable({ highWaterMark: 1, write: (_chunk, _enc, done) => setTimeout(done, 5) });
}

describe('writeChunk', () => {
  it('waits for the client to drain', async () => {
    const out = fullStream();
    expect(await writeChunk(out, 'a long enough chunk')).toBe(true);
  });

  it('stops waiting, and says so, when the client goes away', async () => {
    const out = new Writable({ highWaterMark: 1, write: () => undefined }); // never drains
    const result = writeChunk(out, 'a long enough chunk');
    out.destroy();
    expect(await result).toBe(false);
    expect(await writeChunk(out, 'more')).toBe(false);
  });
});

describe('csvCell', () => {
  it.each([
    ['=HYPERLINK("http://evil","x")', `"'=HYPERLINK(""http://evil"",""x"")"`],
    ['+1+1', `"'+1+1"`],
    ['-2+3', `"'-2+3"`],
    ['@SUM(A1)', `"'@SUM(A1)"`],
    ['\tcmd', `"'\tcmd"`],
    ['\rcmd', `"'\rcmd"`],
  ])('neutralises formula %j', (input, expected) => {
    expect(csvCell(input)).toBe(expected);
  });

  it('quotes text and escapes quotes, commas and newlines', () => {
    expect(csvCell('a "b", c\nd')).toBe('"a ""b"", c\nd"');
    expect(csvCell('plain')).toBe('"plain"');
  });

  it('leaves numbers and empty values bare', () => {
    expect(csvCell(42)).toBe('42');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('builds CRLF rows', () => {
    expect(csvRow(['a', 1, null])).toBe('"a",1,\r\n');
  });

  it('formats rupees', () => {
    expect(paiseToRupees(499_900)).toBe('4999.00');
    expect(paiseToRupees(5)).toBe('0.05');
  });
});
