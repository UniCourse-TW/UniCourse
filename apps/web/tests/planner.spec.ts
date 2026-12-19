import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { Offering, PlanResponse } from '@unicourse/api-client';
import ICAL from 'ical.js';
import { API } from './servers';

async function shortlist(page: Page) {
  const response = await page.request.get(API + '/api/courses?school=nthu');
  const offerings = (await response.json()) as Offering[];
  await page.context().addCookies([{
    name: 'uc_shortlist', value: offerings.map((o) => o.id).join('.'), domain: '127.0.0.1', path: '/'
  }]);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: '清交智慧排課' }).click();
  await expect(page.getByLabel('排課學期')).toHaveValue('115-1');
  return offerings;
}

async function solve(page: Page) {
  const response = page.waitForResponse('**/shortlist/plan/solve');
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  const r = await response;
  expect(r.ok()).toBe(true);
  expect((await r.request().allHeaders())['cookie']).toBeUndefined();
  expect(r.headers()['cache-control']).toContain('no-store');
  return await r.json() as PlanResponse;
}

test('anonymous planning restores conditions and the selected schedule, and exports Taipei dates', async ({ page }) => {
  const offerings = await shortlist(page);
  await expect(page.locator('header').filter({ hasText: '本站最新匯入學期' })).toContainText('尚未匯入的學期暫時無法排課');
  await expect(page.getByRole('link', { name: '115-1', exact: true }).first()).toHaveAttribute('href', '/?school=nthu&term=115-1');
  await page.getByRole('button', { name: '設定為 18–21 學分' }).click();
  await expect(page.getByLabel('最低學分')).toBeFocused();
  await expect(page.getByLabel('最低學分')).toHaveValue('18');
  await expect(page.getByLabel('最高學分')).toHaveValue('21');
  const id = offerings.find((o) => o.term === '115-1' && o.courseCode === 'DEMO201')!.id;
  await page.getByLabel('最低學分').fill('3');
  await page.getByLabel('跨校緩衝（分鐘）').fill('45');
  await page.getByLabel('希望避開早八').check();
  await page.getByRole('button', { name: '週五全空' }).click();
  await page.getByRole('button', { name: '週三下午保留' }).click();
  await page.getByRole('checkbox', { name: /^必留 線性代數/ }).check();
  const result = await solve(page);
  expect(result.complete).toBe(true);
  expect(result.plans).toHaveLength(2);
  expect(result.plans.every((plan) => plan.offeringIds.includes(id))).toBe(true);
  expect(result.candidates).toHaveLength(3);
  const second = page.getByRole('button', { name: /^方案 2/ });
  await second.click();
  const refresh = page.waitForResponse('**/shortlist/plan/solve');
  await page.reload();
  await refresh;
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('跨校緩衝（分鐘）')).toHaveValue('45');
  await expect(page.getByLabel('希望避開早八')).toBeChecked();
  await expect(page.getByRole('button', { name: '週五全空' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('checkbox', { name: /^必留 線性代數/ })).toBeChecked();
  await expect(page.locator('#plan-results')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: /下載 ICS/ }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/115-1-2\.ics$/);
  const raw = await readFile(await download.path(), 'utf-8');
  expect(raw.endsWith('END:VCALENDAR\r\n')).toBe(true);
  expect(raw.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  const calendar = new ICAL.Component(ICAL.parse(raw));
  const events = calendar.getAllSubcomponents('vevent').map((e) => new ICAL.Event(e));
  expect(new Set(events.map((e) => e.uid)).size).toBe(events.length);
  expect(events.every((e) => e.startDate.zone.tzid === 'Asia/Taipei' && e.duration.toSeconds() === 3000)).toBe(true);
  const algebra = events.filter((e) => e.summary === '線性代數');
  expect(algebra).toHaveLength(3 * 16);
  expect(algebra[0].startDate.toString()).toBe('2026-09-08T10:10:00');
  expect(algebra[0].startDate.toJSDate().toISOString()).toBe('2026-09-08T02:10:00.000Z');
  const programming = events.filter((e) => e.summary === '計算機程式設計');
  expect(programming).toHaveLength(2 * 14);
  expect(programming.some((e) => ['2026-09-28', '2026-10-26'].includes(e.startDate.toString().slice(0, 10)))).toBe(false);

  // Text enlargement does not always change CSS viewport breakpoints.
  await page.setViewportSize({ width: test.info().project.name === 'Pixel 7' ? 320 : 768, height: 850 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel('最低學分').fill('18');
  await expect(page.getByRole('button', { name: /下載 ICS/ })).toHaveCount(0);
  expect((await solve(page)).plans).toHaveLength(0);
  await expect(page.getByRole('heading', { name: '找不到符合條件的課表' })).toBeVisible();
});

test('another term with unknown times cannot claim a conflict-free or downloadable schedule', async ({ page }) => {
  await shortlist(page);
  await page.getByLabel('排課學期').selectOption('114-2');
  const result = await solve(page);
  expect(result.candidates).toHaveLength(2);
  expect(result.plans.length).toBeGreaterThan(0);
  expect(result.plans.every((plan) => plan.uncertain)).toBe(true);
  await expect(page.getByText(/待確認/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /下載 ICS/, disabled: false })).toHaveCount(0);
});

test('a partial search with no results cannot be mistaken for a proof of infeasibility', async ({ page }) => {
  await shortlist(page);
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({
    headers: { 'cache-control': 'private, no-store' },
    json: { complete: false, examined: 250000, candidates: [], plans: [], reasons: [] }
  }));
  await solve(page);
  await expect(page.getByRole('heading', { name: '尚未找到課表，搜尋未完成' })).toBeVisible();
  await expect(page.locator('#plan-results')).toContainText('仍可能有符合條件的組合');
  await expect(page.getByText('找不到符合條件的課表')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /下載 ICS/ })).toHaveCount(0);
});
