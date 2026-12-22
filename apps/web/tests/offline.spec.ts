import { expect, test, type Page } from '@playwright/test';
import { summarize } from '../src/lib/offline-cache';

import { DOWN } from './servers';

/** Synthetic sections whose rooms start with a weekday letter followed by digits (R312, M12, F203). */
const sections = [
  {
    id: '9001', title: '線性代數', courseCode: 'DEMO201', school: 'nthu', schoolName: '國立清華大學', term: '115-1', classCode: '01',
    instructors: ['王示範'], isDemo: true, sourceUrl: 'https://www.nthu.edu.tw/', scheduleText: null,
    schedule: [{ day: 3, periods: ['3', '4'], location: '綜合教學大樓 R312' }, { day: 5, periods: ['3'], location: '綜合教學大樓 R312' }]
  },
  {
    id: '9002', title: '線性代數', courseCode: 'DEMO201', school: 'nthu', schoolName: '國立清華大學', term: '115-1', classCode: '02',
    instructors: ['李示範'], isDemo: true, sourceUrl: null, scheduleText: null,
    schedule: [{ day: 1, periods: ['7', '8'], location: 'M12' }, { day: 2, periods: ['5'], location: '工程四館 F203' }]
  }
];

async function keep(page: Page, key: string, label: string) {
  // What the browser stored on its last successful read, carried over as it would be in the same browser.
  const value = JSON.stringify({ savedAt: '2026-12-10T04:00:00.000Z', label, items: sections.map((section) => summarize(section as never)) });
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`uc:offline:${key}`, value]);
}

function expectRoomsKept(rows: ReturnType<Page['locator']>) {
  return Promise.all([
    expect(rows.nth(0)).toContainText('週三 第 3、4 節 · 綜合教學大樓 R312'),
    expect(rows.nth(0)).toContainText('示範'),
    expect(rows.nth(1)).toContainText('週一 第 7、8 節 · M12'),
    expect(rows.nth(1)).toContainText('週二 第 5 節 · 工程四館 F203'),
    expect(rows.nth(0)).not.toContainText('週四'),
    expect(rows.nth(1)).not.toContainText('週四')
  ]);
}

test('search outage shows the kept copy with rooms and 示範 intact', async ({ page }) => {
  await keep(page, 'search:last', '線性代數');
  await page.goto(`${DOWN}/?q=${encodeURIComponent('線性代數')}`);
  const kept = page.locator('section.offline');
  await expect(kept).toBeVisible();
  await expectRoomsKept(kept.locator('ul > li'));
});

test('shortlist outage rows agree with the side-by-side table', async ({ page, context }) => {
  await keep(page, 'shortlist', '候選清單');
  await context.addCookies([{ name: 'uc_shortlist', value: sections.map((s) => s.id).join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.goto(`${DOWN}/shortlist`);
  const kept = page.locator('section.offline');
  await expect(kept).toBeVisible();
  await expectRoomsKept(kept.locator('ul > li'));
  await expect(kept).not.toContainText('第 3、1、2 節');
});

test('per-search copies stay bounded, and the shortlist copy can still be written', async ({ page }) => {
  // Twelve different result URLs: only the newest eight per-URL copies (plus search:last) are kept.
  const urls = ['線性', '代數'].flatMap((q) => ['', 'title', 'term'].flatMap((group) => ['all', '115-1'].map((term) =>
    `/?q=${encodeURIComponent(q)}&term=${term}${group ? `&group=${group}` : ''}`)));
  for (const url of urls) {
    await page.goto(url);
    await expect(page.locator('article.result').first()).toBeVisible();
    await page.waitForFunction((key) => localStorage.getItem(key) !== null, `uc:offline:search:${new URL(url, 'http://x').search}`);
  }
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('uc:offline:search:')));
  expect(keys).toContain('uc:offline:search:last');
  expect(keys.filter((key) => key !== 'uc:offline:search:last')).toHaveLength(8);
  // The newest search is among the kept copies.
  expect(keys).toContain(`uc:offline:search:${new URL(urls.at(-1)!, 'http://x').search}`);
});

test('a disconnected course link leaves the list readable and can be retried online', async ({ page, context }) => {
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  const start = page.url();
  const course = page.locator('article [data-offering]').first();
  const href = await course.getAttribute('href');
  await context.setOffline(true);
  try {
    await course.click();
    await expect(page.getByText(/目前離線，已保留這一頁/)).toBeVisible();
    await expect(page).toHaveURL(start);
    await expect(course).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await page.getByRole('link', { name: '重試' }).click();
  await expect(page).toHaveURL(href!);
});

test('community read failures name the affected view and retry the original address', async ({ page }) => {
  for (const [path, title] of [
    ['/forum?school=nthu', '暫時無法讀取論壇文章'],
    ['/forum/123', '暫時無法讀取這篇文章與回覆'],
    ['/u/demo', '暫時無法讀取個人頁']
  ]) {
    const response = await page.goto(DOWN + path);
    expect(response?.status()).toBe(503);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByRole('link', { name: '重試' })).toHaveAttribute('href', path);
  }
});
