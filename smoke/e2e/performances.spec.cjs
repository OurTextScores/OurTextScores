// @ts-check
const { test, expect } = require('@playwright/test');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const PUBLIC_API = process.env.PUBLIC_API || 'http://localhost:4000/api';

// Adding a performance calls YouTube's oEmbed from the backend, so it is not exercised here; the page, the
// API's read side and its auth are. The score/video interplay is covered with a fake YouTube player outside
// this suite (docs/PERFORMANCE_COMPARISON_DESIGN.md, "Testing").
test.describe('Performance comparison', () => {
  test('opens from a source card, shows the score player without audio, and guards writes', async ({ page, request }) => {
    const worksResp = await request.get(`${PUBLIC_API}/works?limit=50`);
    const works = (await worksResp.json()).works;
    let target = null;
    for (const work of works) {
      const detail = await (await request.get(`${PUBLIC_API}/works/${encodeURIComponent(work.workId)}`)).json();
      const source = (detail.sources || []).find((s) => s.derivatives?.canonicalXml);
      if (source) {
        target = { workId: work.workId, sourceId: source.sourceId };
        break;
      }
    }
    test.skip(!target, 'no work with a canonical score in this stack');
    if (!target) return;

    const list = await request.get(
      `${PUBLIC_API}/works/${encodeURIComponent(target.workId)}/performances?sourceId=${encodeURIComponent(target.sourceId)}`
    );
    expect(list.ok()).toBeTruthy();
    expect(Array.isArray(await list.json())).toBe(true);
    const unauthorized = await request.post(`${PUBLIC_API}/works/${encodeURIComponent(target.workId)}/performances`, {
      data: { url: 'https://youtu.be/dQw4w9WgXcQ' }
    });
    expect(unauthorized.status()).toBe(401);
    const unauthorizedSync = await request.put(
      `${PUBLIC_API}/works/${encodeURIComponent(target.workId)}/sources/${encodeURIComponent(target.sourceId)}/performances/none/sync`,
      { data: {} }
    );
    expect(unauthorizedSync.status()).toBe(401);

    await page.goto(`${BASE_URL}/works/${encodeURIComponent(target.workId)}/sources/${encodeURIComponent(target.sourceId)}/performances`);
    await expect(page.getByRole('heading', { name: 'Performances' })).toBeVisible();
    const frame = page.getByTestId('performance-score-frame');
    await expect(frame).toHaveAttribute('src', /embed=player.*audio=off/);
    const score = page.frameLocator('[data-testid=performance-score-frame]');
    await expect(score.getByTestId('player-svg').locator('svg').first()).toBeVisible({ timeout: 90000 });
    await expect(score.getByTestId('player-play')).toHaveCount(0);
  });
});
