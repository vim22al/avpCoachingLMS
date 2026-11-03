import { describe, expect, it } from 'vitest';
import { parseYoutubeVideoId } from './youtube.js';

const ID = 'dQw4w9WgXcQ';

describe('parseYoutubeVideoId', () => {
  it.each([
    [ID],
    [`  ${ID}  `],
    [`https://www.youtube.com/watch?v=${ID}`],
    [`https://youtube.com/watch?v=${ID}&t=42s&list=PL123`],
    [`https://m.youtube.com/watch?feature=share&v=${ID}`],
    [`http://www.youtube.com/watch?v=${ID}`],
    [`www.youtube.com/watch?v=${ID}`],
    [`https://youtu.be/${ID}`],
    [`https://youtu.be/${ID}?si=abc&t=10`],
    [`youtu.be/${ID}`],
    [`https://www.youtube.com/embed/${ID}`],
    [`https://www.youtube.com/shorts/${ID}`],
    [`https://www.youtube.com/live/${ID}`],
    [`https://www.youtube-nocookie.com/embed/${ID}?rel=0`],
    [`HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`],
  ])('accepts %s', (input) => {
    expect(parseYoutubeVideoId(input)).toBe(ID);
  });

  it.each([
    [''],
    ['dQw4w9WgXc'], // 10 characters
    ['dQw4w9WgXcQQ'], // 12 characters
    ['dQw4w9WgXc!'],
    [`javascript:alert(1)//${ID}`],
    [`javascript://www.youtube.com/watch?v=${ID}`],
    [`data:text/html,${ID}`],
    [`ftp://www.youtube.com/watch?v=${ID}`],
    [`https://evil.example/watch?v=${ID}`],
    [`https://youtube.com.evil.example/watch?v=${ID}`],
    [`https://evilyoutube.com/watch?v=${ID}`],
    [`https://www.youtube.com@evil.example/watch?v=${ID}`],
    [`https://user:pass@www.youtube.com/watch?v=${ID}`],
    [`https://www.youtube.com:8443/watch?v=${ID}`],
    ['https://www.youtube.com/watch?v=short'],
    ['https://www.youtube.com/playlist?list=PL123'],
    [`https://www.youtube.com/watch/${ID}`],
    [`https://www.youtube.com/embed/${ID}/extra`],
    [`https://youtu.be/${ID}/extra`],
    [`https://youtu.be/watch?v=${ID}`],
    [`https://www.youtube-nocookie.com/watch?v=${ID}`],
    [`https://www.youtube.com/watch?v=${ID}x`],
    ['https://'],
    ['not a url at all'],
    [`https://www.youtube.com/watch?v=${'a'.repeat(600)}`],
  ])('rejects %s', (input) => {
    expect(parseYoutubeVideoId(input)).toBeNull();
  });
});
