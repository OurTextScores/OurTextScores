import { ServiceUnavailableException } from '@nestjs/common';
import { YoutubeOembedService } from './youtube-oembed.service';

describe('YoutubeOembedService', () => {
  const original = global.fetch;
  const svc = new YoutubeOembedService();
  const respond = (status: number, body: unknown = {}) =>
    (global.fetch = jest
      .fn()
      .mockResolvedValue({ status, ok: status < 300, json: async () => body }) as any);

  afterEach(() => {
    global.fetch = original;
  });

  it('reads title, channel and an i.ytimg.com thumbnail', async () => {
    respond(200, {
      title: 'Chopin Ballade 1',
      author_name: 'Channel',
      thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
    });
    await expect(svc.lookup('dQw4w9WgXcQ')).resolves.toEqual({
      status: 'ok',
      title: 'Chopin Ballade 1',
      channelTitle: 'Channel',
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
    });
    const url = new URL((global.fetch as jest.Mock).mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://www.youtube.com/oembed');
    expect(url.searchParams.get('url')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('drops thumbnails from other hosts', async () => {
    respond(200, { title: 'x', thumbnail_url: 'https://evil.example/x.jpg' });
    await expect(svc.lookup('dQw4w9WgXcQ')).resolves.toMatchObject({ thumbnailUrl: undefined });
  });

  it('maps refusals to availability', async () => {
    respond(401);
    await expect(svc.lookup('dQw4w9WgXcQ')).resolves.toEqual({ status: 'not_embeddable' });
    respond(404);
    await expect(svc.lookup('dQw4w9WgXcQ')).resolves.toEqual({ status: 'removed' });
  });

  it('reports YouTube being unreachable', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('timeout')) as any;
    await expect(svc.lookup('dQw4w9WgXcQ')).rejects.toBeInstanceOf(ServiceUnavailableException);
    respond(500);
    await expect(svc.lookup('dQw4w9WgXcQ')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
