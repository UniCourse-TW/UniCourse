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

test('credit targets follow included sections and a single-section plan can be recalculated in one action', async ({ page }) => {
  await shortlist(page);
  const min = page.getByLabel('最低學分', { exact: true });
  const goal = page.getByRole('button', { name: '至少 5.5 學分' });
  await expect(min).toHaveValue('0');
  await expect(page.getByLabel('最高學分')).toHaveValue('21');
  await expect(min).toHaveAccessibleDescription(/單班也可能排第一/);
  await expect(page.locator('.settings')).toContainText('另有 1 班學分未公布');
  await expect(goal).toBeVisible();
  const algebra = page.getByRole('checkbox', { name: /^納入 線性代數/ });
  await algebra.uncheck();
  await expect(goal).toHaveCount(0);
  await algebra.check();
  await goal.click();
  await expect(min).toHaveValue('5.5');
  await page.getByRole('button', { name: '重設條件' }).click();
  await expect(min).toHaveValue('0');
  await page.getByLabel('跨校緩衝（分鐘）').fill('45');

  const first = await solve(page);
  expect(first.plans[0].offeringIds).toHaveLength(1);
  const results = page.locator('#plan-results');
  await expect(results).toContainText('高分不代表學分最多');
  await expect(results).toContainText('排課不會送出選課申請');
  const sent = page.waitForRequest('**/shortlist/plan/solve');
  await results.getByRole('button', { name: '最低改為 5.5 學分並重排' }).click();
  expect((await sent).postDataJSON()).toMatchObject({ minCredits: 5.5, maxCredits: 21, travelMinutes: 45 });
  await expect(results.getByRole('heading', { name: /方案 1 · 5.5 學分 · 2 班/ })).toBeVisible();
  await expect(results).toBeFocused();
  await expect(min).toHaveValue('5.5');
});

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
  await expect(second.locator('.when')).toContainText('週');
  await second.click();
  const refresh = page.waitForResponse('**/shortlist/plan/solve');
  await page.reload();
  await refresh;
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('link', { name: /查看排課結果/ })).toHaveAttribute('href', '#plan-results');
  await page.getByText(/核對方案 2 的/).click();
  await expect(page.locator('.roster').getByText('必留')).toBeVisible();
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
  await page.getByRole('button', { name: /最低改為 .* 學分並重排/ }).click();
  await expect(page.getByRole('button', { name: /下載 ICS/ })).toBeEnabled();
  await expect(page.getByLabel('跨校緩衝（分鐘）')).toHaveValue('45');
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

