import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const BASE = 'http://127.0.0.1:3000';
const fakeYoutube = readFileSync(new URL('./fake-youtube.js', import.meta.url), 'utf8');
// Timeline of playback_timeline.musicxml: measures 0,1,2,1,3,4 in playback order.
const starts = [0, 1000, 5000, 9000, 13000, 15000], ends = [1000, 5000, 9000, 13000, 15000, 17000];
const videoT = (ms) => 20 + 1.5 * ms / 1000;
const anchors = [...starts.map((ms, m) => ({ m, f: 0, t: videoT(ms) })), { m: 5, f: 0.99, t: videoT(15000 + 0.99 * 2000) }];
await fetch('http://127.0.0.1:4555/__seed', { method: 'POST', body: JSON.stringify({
  performances: [
    { performanceId: 'p1', workId: 'w1', provider: 'youtube', videoId: 'aaaaaaaaaaa', title: 'Video A', performer: 'Pianist A', availability: 'ok', canEdit: false },
    { performanceId: 'p2', workId: 'w1', provider: 'youtube', videoId: 'bbbbbbbbbbb', title: 'Video B', performer: 'Pianist B', availability: 'ok', canEdit: false },
  ],
  syncs: { p1: { performanceId: 'p1', sourceId: 's1', revisionId: 'r1', version: 1, anchors, skips: [], occurrenceCount: 6, method: 'auto-tab', status: 'published', coverage: 1, stale: false, contributors: 1 } },
  saves: [],
}) });

const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: fakeYoutube }));
await page.goto(`${BASE}/works/w1/sources/s1/performances`);
const score = page.frameLocator('[data-testid=performance-score-frame]');
await score.locator('[data-testid=player-overlay] rect.cursor-pointer').first().waitFor({ timeout: 90_000 });
await page.getByTestId('sync-status').filter({ hasText: 'Synced' }).waitFor();
assert.match(page.url(), /p=p1/);
const boxes = score.locator('[data-testid=player-overlay] rect.cursor-pointer');
assert.equal(await boxes.count(), 5, 'five measure boxes');
const lastSeek = () => page.evaluate(() => window.fakeYoutubeCalls.filter((c) => c[0] === 'seekTo').at(-1)?.[1]);

// 1. A click on measure 3 (occurrence 4) takes the video to its start.
await boxes.nth(3).click();
await page.waitForFunction(() => window.fakeYoutubeCalls.some((c) => c[0] === 'seekTo'));
assert.ok(Math.abs((await lastSeek()) - videoT(13000)) < 0.01, `measure 3 -> ${await lastSeek()}`);
console.log('ok click -> seek', await lastSeek());

// 2. Measure 1 is played twice; from t=39.5 the nearer pass is the second (occurrence 3).
await boxes.nth(1).click();
await page.waitForFunction((t) => window.fakeYoutubeCalls.filter((c) => c[0] === 'seekTo').at(-1)[1] !== t, videoT(13000));
assert.ok(Math.abs((await lastSeek()) - videoT(9000)) < 0.01, `repeat -> ${await lastSeek()}`);
// From early in the video the first pass is nearer.
await page.evaluate(() => window.fakeYT.seekTo(20.5));
await boxes.nth(1).click();
await page.waitForFunction((t) => Math.abs(window.fakeYoutubeCalls.filter((c) => c[0] === 'seekTo').at(-1)[1] - t) < 0.01, videoT(1000));
console.log('ok repeat passes');

// 3. The video moves the score cursor: t in occurrence 2 (measure 2) highlights measure box 2.
const highlightX = () => score.locator('[data-testid=active-measure-highlight]').getAttribute('x');
const boxX = (i) => boxes.nth(i).getAttribute('x');
await page.evaluate((t) => window.fakeYT.seekTo(t), videoT(6000));
await page.waitForTimeout(400);
assert.equal(await highlightX(), await boxX(2), 'follow to measure 2');
await page.evaluate((t) => window.fakeYT.seekTo(t), videoT(14000));
await page.waitForTimeout(400);
assert.equal(await highlightX(), await boxX(3), 'follow to measure 3');
// Playing: after ~1.5 s of video from occurrence 4's end the cursor is in measure 4.
await page.evaluate((t) => { window.fakeYT.seekTo(t); window.fakeYT.playVideo(); }, videoT(14600));
await page.waitForTimeout(1500);
assert.equal(await highlightX(), await boxX(4), 'follow while playing');
await page.evaluate(() => window.fakeYT.pauseVideo());
// Following the video must not echo back as a seek.
const seeksBefore = await page.evaluate(() => window.fakeYoutubeCalls.length);
await page.waitForTimeout(500);
assert.equal(await page.evaluate(() => window.fakeYoutubeCalls.length), seeksBefore, 'no echo');
console.log('ok follow');

// 4. Switching to an unsynced performance.
await page.selectOption('#performance-select', 'p2');
await page.getByTestId('sync-status').filter({ hasText: 'Not synced' }).waitFor();
await page.waitForFunction(() => window.fakeYoutubeCalls.some((c) => c[0] === 'cue' && c[1] === 'bbbbbbbbbbb'));
await boxes.nth(2).click();
await page.getByText('not synced to this score yet').first().waitFor();
assert.match(page.url(), /p=p2/);
console.log('ok unsynced performance');

// 5. Adding a performance selects it.
await page.getByRole('button', { name: 'Add a performance' }).click();
await page.getByLabel('YouTube link').fill('https://youtu.be/abcdefghijk');
await page.getByLabel('Performer').fill('Pianist C');
await page.getByRole('button', { name: 'Add', exact: true }).click();
await page.waitForFunction(() => document.querySelector('#performance-select')?.value === 'p3');
assert.match(await page.locator('#performance-select option:checked').textContent(), /Pianist C — not synced/);
console.log('ok add performance');

await page.screenshot({ path: new URL('./page.png', import.meta.url).pathname });
await browser.close();
console.log('ALL PAGE CHECKS PASSED');
