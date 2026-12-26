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

async function keep(page: Page, key: string, label: string, rows = sections, savedAt = '2026-12-10T04:00:00.000Z') {
  // What the browser stored on its last successful read, carried over as it would be in the same browser.
  const value = JSON.stringify({ savedAt, label, items: rows.map((section) => summarize(section as never)) });
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`uc:offline:${key}`, value]);
}

function expectRoomsKept(rows: ReturnType<Page['locator']>) {
  return Promise.all([
    // Both meetings are in one room, so it is said once, after the times.
    expect(rows.nth(0).locator('.when')).toContainText(/週三 第 3、4 節（10:10–11:00、11:10–12:00）\s*週五 第 3 節（10:10–11:00）\s*綜合教學大樓 R312/),
    expect(rows.nth(0)).toContainText('示範'),
    expect(rows.nth(1)).toContainText('週一 第 7、8 節（15:30–16:20、16:30–17:20） · M12'),
    expect(rows.nth(1)).toContainText('週二 第 5 節（13:20–14:10） · 工程四館 F203'),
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

test('course outage shows only the exact section with the original room, date, source and retry', async ({ page }) => {
  await keep(page, 'search:last', '不顯示搜尋詞');
  const path = '/courses/9001?from=search';
  expect((await page.goto(DOWN + path))?.status()).toBe(503);
  const kept = page.locator('section.offline');
  await expect(kept.locator('li')).toHaveCount(1);
  await expect(kept.locator('.when')).toContainText(/週三 第 3、4 節（10:10–11:00、11:10–12:00）\s*週五 第 3 節（10:10–11:00）\s*綜合教學大樓 R312/);
  await expect(kept).toContainText('示範');
  await expect(kept).not.toContainText(/李示範|不顯示搜尋詞|週四/);
  await expect(kept.locator('time')).toHaveText('12/10 12:00');
  await expect(kept.locator('.seats')).toHaveCount(0);
  await expect(kept.getByRole('link', { name: /校方課程頁/ })).toHaveAttribute('href', sections[0].sourceUrl!);
  await expect(page.getByRole('link', { name: '重試' })).toHaveAttribute('href', path);
  await expect(page.getByRole('link', { name: '回候選清單' })).toHaveAttribute('href', '/shortlist');
  await expect(page.getByRole('link', { name: '去查課' })).toHaveAttribute('href', '/#course-search');
});

test('comparison preserves link order and individual dates, and skips IDs outside this shortlist', async ({ page, context }) => {
  await keep(page, 'shortlist', '候選清單', [sections[0], { ...sections[1], id: '9003', title: '別人的候選' }]);
  await keep(page, 'known', '', [{ ...sections[1], id: '9003', title: '別人的候選' }]);
  await keep(page, 'search:last', '上次搜尋', [sections[1]], '2026-12-11T05:00:00.000Z');
  await context.addCookies([{ name: 'uc_shortlist', value: '9001', domain: '127.0.0.1', path: '/' }]);
  const path = '/shortlist/compare?id=9002&id=9003&id=9001';
  await page.goto(DOWN + path);
  const kept = page.locator('section.offline');
  await expect(kept).toContainText('2／3 班');
  await expect(kept).toContainText('第 2 筆沒有摘要');
  await expect(kept).not.toContainText('別人的候選');
  await expect(kept.locator('li')).toHaveCount(2);
  await expect(kept.locator('li').first()).toContainText('李示範');
  await expect(kept.locator('li').last()).toContainText(/第 3 筆.*王示範/);
  await expect(kept.locator('time')).toHaveText(['12/11 13:00', '12/10 12:00']);
  await expect(page.getByRole('link', { name: '再試一次' })).toHaveAttribute('href', path);
});

test('an earlier search can fill a gap without replacing a newer section or reading unrelated keys', async ({ page }) => {
  await keep(page, 'search:?q=old', '舊查詢', [sections[0], { ...sections[1], title: '舊標題' }]);
  await keep(page, 'search:last', '新查詢', [sections[1]], '2026-12-12T04:00:00.000Z');
  await keep(page, 'shortlist', '其他清單', [{ ...sections[1], id: '9003' }]);
  await page.addInitScript(() => localStorage.setItem('uc:offline:search-index', JSON.stringify(['shortlist', 'search:?q=old'])));
  await page.goto(DOWN + '/shortlist/compare?ids=9001.9002.9003');
  const kept = page.locator('section.offline');
  await expect(kept.locator('li')).toHaveCount(2);
  await expectRoomsKept(kept.locator('li'));
  await expect(kept).not.toContainText('舊標題');
  await expect(kept.locator('time')).toHaveText(['12/10 12:00', '12/12 12:00']);
});

test('unmatched IDs, a live 404 and a successful empty comparison never borrow a cached section', async ({ page }) => {
  await keep(page, 'search:last', '線性代數', sections.map((section) => ({ ...section, id: '999999' + section.id })));
  for (const path of [DOWN + '/courses/999999900', DOWN + '/shortlist/compare?ids=999999900.99999990010', '/courses/9999999001', '/shortlist/compare?ids=9999999001.9999999002']) {
    const response = await page.goto(path, { waitUntil: 'networkidle' });
    if (path === '/courses/9999999001') expect(response?.status()).toBe(404);
    await expect(page.locator('section.offline')).toHaveCount(0);
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('course and comparison outages still provide retry and navigation', async ({ page }) => {
    for (const path of ['/courses/9001', '/shortlist/compare?ids=9001.9002']) {
      await page.goto(DOWN + path);
      const main = page.getByRole('main');
      await expect(main.getByRole('link', { name: /重試|再試一次/ })).toHaveAttribute('href', path);
      await expect(main.getByRole('link', { name: /候選清單/ })).toHaveAttribute('href', '/shortlist');
      await expect(main.getByRole('link', { name: '去查課' })).toHaveAttribute('href', '/#course-search');
    }
  });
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

test('a suggested section has an offline copy even before applying the suggestion', async ({ page }) => {
  await page.goto('/?q=線代+清大&term=all&exact=1', { waitUntil: 'networkidle' });
  const id = await page.locator('.preview [data-offering]').first().getAttribute('data-offering');
  // Transfer just the public search cache to the separate origin used to simulate an outage.
  const copies = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key === 'uc:offline:search-index' || key.startsWith('uc:offline:search:?')));
  await page.addInitScript((entries) => {
    for (const [key, value] of entries) localStorage.setItem(key, value);
  }, copies);
  await page.goto(DOWN + '/courses/' + id);
  await expect(page.locator('section.offline li')).toContainText('線性代數');
});
