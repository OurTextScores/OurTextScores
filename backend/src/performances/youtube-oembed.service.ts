import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

export type OembedResult =
  | { status: 'ok'; title: string; channelTitle?: string; thumbnailUrl?: string }
  | { status: 'not_embeddable' | 'removed' };

const OEMBED_TIMEOUT_MS = 8000;

/** YouTube's public oEmbed endpoint: title, channel and thumbnail, and whether the video may be embedded. */
@Injectable()
export class YoutubeOembedService {
  private readonly logger = new Logger(YoutubeOembedService.name);

  async lookup(videoId: string): Promise<OembedResult> {
    const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const endpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`;
    let response: Response;
    try {
      response = await fetch(endpoint, { signal: AbortSignal.timeout(OEMBED_TIMEOUT_MS) });
    } catch (error) {
      this.logger.warn(`oEmbed lookup failed for ${videoId}: ${(error as Error).message}`);
      throw new ServiceUnavailableException('YouTube could not be reached. Try again shortly.');
    }
    // 401/403: the owner disabled embedding. 400/404: private, removed or never existed.
    if (response.status === 401 || response.status === 403) return { status: 'not_embeddable' };
    if (response.status === 400 || response.status === 404) return { status: 'removed' };
    if (!response.ok) throw new ServiceUnavailableException(`YouTube answered ${response.status}.`);
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const text = (v: unknown, max: number) =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
    const thumbnail = text(body.thumbnail_url, 500);
    return {
      status: 'ok',
      title: text(body.title, 300) ?? `YouTube video ${videoId}`,
      channelTitle: text(body.author_name, 200),
      thumbnailUrl:
        thumbnail && /^https:\/\/i\d?\.ytimg\.com\//.test(thumbnail) ? thumbnail : undefined
    };
  }
}
