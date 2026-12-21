import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const here = new URL('.', import.meta.url).pathname;
const fakeYoutube = readFileSync(here + 'fake-youtube.js', 'utf8');
await fetch('http://127.0.0.1:4555/__seed', { method: 'POST', body: JSON.stringify({
  performances: [{ performanceId: 'p1', workId: 'w1', provider: 'youtube', videoId: 'aaaaaaaaaaa', title: 'Video A', performer: 'Pianist A', availability: 'ok', canEdit: false }],
  syncs: {}, saves: [],
}) });
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${here}perf.wav`],
});
const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
await context.grantPermissions(['microphone'], { origin: 'http://127.0.0.1:3000' });
const page = await context.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: fakeYoutube }));
await page.goto('http://127.0.0.1:3000/works/w1/sources/s1/performances');
const score = page.frameLocator('[data-testid=performance-score-frame]');
await score.locator('[data-testid=player-overlay] rect.cursor-pointer').first().waitFor({ timeout: 90_000 });
await page.getByTestId('sync-status').filter({ hasText: 'Not synced' }).waitFor();

await page.getByRole('button', { name: 'Listen with the microphone' }).click();
await page.getByText(/Listening: \d+ s heard/).waitFor({ timeout: 30_000 });
const clickedAt = Date.now();
await page.getByRole('button', { name: 'Play from the start' }).click();
await page.waitForTimeout(29_000);
await page.getByRole('button', { name: 'Finish and sync' }).click();
await page.getByText(/^Synced: \d+% of the score/).waitFor({ timeout: 60_000 }).catch(async (e) => {
  console.log('PANEL:', await page.getByTestId('sync-panel').innerText());
  throw e;
});
console.log('panel:', await page.getByTestId('sync-panel').innerText());
const state = await (await fetch('http://127.0.0.1:4555/__state')).json();
const save = state.saves.at(-1);
assert.equal(save.method, 'auto-mic');
assert.equal(save.occurrenceCount, 6);
assert.equal(save.revisionId, 'r1');
assert.equal(save.alignerVersion, 'chroma-dlnco-msdtw-1');
console.log('anchors', JSON.stringify(save.anchors));
// Performed at 1.5x the written length after a 1 s lead-in; video t=0 is the audio file's position at the click.
const starts = [0, 1000, 5000, 9000, 13000, 15000];
const byM = new Map(save.anchors.filter((a) => a.f === 0).map((a) => [a.m, a.t]));
assert.ok(byM.size >= 5, 'most bars anchored');
const offsets = [...byM].map(([m, t]) => [m, t - 1.5 * starts[m] / 1000]);
console.log('offsets (anchor t minus 1.5 x score time):', offsets.map(([m, o]) => `m${m} ${o.toFixed(3)}`).join(', '));
// Bars after the first: one constant offset (the lead-in, less where the click fell in the audio file).
const inner = offsets.filter(([m]) => m > 0).map(([, o]) => o);
const spread = Math.max(...inner) - Math.min(...inner);
assert.ok(spread < 0.1, `bars 1-5 within 100 ms of each other, spread ${spread.toFixed(3)}`);
// The first anchor is the weak one (subsequence DTW's free start): report, and only bound it loosely.
const first = offsets.find(([m]) => m === 0);
if (first) assert.ok(Math.abs(first[1] - inner[0]) < 0.5, 'first anchor within 500 ms');
// The sync is in use straight away: the status now says synced.
await page.getByTestId('sync-status').filter({ hasText: 'Synced' }).waitFor();
await browser.close();
console.log('ALL CAPTURE CHECKS PASSED');
