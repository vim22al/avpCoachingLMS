import { describe, expect, it } from 'vitest';
import { sanitizeRichText } from './sanitize-html.js';

describe('sanitizeRichText', () => {
  it('keeps allowed formatting', () => {
    const html =
      '<h2>Title</h2><p><strong>Bold</strong> <em>it</em> <u>u</u> <code>x</code></p>' +
      '<ul><li>a</li></ul><ol><li>b</li></ol><blockquote>q</blockquote><pre>p</pre><hr><br>';
    expect(sanitizeRichText(html)).toBe(
      '<h2>Title</h2><p><strong>Bold</strong> <em>it</em> <u>u</u> <code>x</code></p>' +
        '<ul><li>a</li></ul><ol><li>b</li></ol><blockquote>q</blockquote><pre>p</pre><hr /><br />',
    );
  });

  it('removes scripts, event handlers and styles', () => {
    const out = sanitizeRichText(
      '<p onclick="x()" style="color:red">Hi<script>alert(1)</script></p>' +
        '<img src="/api/v1/media/thumbnails/a.webp" onerror="alert(1)">' +
        '<style>p{}</style><iframe src="https://evil.example"></iframe>',
    );
    expect(out).not.toMatch(/script|onerror|onclick|style|iframe|alert/i);
    expect(out).toContain('<p>Hi</p>');
    expect(out).toContain('<img src="/api/v1/media/thumbnails/a.webp" />');
  });

  it('forces safe link attributes and schemes', () => {
    expect(sanitizeRichText('<a href="https://ok.example" target="_top" rel="opener">x</a>')).toBe(
      '<a href="https://ok.example" rel="noopener noreferrer nofollow">x</a>',
    );
    expect(sanitizeRichText('<a href="https://ok.example" target="_blank">x</a>')).toBe(
      '<a href="https://ok.example" target="_blank" rel="noopener noreferrer nofollow">x</a>',
    );
    for (const href of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,x',
      'http://plain.example',
      '//evil.example',
    ]) {
      expect(sanitizeRichText(`<a href="${href}">x</a>`)).toBe(
        '<a rel="noopener noreferrer nofollow">x</a>',
      );
    }
    expect(sanitizeRichText('<a href="mailto:a@b.example">m</a>')).toContain(
      'href="mailto:a@b.example"',
    );
  });

  it('only allows images from the own media route', () => {
    expect(sanitizeRichText('<img src="https://evil.example/x.png">')).toBe('');
    expect(sanitizeRichText('<img src="data:image/png;base64,AAAA">')).toBe('');
    expect(sanitizeRichText('<img src="/api/v1/media/../../etc/passwd">')).toBe('');
    expect(sanitizeRichText('<img src="/api/v1/media/thumbnails/x.webp" alt="A">')).toBe(
      '<img src="/api/v1/media/thumbnails/x.webp" alt="A" />',
    );
  });

  it('drops disallowed tags but keeps their text', () => {
    expect(sanitizeRichText('<h1>Big</h1><div><span>t</span></div>')).toBe('Bigt');
  });
});
