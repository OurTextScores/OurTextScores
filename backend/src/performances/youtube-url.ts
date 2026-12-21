/**
 * YouTube URL parsing. Only video IDs leave this module: the page embeds them
 * through youtube-nocookie.com, and the backend calls only oEmbed.
 */

export type ParsedYoutubeUrl = { videoId: string; startSec?: number };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
  'youtube-nocookie.com'
]);
const PATH_FORMS = ['embed', 'shorts', 'live', 'v'];

/** `90`, `90s`, `1m30s`, `1h2m3s` -> seconds; anything else -> undefined. */
export function parseYoutubeTime(value: string | null): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!match || !match[0]) return undefined;
  const [, h, m, s] = match;
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
}

export function parseYoutubeUrl(input: string): ParsedYoutubeUrl | null {
  const text = input.trim();
  if (VIDEO_ID.test(text)) return { videoId: text };
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (!HOSTS.has(host)) return null;

  let videoId: string | null = null;
  const segments = url.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be') videoId = segments[0] ?? null;
  else if (segments[0] === 'watch') videoId = url.searchParams.get('v');
  else if (PATH_FORMS.includes(segments[0] ?? '')) videoId = segments[1] ?? null;
  if (!videoId || !VIDEO_ID.test(videoId)) return null;

  const startSec = parseYoutubeTime(url.searchParams.get('t') ?? url.searchParams.get('start'));
  return startSec ? { videoId, startSec } : { videoId };
}
