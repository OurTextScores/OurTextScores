import { parseYoutubeTime, parseYoutubeUrl } from './youtube-url';

describe('parseYoutubeUrl', () => {
  const id = 'dQw4w9WgXcQ';

  it.each([
    [`https://www.youtube.com/watch?v=${id}`],
    [`https://youtube.com/watch?v=${id}&list=PL1`],
    [`https://m.youtube.com/watch?v=${id}`],
    [`https://music.youtube.com/watch?v=${id}`],
    [`https://youtu.be/${id}`],
    [`https://www.youtube.com/embed/${id}`],
    [`https://www.youtube-nocookie.com/embed/${id}`],
    [`https://www.youtube.com/shorts/${id}`],
    [`https://www.youtube.com/live/${id}`],
    [`youtube.com/watch?v=${id}`],
    [id]
  ])('reads the video id from %s', (url) => {
    expect(parseYoutubeUrl(url)?.videoId).toBe(id);
  });

  it('reads a start time', () => {
    expect(parseYoutubeUrl(`https://youtu.be/${id}?t=90`)).toEqual({ videoId: id, startSec: 90 });
    expect(parseYoutubeUrl(`https://www.youtube.com/watch?v=${id}&t=1m30s`)?.startSec).toBe(90);
    expect(parseYoutubeUrl(`https://www.youtube.com/embed/${id}?start=12`)?.startSec).toBe(12);
    expect(parseYoutubeUrl(`https://youtu.be/${id}?t=0`)).toEqual({ videoId: id });
  });

  it.each([
    ['https://vimeo.com/12345'],
    ['https://www.youtube.com/watch?v=short'],
    ['https://www.youtube.com/channel/UC123'],
    ['https://evil.example/watch?v=dQw4w9WgXcQ'],
    ['https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ'],
    ['javascript:alert(1)'],
    ['ftp://youtube.com/watch?v=dQw4w9WgXcQ'],
    ['']
  ])('rejects %s', (url) => {
    expect(parseYoutubeUrl(url)).toBeNull();
  });

  it('parses YouTube time strings', () => {
    expect(parseYoutubeTime('75')).toBe(75);
    expect(parseYoutubeTime('1h2m3s')).toBe(3723);
    expect(parseYoutubeTime('2m')).toBe(120);
    expect(parseYoutubeTime('abc')).toBeUndefined();
    expect(parseYoutubeTime('')).toBeUndefined();
    expect(parseYoutubeTime(null)).toBeUndefined();
  });
});