test('same-day plan summaries name every class and only shared dates show a gap', async ({ page }) => {
  const response = await page.request.get(API + '/api/courses?school=nthu&term=115-1');
  const offerings = (await response.json()) as Offering[];
  const a = offerings.find((o) => o.classCode && o.credits)!;
  const b = offerings.find((o) => o.title !== a.title && o.classCode && o.credits)!;
  await page.context().addCookies([{
    name: 'uc_shortlist', value: [a.id, b.id].join('.'), domain: '127.0.0.1', path: '/'
  }]);
  await page.goto('/shortlist/plan', { waitUntil: 'networkidle' });
  const morning = { day: 3, start: 610, end: 660, campus: '校本部', weeks: [1, 2], dates: ['2026-09-09', '2026-09-16'] };
  const afternoon = { day: 3, start: 930, end: 980, campus: '南大校區', weeks: [1], dates: ['2026-09-09'] };
  const candidate = { uncertain: false, partialDates: false, warnings: [] };
  const plan = { score: 96, uncertain: false, explanations: [] };
  const result: PlanResponse = {
    complete: true, examined: 4, reasons: [],
    candidates: [
      { ...candidate, id: a.id, school: a.school, courseCode: a.courseCode, slots: [
        morning, { ...morning, start: 670, end: 720 },
        { ...morning, day: 5, weeks: [2], dates: ['2026-09-18'] }
      ] },
      { ...candidate, id: b.id, school: b.school, courseCode: b.courseCode, slots: [
        afternoon, { ...afternoon, start: 990, end: 1040 },
        { ...afternoon, start: 780, end: 830, weeks: [3], dates: ['2026-09-23'] },
        { ...afternoon, day: 5, dates: ['2026-09-11'] }
      ] }
    ],
    plans: [
      { ...plan, offeringIds: [a.id, b.id], credits: a.credits! + b.credits! },
      { ...plan, offeringIds: [a.id], credits: a.credits! }
    ]
  };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({
    headers: { 'cache-control': 'private, no-store' }, json: result
  }));
  await solve(page);
  const first = page.getByRole('button', { name: '方案 1', exact: true });
  const second = page.getByRole('button', { name: '方案 2', exact: true });
  for (const o of [a, b]) {
    await expect(first).toContainText(o.title);
    await expect(first).toHaveAccessibleDescription(new RegExp(`班次 ${o.classCode}`));
  }
  await expect(first).toHaveAccessibleDescription(new RegExp(b.title));
  await expect(second).toContainText(a.title);
  await expect(second).not.toContainText(b.title);
  await expect(second).toContainText('比方案 1　減 1 班');
  const week = page.locator('.week');
  await expect(week.locator('.interval strong')).toHaveText('間隔 3 小時 30 分鐘');
  // A 13:00 class meeting only on the 23rd cannot hide the gap on the 9th.
  await expect(week).toContainText('12:00–15:30 · 已確認同日上課 1 天');
  await expect(week).toContainText('已知上課日期不重疊');
  await expect(week).toContainText('南大校區');
  await expect(week).toContainText('雙週 第 2 週');
  await expect(week).toContainText('單週 第 1 週');
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(week.getByText('間隔 3 小時 30 分鐘')).toBeVisible();
  }
  await second.click();
  await expect(first).toContainText('比方案 2　增 1 班');
  await expect(week.locator('.interval')).toHaveCount(0);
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

test('planner errors point back to the relevant controls, and required sections are included', async ({ page }) => {
  await shortlist(page);
  const generate = page.getByRole('button', { name: '產生課表', exact: true });
  const min = page.getByLabel('最低學分');
  await min.fill('22');
  await expect(min).toHaveAccessibleDescription('最低學分不能超過最高學分。');
  await expect(generate).toBeDisabled();
  await page.getByRole('link', { name: /修正學分範圍/ }).click();
  await expect(min).toBeFocused();
  await min.fill('3');
  for (const box of await page.getByRole('checkbox', { name: /^納入 / }).all()) await box.uncheck();
  await expect(page.getByRole('alert')).toHaveText('請至少納入一個班次。');
  await expect(generate).toBeDisabled();
  await page.getByRole('checkbox', { name: /^必留 線性代數/ }).check();
  await expect(page.getByRole('checkbox', { name: /^納入 線性代數/ })).toBeChecked();
  await expect(generate).toBeEnabled();
});

test('custom time Enter adds a block, and removing the last block keeps focus in the editor', async ({ page }) => {
  await shortlist(page);
  const custom = page.getByText('自訂時段', { exact: true });
  await custom.click();
  const end = page.getByLabel('結束', { exact: true });
  await end.fill('11:00');
  await end.press('Enter');
  await expect(page.getByRole('alert')).toContainText('結束必須晚於開始');
  await end.fill('14:00');
  await end.press('Enter');
  await page.getByRole('button', { name: '移除 週一 12:00–14:00' }).click();
  await expect(custom).toBeFocused();
  await expect(page.locator('#plan-results')).toHaveCount(0);
});

test('a busy planner retries the same request and returns focus to the new result', async ({ page }) => {
  await shortlist(page);
  await page.getByLabel('跨校緩衝（分鐘）').fill('47');
  let sent: string | null = null;
  await page.route('**/shortlist/plan/solve', (route) => {
    sent = route.request().postData();
    return route.fulfill({ status: 429, json: { message: '排課服務忙碌中。' } });
  }, { times: 1 });
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('排課服務忙碌中');
  const retried = page.waitForRequest('**/shortlist/plan/solve');
  await page.getByRole('button', { name: '再試一次' }).click();
  expect((await retried).postData()).toBe(sent);
  await expect(page.locator('#result-heading')).toBeVisible();
  await expect(page.locator('#plan-results')).toBeFocused();
});
