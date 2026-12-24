import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { Offering, PlanResponse } from '@unicourse/api-client';
import ICAL from 'ical.js';
import { API, DOWN } from './servers';

async function shortlist(page: Page) {
  const response = await page.request.get(API + '/api/courses?school=nthu');
  const offerings = (await response.json()) as Offering[];
  await page.context().addCookies([{
    name: 'uc_shortlist', value: offerings.map((o) => o.id).join('.'), domain: '127.0.0.1', path: '/'
  }]);
  await page.goto('/shortlist/plan', { waitUntil: 'networkidle' });
  await expect(page.getByLabel('排課學期')).toHaveValue('115-1');
  await openSections(page);
  return offerings;
}

/** Phones fold the per-section choices while every section is included. */
async function openSections(page: Page) {
  await expect(page.getByLabel('排課學期')).toBeEnabled();
  const list = page.locator('.sections');
  if (!(await list.evaluate((el: HTMLDetailsElement) => el.open))) await list.locator(':scope > summary').click();
  await expect(list).toHaveAttribute('open');
}

const more = (page: Page) => page.locator('.more > details');

/** Phones fold the conditions most plans leave alone. Wide screens start with them open. */
async function openMore(page: Page) {
  await expect(page.getByLabel('排課學期')).toBeEnabled();
  if (!(await more(page).evaluate((el: HTMLDetailsElement) => el.open))) await more(page).locator(':scope > summary').click();
  await expect(more(page)).toHaveAttribute('open');
}

async function closeMore(page: Page) {
  if (await more(page).evaluate((el: HTMLDetailsElement) => el.open)) await more(page).locator(':scope > summary').click();
  await expect(more(page)).not.toHaveAttribute('open');
}

/** Beside fuller plans the one-section ones are folded. Tests that switch between plans open them first. */
async function showSingles(page: Page) {
  await expect(page.locator('#generate').getByRole('button')).toHaveText('產生課表');
  // Set, not clicked: the focus after a search is under test elsewhere.
  await page.locator('.alone').evaluateAll((folds) => folds.forEach((fold) => { (fold as HTMLDetailsElement).open = true; }));
}

async function solve(page: Page) {
  const response = page.waitForResponse('**/shortlist/plan/solve');
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  const r = await response;
  expect(r.ok()).toBe(true);
  expect((await r.request().allHeaders())['cookie']).toBeUndefined();
  expect(r.headers()['cache-control']).toContain('no-store');
  await showSingles(page);
  return await r.json() as PlanResponse;
}

test('cross-school credit reminders follow included sections and the open plan independently', async ({ page }) => {
  // The seed has no matching titles across schools. Mount the real planner with two 4-credit courses.
  const calculus = {
    title: '微積分（一）', classCode: '03', credits: 4, term: '115-1', active: true, isDemo: true,
    instructors: [], sourceUrl: 'https://example.test/', importedAt: '2026-09-01T00:00:00Z'
  };
  const a = { ...calculus, school: 'nthu', schoolName: '國立清華大學', courseCode: 'M101', id: '1', sourceId: 'a' };
  const b = { ...calculus, school: 'nycu', schoolName: '國立陽明交通大學', courseCode: 'MA100', id: '2', sourceId: 'b' };
  const offerings: Offering[] = [
    a, b, { ...a, id: '3', sourceId: 'c', classCode: '02' },
    { ...b, id: '4', sourceId: 'd', courseCode: 'MA200', title: '微積分（二）' }
  ];
  await page.goto('/shortlist/plan', { waitUntil: 'networkidle' });
  await page.evaluate(async ({ svelte, planner, offerings }) => {
    const { mount } = await import(svelte);
    const { default: Planner } = await import(planner);
    mount(Planner, { target: document.querySelector('main'), props: { offerings, terms: ['115-1'], owner: null } });
  }, { svelte: '/@id/svelte', planner: '/src/routes/shortlist/plan/planner.svelte', offerings });

  await openSections(page);
  const notice = page.locator('.choices .note').filter({ hasText: '跨校同名' });
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText('「微積分（一）」跨校同名');
  await expect(notice).toContainText(/分開加總.*核對.*認列.*取消納入其中一門/);
  const nycu = page.getByRole('checkbox', { name: /^納入 微積分（一）.*陽明交通/ });
  await nycu.uncheck();
  await expect(notice).toHaveCount(0); // Same school sections and a different title at the other school.
  await expect(page.locator('.settings')).toContainText('最多共 8 學分');
  await page.getByRole('checkbox', { name: /^納入 微積分（二）/ }).uncheck();
  await expect(notice).toHaveCount(0); // Two sections at one school alone need no reminder.
  await expect(page.locator('.settings')).toContainText('最多共 4 學分');
  await nycu.check();
  await expect(notice).toBeVisible();
  await expect(page.locator('.settings')).toContainText('最多共 8 學分');
  await page.getByRole('checkbox', { name: /^納入 .*班次 02/ }).uncheck();

  const plan = { uncertain: false, explanations: [] };
  const result: PlanResponse = {
    complete: true, examined: 4, reasons: [],
    candidates: [a, b].map(({ id, school, courseCode }, i) => ({
      id, school, courseCode, uncertain: false, partialDates: false, warnings: [],
      slots: [{ day: 1, start: 610 + 120 * i, end: 660 + 120 * i, weeks: [1], dates: ['2026-09-07'] }]
    })),
    plans: [
      { ...plan, offeringIds: [a.id], credits: 4, score: 98 },
      { ...plan, offeringIds: [b.id], credits: 4, score: 98 },
      { ...plan, offeringIds: [a.id, b.id], credits: 8, score: 98 }
    ]
  };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: result }));
  const sent = page.waitForRequest('**/shortlist/plan/solve');
  await solve(page);
  expect((await sent).postDataJSON()).toMatchObject({ offeringIds: [a.id, b.id], requiredIds: [] });
  const warning = page.locator('#plan-results .note').filter({ hasText: '跨校同名' });
  // The same course at two schools is not a fuller timetable: its 8 credits never put it first, and it says why.
  // Its one-section plans are apart, and the open one of them is in view.
  await expect(page.locator('.options button .number')).toHaveText(['方案 3', '方案 1', '方案 2']);
  await expect(page.locator('#plan-detail')).toContainText('方案 1 · 4 學分 · 1 班');
  await expect(warning).toHaveCount(0);
  const hints = page.locator('.option-hint');
  await expect(page.locator('.option-priority')).toHaveText(['含跨校同名課', '天數最少']);
  await expect(page.locator('.decide')).toContainText('方案 3 有 8 學分，但含跨校同名課，通常只能認列一門，所以先打開方案 1。');
  // Opening it from there moves the reader to that plan, also by keyboard: the button itself goes away.
  await page.getByRole('button', { name: '看 8 學分的方案 3' }).press('Enter');
  await expect(page.locator('#plan-detail')).toBeFocused();
  await expect(page.locator('#plan-detail')).toContainText('方案 3 · 8 學分');
  await page.getByRole('button', { name: /^方案 1/ }).click();
  await expect(hints).toHaveText(['清華 03', '陽明交大 03']);
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await hints.evaluateAll((items) => items.every((el) =>
    el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))).toBe(true);
  await page.getByRole('button', { name: /^方案 3/ }).click();
  await expect(page.locator('#plan-detail')).toContainText('方案 3 · 8 學分 · 2 班');
  await expect(warning).toBeVisible();
  await expect(warning).toContainText(/微積分（一）.*分開加總.*核對.*認列/);
  await expect(warning.getByRole('link')).toHaveAttribute('href', '#sections');
  await expect(page.locator('.week article')).toHaveCount(2);
  await page.getByRole('button', { name: /^方案 1/ }).click();
  await expect(warning).toHaveCount(0);
  await expect(notice).toBeVisible();
});

test('a linked term opens ahead of the last draft and switching back restores its settings', async ({ page }) => {
  await shortlist(page);
  const term = page.getByLabel('排課學期');
  const travel = page.getByLabel('跨校緩衝（分鐘）');
  const required = page.getByRole('checkbox', { name: /^必留 微積分/ });
  const bar = page.locator('#generate');
  await term.selectOption('114-2');
  await openMore(page);
  await travel.fill('49');
  await required.check();
  await page.getByRole('button', { name: '週五全空' }).click();
  await solve(page);

  for (const query of ['?term=999-9', '?term=115-1&term=114-2', '']) {
    await page.goto('/shortlist/plan' + query, { waitUntil: 'networkidle' });
    await expect(term).toHaveValue('114-2');
    await expect(required).toBeChecked();
  }
  await page.goto('/shortlist/plan?term=115-1', { waitUntil: 'networkidle' });
  await expect(term).toHaveValue('115-1');
  await expect(bar.getByText(/115-1/)).toBeVisible();
  await expect(travel).toHaveValue('30');
  await expect(page.locator('#plan-results')).toHaveCount(0);
  await openMore(page);
  await travel.fill('37');
  await page.getByLabel('最低學分', { exact: true }).clear();
  await page.reload({ waitUntil: 'networkidle' });
  await expect(travel).toHaveValue('37');
  await term.selectOption('114-2');
  await expect(term).toHaveValue('114-2');
  await expect(bar.getByText(/114-2/)).toBeVisible();
  await expect(travel).toHaveValue('49');
  await expect(required).toBeChecked();
  await expect(page.getByRole('button', { name: '週五全空' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#plan-detail')).toBeVisible();
  await page.reload({ waitUntil: 'networkidle' });
  await expect(term).toHaveValue('114-2');
  await term.selectOption('115-1');
  await expect(travel).toHaveValue('37');
});

test('credit targets follow included sections and the highest returned credits open in one action', async ({ page }) => {
  await shortlist(page);
  const min = page.getByLabel('最低學分', { exact: true });
  const goal = page.getByRole('button', { name: '至少 5.5 學分' });
  await expect(min).toHaveValue('0');
  await expect(page.getByLabel('最高學分')).toHaveValue('21');
  await expect(min).toHaveAccessibleDescription('');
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
  await openMore(page);
  await page.getByLabel('跨校緩衝（分鐘）').fill('45');

  const first = await solve(page);
  expect(first.plans[0].offeringIds).toHaveLength(1);
  const results = page.locator('#plan-results');
  const top = first.plans.findIndex(({ credits }) => credits === 5.5) + 1;
  expect(top).toBeGreaterThan(1);
  // The fullest plan opens first; the best scored one is a tap away and names what it gives up.
  await expect(results.locator('#plan-detail')).toContainText(`方案 ${top} · 5.5 學分 · 2 班`);
  await results.getByRole('button', { name: /^方案 1/ }).click();
  await expect(results.locator('.decide')).toContainText(`方案 ${top} 學分最高：5.5 學分 · 2 班`);
  await expect(results.locator('.decide')).toContainText(/比方案 1 多 .* 學分、多 1 班.*天數評分低 \d+ 分/);
  await expect(results.locator('.decide')).toContainText('符合條件的組合已全部列出');
  await expect(results.locator('#export')).toContainText('排課不會送出選課申請');
  // Scoring and the search conditions stay available, folded below the week.
  const method = results.locator('.method');
  await expect(method.getByText('分數看上課天數')).toBeHidden();
  await method.locator('summary').click();
  await expect(method).toContainText('分數看上課天數，每天扣 2 分。空堂長短不計分，學分不加分，同分才比學分。');
  await expect(method).toContainText('0–21 學分 · 跨校緩衝 45 分鐘');
  await expect(method).toContainText(`方案 1：${first.plans[0].explanations.join(' ')}`);
  // Every combination is listed, so there is nothing higher to search for.
  await expect(results.getByRole('button', { name: /並重排/ })).toHaveCount(0);
  let searches = 0;
  page.on('request', (request) => { if (request.url().endsWith('/plan/solve')) searches++; });
  const choice = results.getByRole('button', { name: new RegExp(`^方案 ${top} 5.5 學分`) });
  await choice.click();
  const heading = results.getByRole('heading', { name: new RegExp(`方案 ${top} · 5.5 學分 · 2 班`) });
  await expect(heading).toBeVisible();
  await expect(choice).toBeFocused();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  await expect(results.locator('.decide')).toContainText(`這 ${first.plans.length} 份中，方案 ${top} 學分最高：5.5 學分。`);
  // The comparison names the trade-offs of every plan and can open one from there.
  await results.getByRole('link', { name: /比較差異/ }).click();
  const compare = results.locator('#plan-compare');
  await expect(compare.locator('.plans li')).toHaveCount(first.plans.length);
  await expect(compare.locator('.plans')).toBeInViewport();
  await compare.getByRole('button', { name: '改看方案 1', exact: true }).click();
  const back = results.getByRole('heading', { name: /^方案 1 ·/ });
  await expect(back).toBeFocused();
  await expect(back).toBeInViewport({ ratio: 1 });
  await expect(min).toHaveValue('0');
  expect(searches).toBe(0);
});

test('a credit shortage is explained before searching and leads the empty result', async ({ page }) => {
  await shortlist(page);
  const settings = page.locator('.settings');
  const choices = page.locator('.choices');
  const min = page.getByLabel('最低學分', { exact: true });
  await expect(settings).toContainText('最多共 5.5 學分');
  // The distance to a full load sits with the links that can close it, not above the sections.
  await expect(choices).toContainText('想排 18–21 學分？還差至少 12.5 學分');
  await expect(choices.getByRole('link', { name: '找清大課程' })).toHaveAttribute('href', '/?school=nthu&term=115-1');
  await expect(choices.getByRole('link', { name: '找陽明交大課程' })).toHaveAttribute('href', '/?school=nycu&term=115-1');
  await expect(page.getByRole('button', { name: '設定為 18–21 學分' })).toBeHidden();
  await choices.getByText(/想排 18–21/).click();
  const shortcut = page.getByRole('button', { name: '設定為 18–21 學分' });
  await shortcut.click();
  await expect(min).toHaveAccessibleDescription(/最低 18 學分還差 12.5 學分/);
  await expect(settings.getByRole('link', { name: '補找清大課程' })).toHaveAttribute('href', '/?school=nthu&term=115-1');
  await expect(settings.getByRole('link', { name: '補找陽明交大課程' })).toHaveAttribute('href', '/?school=nycu&term=115-1');
  await expect(page.locator('#generate')).toContainText('最低 18 還差 12.5 學分');
  await min.fill('5');
  await expect(choices).toContainText('想排 18–21 學分？還差至少 12.5 學分');
  await min.fill('12');
  await expect(min).toHaveAccessibleDescription(/最低 12 學分還差 6.5 學分/);
  await min.fill('20');
  await expect(min).toHaveAccessibleDescription(/最低 20 學分還差 14.5 學分/);

  expect((await solve(page)).plans).toHaveLength(0);
  const results = page.locator('#plan-results');
  await expect(results.locator('.note').first()).toContainText('納入的課最多 5.5 學分，比最低 20 還差 14.5 學分');
  await expect(results.locator('.note').first()).toContainText('還沒檢查撞課');
  await expect(results.locator('ul.note')).toBeHidden();
  await results.getByText('其他限制與衝突範例').click();
  await expect(results.locator('ul.note')).toBeVisible();
  await results.getByRole('button', { name: /最低改為 .* 學分並重排/ }).click();
  await expect(results.locator('#plan-detail')).toBeVisible();
});

test('a partial list offers a higher minimum without claiming the returned plans are the maximum', async ({ page }) => {
  const offerings = (await (await page.request.get(API + '/api/courses?school=nthu&term=115-1')).json() as Offering[])
    .filter((o) => o.credits && o.schedule?.length);
  const picked = offerings.filter((o, i) => offerings.findIndex((x) => x.courseCode === o.courseCode) === i).slice(0, 2);
  await page.context().addCookies([{ name: 'uc_shortlist', value: picked.map((o) => o.id).join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist/plan', { waitUntil: 'networkidle' });
  const [a, b] = picked;
  const slot = { day: 1, start: 490, end: 540, campus: null, weeks: [1], dates: ['2026-09-07'] };
  const single = { offeringIds: [a.id], credits: 2, score: 88, uncertain: false, explanations: [] };
  const result: PlanResponse = {
    complete: false, examined: 250000, reasons: [],
    candidates: [a, b].map((o) => ({ id: o.id, school: o.school, courseCode: o.courseCode, slots: [slot], uncertain: false, partialDates: false, warnings: [] })),
    plans: [single, { ...single, offeringIds: [b.id], credits: 3, uncertain: true }]
  };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: result }));
  await openMore(page);
  await page.getByLabel('希望避開早八').check();
  await solve(page);
  const decide = page.locator('.decide');
  await expect(decide).toContainText('這 2 份中，方案 2 學分最高：3 學分。');
  await page.getByRole('button', { name: /^方案 1/ }).click();
  await expect(decide).toContainText('方案 2 學分最高：3 學分 · 1 班 · 時間待確認');
  await expect(decide).toContainText('比方案 1 多 1 學分。');
  await expect(page.locator('.method')).toContainText('有早八的日子再扣 10 分');
  await expect(page.getByRole('button', { name: /^方案 2/ })).toContainText('待確認');
  await expect(decide).toContainText('還可以搜尋超過 3 學分的組合');
  await expect(decide).not.toContainText('已全部列出');
  const sent = page.waitForRequest('**/shortlist/plan/solve');
  await decide.getByRole('button', { name: '找超過 3 學分的方案' }).click();
  expect((await sent).postDataJSON()).toMatchObject({ minCredits: 3.01, maxCredits: 21, avoidEarly: true });
});

test('searching for more credits never skips a fractional total', async ({ page }) => {
  const offerings = await shortlist(page);
  const { id, school, courseCode } = offerings.find((o) => o.term === '115-1' && o.credits)!;
  const totals = [1.15, 3, 3.5, 3.51, 4];
  const bodies: Record<string, unknown>[] = [];
  // Each search returns only the lowest total in range, as one cut short may.
  await page.route('**/shortlist/plan/solve', (route) => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    const credits = totals.find((n) => n >= body.minCredits && n <= body.maxCredits)!;
    const json: PlanResponse = {
      complete: false, examined: 250000, reasons: [],
      candidates: [{ id, school, courseCode, slots: [], uncertain: true, partialDates: false, warnings: [] }],
      plans: [{ offeringIds: [id], credits, score: 100, uncertain: true, explanations: [] }]
    };
    return route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json });
  });
  await page.getByLabel('最高學分').fill('4');
  await solve(page);
  const decide = page.locator('.decide');
  const minimums = [1.16, 3.01, 3.51, 3.52];
  for (const [i, min] of minimums.entries()) {
    await expect(page.locator('#plan-detail')).toContainText(`方案 1 · ${totals[i]} 學分`);
    const search = decide.getByRole('button', { name: `找超過 ${totals[i]} 學分的方案`, exact: true });
    await expect(search).toHaveAccessibleDescription(new RegExp(`最低學分改為 ${min} 並重排`));
    await expect(decide.locator('.sr-only')).toHaveCSS('clip-path', 'inset(50%)');
    await search.click();
    await expect(page.getByLabel('最低學分', { exact: true })).toHaveValue(String(min));
  }
  await expect(page.locator('#plan-detail')).toContainText('方案 1 · 4 學分');
  await expect(decide).toContainText('目前條件下沒有學分更高的組合');
  await expect(decide.getByRole('button')).toHaveCount(0);
  // Only the minimum changes between searches.
  expect(bodies).toEqual([0, ...minimums].map((minCredits) => ({ ...bodies[0], minCredits })));
});

test('an outage names the data that cannot be read and offers a retry', async ({ page }) => {
  await page.context().addCookies([{ name: 'uc_shortlist', value: '1.2', domain: '127.0.0.1', path: '/' }]);
  await page.goto(`${DOWN}/shortlist/plan`);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('暫時無法讀取候選班次資料');
  await expect(alert).toContainText('已讀到清單中的 2 個班次編號，但讀不到課名、學分與上課時間');
  await expect(alert).toContainText('兩校最新匯入學期也暫時查不到');
  await expect(page.getByRole('link', { name: '再試一次' })).toHaveAttribute('href', '/shortlist/plan');
  await expect(page.getByRole('link', { name: /候選清單/ }).first()).toBeVisible();
  await expect(page.getByText('請核對候選班次的學期')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '產生課表' })).toHaveCount(0);
});

test('an outage still shows the saved sections this browser has read, without offering to plan them', async ({ page }) => {
  const item = { id: '1', title: '線性代數', school: 'nthu', schoolName: '國立清華大學', term: '115-1', classCode: '01', courseCode: 'DEMO201', instructors: ['王示範'],
    schedule: ['週二 第 3、4 節'], sourceUrl: null, isDemo: true };
  await page.addInitScript((value) => localStorage.setItem('uc:offline:shortlist', value), JSON.stringify({ savedAt: '2026-12-23T04:48:00Z', label: '候選清單', items: [item] }));
  await page.context().addCookies([{ name: 'uc_shortlist', value: '1.2', domain: '127.0.0.1', path: '/' }]);
  await page.goto(`${DOWN}/shortlist/plan`);
  const kept = page.getByRole('region', { name: '上次讀到的班次摘要（1／2 班）' });
  await expect(kept).toContainText('不能排課或匯出');
  await expect(kept).toContainText('週二 第 3、4 節');
  await expect(kept).toContainText('12/23 12:48');
  await expect(page.getByRole('button', { name: '產生課表' })).toHaveCount(0);
});

test('a planner outage keeps the comparison term on retry', async ({ page }) => {
  await shortlist(page);
  await page.getByLabel('排課學期').selectOption('114-2');
  await page.goto(`${DOWN}/shortlist/plan?term=115-1`);
  const retry = page.getByRole('link', { name: '再試一次' });
  await expect(retry).toHaveAttribute('href', '/shortlist/plan?term=115-1');
  await page.goto((await retry.getAttribute('href'))!, { waitUntil: 'networkidle' });
  await expect(page.getByLabel('排課學期')).toHaveValue('115-1');
});

test('retry after a failed automatic recalculation recovers the selected schedule', async ({ page }) => {
  await shortlist(page);
  await solve(page);
  const second = page.getByRole('button', { name: /^方案 2/ });
  await second.click();
  await page.route('**/shortlist/plan/solve', (route) => route.abort(), { times: 2 });
  await page.reload();
  const retry = page.getByRole('button', { name: '再試一次' });
  await retry.click();
  await expect(page.getByRole('alert')).toContainText('無法連線');
  await page.reload();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await page.route('**/shortlist/plan/solve', (route) =>
    route.fulfill({ status: 429, json: { message: '忙碌中' } }), { times: 1 });
  await page.reload();
  await retry.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#plan-results')).toBeFocused();
});

test('anonymous planning restores conditions and the selected schedule, and exports Taipei dates', async ({ page }) => {
  const offerings = await shortlist(page);
  // With sections to plan, the terms that can be added are listed where sections are added.
  await expect(page.locator('.choices .latest')).toContainText(/本站最新匯入學期.*尚未匯入的學期暫時無法排課/s);
  await expect(page.getByRole('link', { name: '清大 115-1', exact: true })).toHaveAttribute('href', '/?school=nthu&term=115-1');
  await expect(page.getByRole('link', { name: '陽明交大 115-1', exact: true })).toHaveAttribute('href', '/?school=nycu&term=115-1');
  await page.getByText(/想排 18–21/).click();
  await page.getByRole('button', { name: '設定為 18–21 學分' }).click();
  await expect(page.getByLabel('最低學分')).toBeFocused();
  await expect(page.getByLabel('最低學分')).toHaveValue('18');
  await expect(page.getByLabel('最高學分')).toHaveValue('21');
  const id = offerings.find((o) => o.term === '115-1' && o.courseCode === 'DEMO201')!.id;
  await page.getByLabel('最低學分').fill('3');
  await openMore(page);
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
  await expect(second).toContainText(/\d 天/);
  await expect(page.locator('.plans li').nth(1).locator('.when')).toContainText('週');
  await second.click();
  const refresh = page.waitForResponse('**/shortlist/plan/solve');
  await page.reload();
  await refresh;
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('link', { name: /查看排課結果/ })).toHaveAttribute('href', '#plan-results');
  await page.locator('.method > summary').click();
  await expect(page.getByRole('heading', { name: /核對方案 2 的/ })).toBeVisible();
  await expect(page.locator('.roster').getByText('必留')).toBeVisible();
  await expect(page.getByLabel('跨校緩衝（分鐘）')).toHaveValue('45');
  await expect(page.getByLabel('希望避開早八')).toBeChecked();
  await expect(page.getByRole('button', { name: '週五全空' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('checkbox', { name: /^必留 線性代數/ })).toBeChecked();
  await expect(page.locator('#plan-results')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const requested = page.locator('#export').getByRole('status');
  await expect(requested).toHaveText('');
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

  // The status names the plan that was requested, never the one opened afterwards.
  await expect(requested).toHaveText(`已要求下載方案 2，共 ${events.length} 筆。請到瀏覽器的下載項目確認檔案，再自行匯入行事曆。`);
  const firstPlan = page.getByRole('button', { name: /^方案 1/ });
  await showSingles(page);
  await firstPlan.click();
  await expect(requested).toHaveText('');
  await second.click();
  await expect(requested).toHaveText('');
  await firstPlan.click();
  const another = page.waitForEvent('download');
  await page.getByRole('button', { name: /下載 ICS/ }).click();
  expect((await another).suggestedFilename()).toMatch(/115-1-1\.ics$/);
  const count = (await readFile(await (await another).path(), 'utf-8')).match(/BEGIN:VEVENT/g)!.length;
  await expect(requested).toContainText(`已要求下載方案 1，共 ${count} 筆`);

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
  const offerings = await shortlist(page);
  const term = page.getByLabel('排課學期');
  // Only a term that cannot be exported says so before planning.
  await expect(term).toHaveAccessibleDescription('');
  await term.selectOption('114-2');
  await expect(term).toHaveAccessibleDescription('114-2 僅供試排，無法匯出行事曆。');
  const result = await solve(page);
  expect(result.candidates).toHaveLength(2);
  expect(result.plans.length).toBeGreaterThan(0);
  expect(result.plans.every((plan) => plan.uncertain)).toBe(true);
  await expect(page.locator('.options button').first()).toContainText('待確認');
  await expect(page.locator('#plan-results .note').first()).toContainText('時間待確認，仍可能衝堂。保留時段和通勤緩衝也須自行核對');
  // A class the week cannot show is named right above it.
  const untimed = result.candidates.filter((c) => !c.slots.length && result.plans[0].offeringIds.includes(c.id));
  for (const { id } of untimed) {
    const { title } = offerings.find((o) => o.id === id)!;
    await expect(page.locator('#plan-results .note').first()).toContainText(new RegExp(`課表未列出無已知時段的.*${title}`));
  }
  expect(untimed.length).toBeGreaterThan(0);
  await expect(page.locator('#export')).toContainText('114-2 尚無核實校曆，無法匯出行事曆。目前支援 115-1、115-2');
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
  const first = page.getByRole('button', { name: /^方案 1/ });
  const second = page.getByRole('button', { name: /^方案 2/ });
  await expect(first).toHaveAccessibleName(`方案 1 ${a.credits! + b.credits!} 學分 2 班 2 天`);
  const details = page.locator('.plans li');
  await expect(details.first()).toBeHidden();
  await page.getByText('比較這 2 份的差異與班次').click();
  await expect(details.first()).toBeVisible();
  for (const o of [a, b]) {
    await expect(details.nth(0)).toContainText(o.title);
    await expect(details.nth(0)).toContainText(`班次 ${o.classCode}`);
  }
  await expect(details.nth(1)).toContainText(a.title);
  await expect(details.nth(1)).not.toContainText(b.title);
  await expect(details.nth(1)).toContainText('比方案 1　減 1 班');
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
  await expect(details.nth(0)).toContainText('比方案 2　增 1 班');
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
  await openMore(page);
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
  await openMore(page);
  await page.getByLabel('跨校緩衝（分鐘）').fill('47');
  let sent: string | null = null;
  await page.route('**/shortlist/plan/solve', (route) => {
    sent = route.request().postData();
    return route.fulfill({ status: 429, json: { message: '排課服務忙碌中。' } });
  }, { times: 1 });
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('排課服務忙碌中');
  await expect(page.locator('.failure')).toContainText('上方的班次與條件都還在');
  await expect(page.getByLabel('跨校緩衝（分鐘）')).toHaveValue('47');
  const retried = page.waitForRequest('**/shortlist/plan/solve');
  await page.getByRole('button', { name: '再試一次' }).click();
  expect((await retried).postData()).toBe(sent);
  await expect(page.locator('#result-heading')).toBeVisible();
  await expect(page.locator('#plan-results')).toBeFocused();
});

test('phones keep the generate action in reach without covering focused controls or results', async ({ page }) => {
  test.skip(test.info().project.name !== 'Pixel 7', 'The bar is pinned on phones only.');
  await shortlist(page);
  const bar = page.locator('#generate');
  const generate = page.getByRole('button', { name: '產生課表', exact: true });
  for (const size of ['100%', '150%']) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; scrollTo(0, 0); }, size);
    await expect(generate).toBeInViewport({ ratio: 1 });
    expect((await bar.boundingBox())!.height).toBeLessThan(844 * 0.15);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Tab from the first control to the button. Nothing focused may sit behind the bar.
    await page.getByLabel('排課學期').focus();
    let steps = 0;
    for (; steps < 60; steps++) {
      const state = await page.evaluate(() => {
        const focused = document.activeElement!;
        const bar = document.querySelector('#generate')!;
        if (bar.contains(focused)) return 'bar';
        const covered = focused.getBoundingClientRect().bottom > bar.getBoundingClientRect().top + 1;
        return covered ? `covered: ${focused.getAttribute('aria-label') ?? focused.textContent}` : 'clear';
      });
      if (state === 'bar') break;
      expect(state).toBe('clear');
      await page.keyboard.press('Tab');
    }
    expect(steps).toBeGreaterThan(10);
    expect(steps).toBeLessThan(60);
  }
  await generate.focus();
  const response = page.waitForResponse('**/shortlist/plan/solve');
  await page.keyboard.press('Enter');
  await response;
  await expect(page.locator('#plan-results')).toBeFocused();
  await expect(page.locator('#result-heading')).toBeInViewport({ ratio: 1 });
  // At the normal text size the week and its first class times are on the first screen.
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; document.querySelector('#plan-results')!.scrollIntoView(); });
  await expect(page.locator('.week article strong').first()).toBeInViewport({ ratio: 1 });
  const top = (selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().top);
  expect(await top('.week') - await top('#result-heading')).toBeLessThan(844 / 2);
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
  // The bar stays behind with the form instead of floating over the results.
  const overlap = () => page.evaluate(() => document.querySelector('#generate')!.getBoundingClientRect().bottom
    - document.querySelector('#plan-results')!.getBoundingClientRect().top);
  expect(await overlap()).toBeLessThanOrEqual(0);
  await showSingles(page);
  await page.getByRole('button', { name: /^方案 2/ }).click();
  await expect(page.getByRole('heading', { name: /^方案 2 ·/ })).toBeVisible();
  expect(await overlap()).toBeLessThanOrEqual(0);

  // Very large text leaves the bar in the page and offers the jump link instead.
  await page.setViewportSize({ width: 320, height: 700 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expect(bar).toHaveCSS('position', 'static');
  await page.locator('.jumps').getByRole('link', { name: '產生課表' }).click();
  await expect(generate).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('wide screens keep the generate action on the first screen without covering controls or results', async ({ page }) => {
  test.skip(test.info().project.name !== 'Desktop Chromium', 'Phones have their own bar test.');
  await shortlist(page);
  const bar = page.locator('#generate');
  const generate = page.getByRole('button', { name: '產生課表', exact: true });
  const min = page.getByLabel('最低學分', { exact: true });
  const order = page.locator('#plan-settings').getByRole('radiogroup', { name: '先看哪種方案' });
  const box = async (target: typeof bar) => (await target.boundingBox())!;
  for (const [width, height, size] of [[1280, 720, '100%'], [768, 1024, '100%'], [1280, 800, '150%']] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; scrollTo(0, 0); }, size);
    await expect(bar).toHaveCSS('position', 'sticky');
    await expect(generate).toBeInViewport({ ratio: 1 });
    expect((await box(bar)).height).toBeLessThan(height * 0.15);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (size === '100%') {
      // The minimum decides what is searched for, so it is readable at once and comes before the display order.
      const input = await box(min);
      const action = await box(bar);
      expect(input.y).toBeGreaterThanOrEqual(action.y + action.height);
      expect(input.y + input.height).toBeLessThanOrEqual(height);
    }
    expect((await box(min)).y).toBeLessThan((await box(order)).y);
    // Tab down to the button and back up. Nothing focused may sit behind the bar or the site header.
    await page.getByLabel('排課學期').focus();
    for (const key of ['Tab', 'Shift+Tab']) {
      let steps = 0;
      for (; steps < 60; steps++) {
        const state = await page.evaluate(() => {
          const focused = document.activeElement!;
          const bar = document.querySelector('#generate')!;
          if (bar.contains(focused)) return 'bar';
          if (focused.matches('.term select')) return 'start';
          const { top, bottom } = focused.getBoundingClientRect();
          const covered = top < bar.getBoundingClientRect().bottom - 1 || bottom > innerHeight + 1
            || top < document.querySelector('.site-header')!.getBoundingClientRect().bottom - 1;
          return covered ? `covered: ${focused.getAttribute('aria-label') ?? focused.textContent}` : 'clear';
        });
        if (state === (key === 'Tab' ? 'bar' : 'start')) break;
        if (state !== 'bar' && state !== 'start') expect(state).toBe('clear');
        await page.keyboard.press(key);
      }
      expect(steps).toBeGreaterThan(10);
      expect(steps).toBeLessThan(60);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; scrollTo(0, 0); });
  await solve(page);
  await expect(page.locator('#plan-results')).toBeFocused();
  await expect(page.locator('#result-heading')).toBeInViewport({ ratio: 1 });
  // The clock starts at the earliest class of the week, on whichever day that is.
  await expect(page.locator('.week .hours span').first()).toBeInViewport({ ratio: 1 });
  const tops = await page.locator('.week article').evaluateAll((list) => list.map((el) => el.getBoundingClientRect().top));
  expect(Math.min(...tops)).toBeLessThan(720 - 60);
  const overlap = () => page.evaluate(() => document.querySelector('#generate')!.getBoundingClientRect().bottom
    - document.querySelector('#plan-results')!.getBoundingClientRect().top);
  expect(await overlap()).toBeLessThanOrEqual(0);
  await page.evaluate(() => scrollBy(0, 300));
  expect(await overlap()).toBeLessThanOrEqual(0);

  // Doubled text leaves the bar in the page and offers the jump link instead.
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expect(bar).toHaveCSS('position', 'static');
  await page.locator('.jumps').getByRole('link', { name: '產生課表' }).click();
  await expect(generate).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('every plan names the deductions behind its score and why a single class can lead', async ({ page }) => {
  const offerings = await shortlist(page);
  const [a, b] = offerings.filter((o) => o.term === '115-1');
  const slot = { day: 1, start: 490, end: 540, campus: null, weeks: [1], dates: ['2026-09-07'] };
  const candidate = { uncertain: false, partialDates: false, warnings: [] };
  const plan = { uncertain: false, explanations: [] };
  const result: PlanResponse = {
    complete: true, examined: 4, reasons: [],
    candidates: [
      { ...candidate, id: a.id, school: a.school, courseCode: a.courseCode, slots: [slot, { ...slot, start: 550, end: 600 }] },
      { ...candidate, id: b.id, school: b.school, courseCode: b.courseCode, slots: [{ ...slot, day: 2, start: 610, end: 660 }] }
    ],
    plans: [
      { ...plan, offeringIds: [b.id], credits: 2, score: 98 },
      { ...plan, offeringIds: [a.id], credits: 3, score: 88 },
      { ...plan, offeringIds: [a.id, b.id], credits: 5, score: 86 }
    ]
  };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: result }));
  await openMore(page);
  await page.getByLabel('希望避開早八').check();
  await solve(page);
  const why = page.locator('#plan-results .why');
  await page.getByRole('button', { name: /^方案 1/ }).click();
  await expect(why).toHaveText('方案 1：扣 2 分：上課 1 天 × 2 分。學分不加分，最低 0 學分時單班也會列入。');
  // Two early periods on one day count once, as in the solver.
  await page.getByRole('button', { name: /^方案 2/ }).click();
  await expect(why).toContainText('扣 12 分：上課 1 天 × 2 分，早八 1 天 × 10 分。');
  await page.getByRole('button', { name: /^方案 3/ }).click();
  await expect(why).toHaveText('方案 3：扣 14 分：上課 2 天 × 2 分，早八 1 天 × 10 分。學分不加分。');
  await expect(page.locator('.options button')).toHaveCount(3);

  // Without the early preference those mornings cost nothing. A total that does not add up is never itemized.
  await page.getByLabel('希望避開早八').uncheck();
  result.plans = [{ ...plan, offeringIds: [a.id], credits: 3, score: 98 }, { ...plan, offeringIds: [b.id], credits: 2, score: 91 }];
  await solve(page);
  await expect(why).toContainText('扣 2 分：上課 1 天 × 2 分。');
  await page.getByRole('button', { name: /^方案 2/ }).click();
  await expect(why).toContainText('共扣 9 分。');
});

test('viewing higher credits first rearranges only the returned plans and survives a reload', async ({ page }) => {
  const offerings = await shortlist(page);
  const [a, b, c] = offerings.filter((o) => o.term === '115-1');
  const slot = { day: 1, start: 610, end: 660, campus: null, location: null, weeks: [1], dates: ['2026-09-07'] };
  const candidate = { uncertain: false, partialDates: false, warnings: [] };
  const plan = { uncertain: false, explanations: [] };
  const result: PlanResponse = {
    complete: true, examined: 9, reasons: [],
    candidates: [a, b, c].map((o, i) => ({ ...candidate, id: o.id, school: o.school, courseCode: o.courseCode, slots: [{ ...slot, day: i + 1 }] })),
    plans: [
      { ...plan, offeringIds: [a.id], credits: 2, score: 98 },
      { ...plan, offeringIds: [a.id, b.id], credits: 6, score: 96 },
      { ...plan, offeringIds: [b.id], credits: 3, score: 95 },
      { ...plan, offeringIds: [b.id, c.id], credits: 6, score: 94 }
    ]
  };
  const bodies: Record<string, unknown>[] = [];
  await page.route('**/shortlist/plan/solve', (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: result });
  });
  const cards = page.locator('.options button');
  const names = () => cards.evaluateAll((list) => list.map((card) => card.textContent?.match(/^方案 \d+/)?.[0]));
  // One-section plans wait in a list of their own. Each list is in number order.
  const ranked = ['方案 2', '方案 4', '方案 1', '方案 3'];
  const card = (n: number) => page.getByRole('button', { name: new RegExp(`^方案 ${n}`) });
  const setting = page.locator('#plan-settings').getByRole('radiogroup', { name: '先看哪種方案' });
  const shown = page.locator('#plan-results').getByRole('radiogroup', { name: '先看哪種方案' });

  // The ordering choice is available even while other conditions are closed.
  if (test.info().project.name === 'Desktop Chromium') await expect(setting).toBeInViewport();
  // The fullest timetable opens first by default; the shortest week is one key away, and says what it means.
  await expect(page.locator('#generate')).toContainText('高學分優先');
  await expect(setting).toBeVisible();
  await expect(setting.getByLabel('高學分優先')).toBeChecked();
  await expect(setting).toHaveAccessibleDescription(/決定先打開哪一份.*方案編號、分數與匯出都不變/);
  await setting.getByLabel('高學分優先').focus();
  await page.keyboard.press('ArrowRight');
  await expect(setting.getByLabel('天數越少越前面')).toBeChecked();
  await expect(page.locator('#generate')).toContainText('天數少優先');
  await expect(page.getByLabel('最低學分', { exact: true })).toHaveAccessibleDescription(/單班也可能排第一/);
  await page.keyboard.press('ArrowLeft');
  await expect(setting.getByLabel('高學分優先')).toBeChecked();
  await expect(page.locator('#generate')).toContainText('高學分優先');
  await solve(page);
  expect(Object.keys(bodies[0]).sort()).toEqual(
    ['avoidEarly', 'maxCredits', 'minCredits', 'offeringIds', 'requiredIds', 'travelMinutes', 'unavailable']);
  expect(bodies[0]).toMatchObject({ minCredits: 0, maxCredits: 21 });
  // The preference opens the fullest one instead of moving it.
  expect(await names()).toEqual(ranked);
  await expect(card(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(card(2)).toContainText('週一、二');
  await expect(card(4)).toContainText('週二、三');
  await page.getByText('比較這 4 份的差異與班次').click();
  await expect(shown).toHaveAccessibleDescription(/沒有重新搜尋/);

  // Any plan can be opened, and its number names the exported file.
  const fourth = page.getByRole('button', { name: /^方案 4/ });
  await fourth.focus();
  await page.keyboard.press('Enter');
  await expect(fourth).toHaveAttribute('aria-pressed', 'true');
  await expect(fourth).toBeFocused();
  // Tab and Space move between plans too, and both lists share one order.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Space');
  await expect(card(2)).toHaveAttribute('aria-pressed', 'true');
  await fourth.click();
  expect(await page.locator('.plans li > strong').allTextContents()).toEqual(['方案 1', '方案 2', '方案 3', '方案 4 · 目前顯示']);
  await shown.getByLabel('天數越少越前面').check();
  expect(await names()).toEqual(ranked);
  await expect(card(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(setting.getByLabel('天數越少越前面')).toBeChecked();
  await shown.getByLabel('高學分優先').check();
  await expect(card(2)).toHaveAttribute('aria-pressed', 'true');
  await fourth.click();
  await expect(page.getByRole('heading', { name: /方案 4 · 6 學分 · 2 班 · 2 天上課/ })).toBeVisible();
  await expect(page.locator('.plans li.current')).toContainText('天數評分 94 分');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: /下載 ICS/ }).click();
  expect((await downloading).suggestedFilename()).toBe('UniCourse-115-1-4.ics');
  expect(bodies).toHaveLength(1);

  await page.reload();
  await expect(fourth).toHaveAttribute('aria-pressed', 'true');
  await expect(setting.getByLabel('高學分優先')).toBeChecked();
  expect(await names()).toEqual(ranked);
  expect(bodies[1]).toEqual(bodies[0]);

  // No plans: the preference has nothing to arrange.
  result.plans = [];
  await solve(page);
  await expect(page.getByRole('heading', { name: '找不到符合條件的課表' })).toBeVisible();
  await expect(shown).toHaveCount(0);
  await page.getByRole('button', { name: '重設條件' }).click();
  await expect(setting.getByLabel('高學分優先')).toBeChecked();
});

test('sections left out of planning are listed with their course and reason', async ({ page }) => {
  const [own] = await (await page.request.get(API + '/api/courses?school=nthu&term=115-1')).json() as Offering[];
  const [other] = await (await page.request.get(API + '/api/courses?school=ntnu')).json() as Offering[];
  const missing = '999999999999';
  const save = (ids: string[]) => page.context().addCookies([{
    name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/'
  }]);
  await save([own.id, other.id, missing]);
  await page.goto('/shortlist/plan', { waitUntil: 'networkidle' });
  const summary = page.getByText('另有 2 班未納入排課，查看課程與原因');
  await expect(page.locator('.skipped-list')).toBeHidden();
  await summary.focus();
  await page.keyboard.press('Enter');
  const rows = page.locator('.skipped-list li');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(other.courseCode);
  await expect(rows.nth(0)).toContainText('目前只支援清大與陽明交大');
  await expect(rows.nth(0).getByRole('link', { name: other.title })).toHaveAttribute('href', `/courses/${other.id}`);
  await expect(rows.nth(1)).toContainText(missing);
  await expect(rows.nth(1)).toContainText('找不到班次資料');

  await save([other.id, missing]);
  await page.goto('/shortlist/plan');
  await expect(page.getByText('目前候選的 2 班都無法排課')).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toBeVisible();
});

test('a failed manual recalculation keeps the selected schedule on retry', async ({ page }) => {
  await shortlist(page);
  await solve(page);
  const second = page.getByRole('button', { name: /^方案 2/ });
  await second.click();
  await page.route('**/shortlist/plan/solve', (route) => route.abort(), { times: 1 });
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  await page.getByRole('button', { name: '再試一次' }).click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
});

/** Open the planner with two real sections and a fixed answer from the solver. */
async function openPair(page: Page, plans: (ids: string[]) => PlanResponse['plans']) {
  const offerings = (await (await page.request.get(API + '/api/courses?school=nthu&term=115-1')).json() as Offering[]).filter((o) => o.credits);
  const a = offerings[0];
  const b = offerings.find((o) => o.courseCode !== a.courseCode)!;
  await page.context().addCookies([{ name: 'uc_shortlist', value: [a.id, b.id].join('.'), domain: '127.0.0.1', path: '/' }]);
  // Both meet at the same time, so no plan can hold the two of them.
  const slots = [{ day: 1, start: 610, end: 660, campus: null, location: null, weeks: [1], dates: ['2026-09-07'] }];
  const json: PlanResponse = {
    complete: true, examined: 3, reasons: [], plans: plans([a.id, b.id]),
    candidates: [a, b].map(({ id, school, courseCode }) => ({ id, school, courseCode, slots, uncertain: false, partialDates: false, warnings: [] }))
  };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json }));
  await page.goto('/shortlist/plan', { waitUntil: 'networkidle' });
  await expect(page.getByLabel('排課學期')).toBeEnabled();
  await openSections(page);
  return [a, b];
}

test('phones lead with the term, credits and sections, and fold the other conditions into a summary', async ({ page }) => {
  test.skip(test.info().project.name !== 'Pixel 7', 'Wide screens show every condition beside the sections.');
  await page.setViewportSize({ width: 390, height: 844 });
  await openPair(page, (ids) => ids.map((id) => ({ offeringIds: [id], credits: 3, score: 98, uncertain: false, explanations: [] })));
  await expect(more(page)).not.toHaveAttribute('open');
  await expect(more(page).locator('.active')).toHaveText('跨校緩衝 30 分鐘 · 未設不可上課時段');
  await expect(page.getByLabel('跨校緩衝（分鐘）')).toBeHidden();
  // The three things to decide share the first screen, clear of the pinned bar.
  const bar = (await page.locator('#generate').boundingBox())!;
  for (const control of [page.getByLabel('排課學期'), page.getByLabel('最低學分', { exact: true }), page.locator('.choices .course a').first()]) {
    const box = (await control.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
  }
  const top = (selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().top + scrollY);
  expect(await top('.settings')).toBeLessThan(await top('.choices'));
  expect(await top('.choices')).toBeLessThan(await top('.more'));
  await expect(page.locator('#plan-settings')).not.toContainText('行事曆');
  await solve(page);
  // It was about 2270px with two sections before the conditions were folded.
  expect(await top('#plan-results')).toBeLessThan(1800);
  await expect(page.locator('#export')).toContainText('只匯出已核實的上課日期');
  await expect(page.locator('.method')).toContainText('核對方案 1 的 1 個班次');
});

test('two sections that clash are offered as a trial, and the bar links make no claim about direction', async ({ page }) => {
  const [a, b] = await openPair(page, () => []);
  const total = Math.round((a.credits! + b.credits!) * 100) / 100;
  await expect(page.getByText('多修幾門')).toHaveCount(0);
  await expect(page.locator('.settings')).toContainText(`最多共 ${total} 學分，還沒檢查撞課`);
  const bar = page.locator('#generate');
  await expect(bar.getByRole('link', { name: '調整學分 0–21', exact: true })).toHaveAttribute('href', '#min-credits');
  await expect(page.locator('#plan-settings').getByLabel('高學分優先')).toBeChecked();
  await expect(page.getByLabel('最低學分', { exact: true })).toHaveValue('0');
  await page.getByRole('button', { name: `至少兩班 · 試排至少 ${total} 學分`, exact: true }).click();
  await expect(page.getByLabel('最低學分', { exact: true })).toHaveValue(String(total));
  await expect(bar).not.toContainText(/[↑↓]/);
  await page.getByLabel('最低學分', { exact: true }).fill('60');
  await expect(bar.getByRole('link', { name: '修正學分範圍', exact: true })).toBeVisible();
  await expect(bar).not.toContainText(/[↑↓]/);
});

test('folded conditions stay named, reopen when restored, and open for errors and links', async ({ page }) => {
  await openPair(page, () => []);
  const travel = page.getByLabel('跨校緩衝（分鐘）');
  const active = more(page).locator('.active');
  await openMore(page);
  await travel.fill('45');
  await page.getByLabel('希望避開早八').check();
  await page.getByRole('button', { name: '週五全空' }).click();
  await page.getByRole('button', { name: '週三下午保留' }).click();
  await closeMore(page);
  await expect(travel).toBeHidden();
  await expect(active).toHaveText('盡量避開早八 · 跨校緩衝 45 分鐘 · 不可上課 週三 12:00–18:00、週五全天');

  // Conditions set earlier come back in the open, on phones too.
  await page.reload({ waitUntil: 'networkidle' });
  await expect(more(page)).toHaveAttribute('open');
  await expect(travel).toBeVisible();
  await expect(travel).toHaveValue('45');

  // An unusable value in the closed panel is named, and submitting leads to it.
  await travel.clear();
  await closeMore(page);
  await expect(active).toContainText('跨校緩衝須填 0–240 分鐘');
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  await expect(travel).toBeVisible();
  await expect(travel).toBeFocused();
  await travel.fill('45');

  // The suggestions under an empty result reach into the closed panel.
  await solve(page);
  for (const [name, target] of [['檢查跨校緩衝', '#travel'], ['調整保留時段', '#blocks']]) {
    await closeMore(page);
    await page.locator('#plan-results').getByRole('link', { name }).click();
    await expect(page.locator(target)).toBeVisible();
    await expect(page.locator(target)).toBeInViewport();
  }
  await page.getByRole('button', { name: '重設條件' }).click();
  await expect(active).toHaveText('跨校緩衝 30 分鐘 · 未設不可上課時段');
});

test('edited conditions keep the previous timetable read-only and restore its exact selection', async ({ page }) => {
  await shortlist(page);
  await solve(page);
  const second = page.getByRole('button', { name: /^方案 2/ });
  await second.click();
  const title = await page.locator('#plan-detail').innerText();
  const minimum = page.getByLabel('最低學分', { exact: true });
  await minimum.fill('22');
  await expect(page.getByText('最低學分不能超過最高學分。')).toBeVisible();
  await expect(page.locator('#plan-results')).toContainText('上次結果');
  await expect(page.locator('#plan-detail')).toHaveText(title);
  await expect(page.locator('#schedule')).toBeVisible();
  await expect(page.getByRole('button', { name: '下載 ICS' })).toHaveCount(0);
  const include = page.getByRole('checkbox', { name: /^納入 / }).first();
  await include.uncheck();
  await page.getByRole('button', { name: '還原上次條件' }).click();
  await expect(include).toBeChecked();
  await expect(minimum).toHaveValue('0');
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#plan-results')).toBeFocused();
  await expect(page.locator('#export')).toBeVisible();
  await minimum.fill('1');
  await page.route('**/shortlist/plan/solve', (route) => route.abort(), { times: 1 });
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  await expect(page.locator('#plan-results')).toContainText('無法連線');
  await expect(page.locator('#previous-results #plan-detail')).toHaveText(title);
  await expect(page.getByRole('link', { name: /回到方案選擇/ })).toHaveAttribute('href', '#previous-results');
  await expect(page.locator('#export')).toHaveCount(0);
  await page.getByRole('button', { name: '再試一次' }).click();
  await expect(page.locator('#plan-results #export')).toBeVisible();
  await expect(page.getByRole('button', { name: '還原上次條件' })).toHaveCount(0);
});

test('previous results do not cross terms or survive a reload with unsolved changes', async ({ page }) => {
  await shortlist(page);
  await solve(page);
  await page.getByLabel('最低學分', { exact: true }).fill('2');
  await expect(page.locator('#plan-results')).toContainText('上次結果');
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByLabel('最低學分', { exact: true })).toHaveValue('2');
  await expect(page.locator('#plan-results')).toHaveCount(0);
  await solve(page);
  await page.getByLabel('最低學分', { exact: true }).fill('1');
  await page.getByLabel('排課學期').selectOption('114-2');
  await expect(page.locator('#plan-results, #previous-results')).toHaveCount(0);
});

test('an empty recalculation can restore the last feasible timetable and selection', async ({ page }) => {
  await shortlist(page);
  await solve(page);
  await page.getByRole('button', { name: /^方案 2/ }).click();
  const title = await page.locator('#plan-detail').innerText();
  const min = page.getByLabel('最低學分', { exact: true });
  for (const limit of ['12', '20']) {
    await min.fill(limit);
    expect((await solve(page)).plans).toHaveLength(0);
    await expect(page.locator('#plan-results')).toContainText('找不到符合條件的課表');
    await expect(page.locator('#export')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '還原上次條件' })).toBeVisible();
  }
  await page.getByRole('button', { name: '還原上次條件' }).click();
  await expect(min).toHaveValue('0');
  await expect(page.locator('#plan-detail')).toHaveText(title);
  await expect(page.locator('#plan-results')).toBeFocused();
  await expect(page.locator('#export')).toBeVisible();
  await min.fill('20');
  await solve(page);
  await page.getByRole('button', { name: '重設條件' }).click();
  await expect(page.getByRole('button', { name: '還原上次條件' })).toHaveCount(0);
  await expect(page.locator('#plan-results')).toHaveCount(0);
});

test('the wide timetable gives one time one height on every day, and keeps each class readable', async ({ page }) => {
  const [a, b] = (await shortlist(page)).filter((o) => o.term === '115-1');
  await page.setViewportSize({ width: 1280, height: 900 });
  const slot = { campus: null, location: '示範館 101', weeks: [], dates: ['2026-09-07'] };
  const candidate = { uncertain: false, partialDates: false, warnings: [] };
  const result: PlanResponse = {
    complete: true, examined: 3, reasons: [],
    candidates: [
      { ...candidate, id: a.id, school: a.school, courseCode: a.courseCode, slots: [
        { ...slot, day: 1, start: 610, end: 660 }, { ...slot, day: 1, start: 670, end: 720 }, { ...slot, day: 3, start: 930, end: 980 }] },
      // Odd and even weeks may hold two classes at one time: side by side, never on top of each other.
      { ...candidate, id: b.id, school: b.school, courseCode: b.courseCode, slots: [
        { ...slot, day: 3, start: 610, end: 660 }, { ...slot, day: 3, start: 930, end: 980, dates: ['2026-09-16'] }] }
    ],
    plans: [{ offeringIds: [a.id, b.id], credits: 5, score: 96, uncertain: false, explanations: [] }]
  };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: result }));
  await solve(page);
  const day = (n: number) => page.locator('.week section').nth(n).locator('article');
  const box = async (n: number, i: number) => (await day(n).nth(i).boundingBox())!;
  const [monday, morning, left, right] = [await box(0, 0), await box(2, 0), await box(2, 1), await box(2, 2)];
  expect(Math.abs(monday.y - morning.y)).toBeLessThan(1);
  // 10:10–12:00 with its break is 110 minutes against 50, and 15:30 is 320 minutes below 10:10.
  expect(monday.height / morning.height).toBeCloseTo(110 / 50, 1);
  expect((left.y - morning.y) / morning.height).toBeCloseTo(320 / 50, 1);
  expect(Math.abs(left.y - right.y)).toBeLessThan(1);
  expect(left.x + left.width).toBeLessThanOrEqual(right.x + 1);
  await expect(day(0).first().locator('strong')).toHaveText(['10:10–11:00', '11:10–12:00']);
  await expect(page.locator('.week .hours span').first()).toHaveText('10:00');
  // Every line inside a block stays inside it.
  for (const article of await page.locator('.week article').all()) {
    expect(await article.evaluate((node) => [...node.children].filter((child) => !child.matches('.rest'))
      .every((child) => child.getBoundingClientRect().bottom <= node.getBoundingClientRect().bottom + 1))).toBe(true);
  }
  // Narrow screens keep the day-by-day list.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.week .hours')).toBeHidden();
  await expect(day(0).first()).toHaveCSS('position', 'static');
});

test('a phone starts from a one-line list and links into it open it', async ({ page }) => {
  const [a] = await shortlist(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'networkidle' });
  const include = page.getByRole('checkbox', { name: new RegExp(`^納入 ${a.title}`) }).first();
  await expect(page.locator('.sections')).not.toHaveAttribute('open');
  await expect(page.locator('.choices')).toContainText(/納入 (\d+) \/ \1 班/);
  await openSections(page);
  await include.uncheck();
  // A choice made there stays in view on the next visit.
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.locator('.sections')).toHaveAttribute('open');
  await expect(include).not.toBeChecked();
});

test('courses sharing a name at one school all count, and only the other school repeats them', async ({ page }) => {
  await page.goto('/');
  const order = await page.evaluate(async (path) => {
    const { arrange } = await import(path);
    const course = (id: string, school: string, credits: number) => ({ id, school, title: '專題研究', credits });
    const offerings = [course('1', 'nthu', 3), course('2', 'nthu', 3), course('3', 'nycu', 1), course('4', 'nycu', 3)];
    const plan = (credits: number, ...offeringIds: string[]) => ({ offeringIds, credits, score: 90, uncertain: false, explanations: [] });
    return [
      // 7 credits hold 6 distinct ones, as many as the 6-credit plan, which repeats nothing.
      arrange([plan(7, '1', '2', '3'), plan(6, '1', '2'), plan(3, '1')], 'credits', offerings),
      arrange([plan(3, '1'), plan(6, '1', '4'), plan(6, '1', '2')], 'credits', offerings)
    ];
  }, '/src/routes/shortlist/plan/order.svelte');
  expect(order).toEqual([[1, 0, 2], [2, 0, 1]]);
});

test('a reserved time outside class hours stays on the wide timetable', async ({ page }) => {
  const [a] = (await shortlist(page)).filter((o) => o.term === '115-1');
  await page.setViewportSize({ width: 1280, height: 900 });
  await openMore(page);
  const slot = { day: 1, start: 610, end: 660, campus: null, location: null, weeks: [], dates: ['2026-09-07'] };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: {
    complete: true, examined: 1, reasons: [],
    candidates: [{ id: a.id, school: a.school, courseCode: a.courseCode, uncertain: false, partialDates: false, warnings: [], slots: [slot] }],
    plans: [{ offeringIds: [a.id], credits: 3, score: 98, uncertain: false, explanations: [] }]
  } satisfies PlanResponse }));
  await page.getByText('自訂時段').click();
  const form = page.locator('#blocks');
  await form.getByLabel('開始').fill('19:00');
  await form.getByLabel('結束').fill('21:00');
  await form.getByRole('button', { name: '加入時段' }).click();
  await solve(page);
  const block = page.locator('.week .blocked');
  await expect(block).toContainText('19:00–21:00');
  const [reserved, lesson] = [(await block.boundingBox())!, (await page.locator('.week article').boundingBox())!];
  expect(reserved.height / lesson.height).toBeCloseTo(120 / 50, 1);
  await expect(page.locator('.week .hours span').last()).toHaveText('21:00');
});

test('a changed preference opens its plan on a kept timetable and after a failed retry', async ({ page }) => {
  let fail = false;
  await openPair(page, ([a, b]) => [
    { offeringIds: [a], credits: 2, score: 98, uncertain: false, explanations: [] },
    { offeringIds: [a, b], credits: 6, score: 90, uncertain: false, explanations: [] }
  ]);
  await page.route('**/shortlist/plan/solve', (route) => fail
    ? route.fulfill({ status: 503, json: { code: 'unavailable', message: '暫時無法使用' } }) : route.fallback());
  await solve(page);
  const opened = page.locator('#plan-detail');
  await expect(opened).toContainText('方案 2 ·');
  // The conditions changed, so this is the previous timetable: its preference still works.
  await page.getByLabel('最低學分', { exact: true }).fill('1');
  await expect(page.getByText('這是上次條件的課表')).toBeVisible();
  await page.locator('#plan-compare > summary').click();
  await page.locator('#plan-results').getByLabel('天數越少越前面').check();
  await expect(opened).toContainText('方案 1 ·');
  await page.getByRole('button', { name: '還原上次條件' }).click();
  await expect(opened).toContainText('方案 1 ·');
  // A failed refresh remembers the open plan, until another preference is chosen.
  await page.locator('#plan-settings').getByLabel('高學分優先').check();
  await expect(opened).toContainText('方案 2 ·');
  fail = true;
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('暫時無法使用');
  await page.locator('#plan-settings').getByLabel('天數越少越前面').check();
  fail = false;
  await page.getByRole('button', { name: '再試一次' }).click();
  await expect(opened).toContainText('方案 1 ·');
  // After a failure and a new preference, a reload still brings the timetable back.
  fail = true;
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('暫時無法使用');
  await page.locator('#plan-settings').getByLabel('高學分優先').check();
  fail = false;
  await page.reload({ waitUntil: 'networkidle' });
  await expect(opened).toContainText('方案 2 ·');
});

test('several short gaps in one place never cover the time of the next class', async ({ page }) => {
  const [a, b] = await openPair(page, () => []);
  await page.setViewportSize({ width: 1280, height: 900 });
  const slot = { day: 1, campus: null, location: null, weeks: [] };
  const candidate = { uncertain: false, partialDates: false, warnings: [] };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: {
    complete: true, examined: 1, reasons: [],
    candidates: [
      { ...candidate, id: a.id, school: a.school, courseCode: a.courseCode, slots: [
        { ...slot, start: 480, end: 600, dates: ['2026-09-07'] }, { ...slot, start: 610, end: 720, dates: ['2026-09-14'] }] },
      { ...candidate, id: b.id, school: b.school, courseCode: b.courseCode, slots: [{ ...slot, start: 730, end: 780, dates: ['2026-09-07', '2026-09-14'] }] }
    ],
    plans: [{ offeringIds: [a.id, b.id], credits: 6, score: 98, uncertain: false, explanations: [] }]
  } satisfies PlanResponse }));
  await solve(page);
  const merged = page.locator('.week .several .merged');
  await expect(merged).toHaveText('間隔 10–130 分鐘');
  await expect(merged).toBeVisible();
  const time = (await page.locator('.week article').last().locator('strong').boundingBox())!;
  const pill = (await merged.boundingBox())!;
  const overlap = Math.min(time.x + time.width, pill.x + pill.width) - Math.max(time.x, pill.x);
  expect(overlap <= 0 || pill.y + pill.height <= time.y + 1).toBe(true);
  // Each gap keeps its own times and dates for screen readers, and in the daily list on phones.
  await expect(page.locator('.week .several .interval')).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(merged).toBeHidden();
  await expect(page.locator('.week .several .interval').first()).toContainText('10:00–12:10');
});

test('a gap with no room beside an overlapping class is still told under the wide timetable', async ({ page }) => {
  const [a, b] = await openPair(page, () => []);
  await page.setViewportSize({ width: 1280, height: 900 });
  const slot = { day: 1, campus: null, location: null, weeks: [] };
  const candidate = { uncertain: false, partialDates: false, warnings: [] };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: {
    complete: true, examined: 1, reasons: [],
    candidates: [
      { ...candidate, id: a.id, school: a.school, courseCode: a.courseCode, slots: [
        { ...slot, start: 480, end: 530, dates: ['2026-09-07'] }, { ...slot, start: 720, end: 770, dates: ['2026-09-07'] }] },
      // Another date's class runs through the free time of the 7th.
      { ...candidate, id: b.id, school: b.school, courseCode: b.courseCode, slots: [{ ...slot, start: 540, end: 720, dates: ['2026-09-14'] }] }
    ],
    plans: [{ offeringIds: [a.id, b.id], credits: 6, score: 98, uncertain: false, explanations: [] }]
  } satisfies PlanResponse }));
  await solve(page);
  const listed = page.locator('.beside');
  await expect(listed).toBeVisible();
  await expect(listed).toContainText('週一 間隔 3 小時 10 分鐘（08:50–12:00 · 已確認同日上課 1 天）');
  // The daily list on phones shows it in place.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(listed).toBeHidden();
  await expect(page.locator('.week .interval').filter({ hasText: '3 小時 10 分鐘' })).toBeVisible();
});

test('when every plan repeats a course across schools, the reason compares what they add up to', async ({ page }) => {
  const course = { classCode: null, term: '115-1', active: true, isDemo: true, instructors: [], sourceUrl: 'https://example.test/', importedAt: '2026-09-01T00:00:00Z' };
  const offerings = [
    { ...course, id: '1', sourceId: 'a', school: 'nthu', schoolName: '國立清華大學', courseCode: 'A', title: '物理', credits: 3 },
    { ...course, id: '2', sourceId: 'b', school: 'nycu', schoolName: '國立陽明交通大學', courseCode: 'B', title: '物理', credits: 3 },
    { ...course, id: '3', sourceId: 'c', school: 'nthu', schoolName: '國立清華大學', courseCode: 'C', title: '化學', credits: 3 },
    { ...course, id: '4', sourceId: 'd', school: 'nycu', schoolName: '國立陽明交通大學', courseCode: 'D', title: '化學', credits: 3 }
  ];
  await page.goto('/shortlist/plan', { waitUntil: 'networkidle' });
  await page.evaluate(async ({ svelte, planner, offerings }) => {
    const { mount } = await import(svelte);
    const { default: Planner } = await import(planner);
    mount(Planner, { target: document.querySelector('main'), props: { offerings, terms: ['115-1'], owner: null } });
  }, { svelte: '/@id/svelte', planner: '/src/routes/shortlist/plan/planner.svelte', offerings });
  const plan = { uncertain: false, explanations: [] };
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: {
    complete: true, examined: 1, reasons: [],
    candidates: offerings.map(({ id, school, courseCode }) => ({ id, school, courseCode, uncertain: false, partialDates: false, warnings: [], slots: [] })),
    plans: [{ ...plan, offeringIds: ['1', '2', '3'], credits: 9, score: 98 }, { ...plan, offeringIds: ['1', '2', '3', '4'], credits: 12, score: 96 }]
  } satisfies PlanResponse }));
  await solve(page);
  await expect(page.locator('.decide')).toContainText('方案 2 有 12 學分，但跨校同名課只算一門後，沒有比方案 1 多，所以先打開方案 1。');
});

test('equal credits are not called the highest, and one-section plans can be left out in one action', async ({ page }) => {
  const [a, b] = await openPair(page, (ids) => ids.map((id) => ({ offeringIds: [id], credits: 3, score: 98, uncertain: false, explanations: [] })));
  await solve(page);
  const decide = page.locator('.decide');
  await expect(decide).toContainText('2 份都是 3 學分，差在班次。符合條件的組合已全部列出。');
  await expect(decide).not.toContainText('最高');
  // Every combination is listed, so a higher minimum would only hide some of them.
  await expect(decide.getByRole('button')).toHaveCount(0);
  const total = Math.round((a.credits! + b.credits!) * 100) / 100;
  const slots = [{ day: 1, start: 610, end: 660, campus: null, location: null, weeks: [1], dates: ['2026-09-07'] }];
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: {
    complete: false, examined: 9, reasons: [],
    candidates: [a, b].map(({ id, school, courseCode }) => ({ id, school, courseCode, slots, uncertain: false, partialDates: false, warnings: [] })),
    plans: [[a.id], [a.id, b.id]].map((offeringIds, i) => ({ offeringIds, credits: i ? total : a.credits!, score: 98, uncertain: false, explanations: [] }))
  } satisfies PlanResponse }));
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  await expect(page.locator('.alone > summary')).toHaveText('另外 1 份只排進一班課');
  const sent = page.waitForRequest('**/shortlist/plan/solve');
  await decide.getByRole('button', { name: `只排兩班以上（至少 ${total} 學分）` }).click();
  expect((await sent).postDataJSON()).toMatchObject({ minCredits: total });
});

test('the pinned bar never leaves half a line of the form above the timetable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPair(page, (ids) => ids.map((id) => ({ offeringIds: [id], credits: 3, score: 98, uncertain: false, explanations: [] })));
  await solve(page);
  const [bar, line, results] = await Promise.all(['#generate', '.stored', '#plan-results'].map((selector) => page.locator(selector).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = el.matches('.stored') ? range.getBoundingClientRect() : el.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom };
  })));
  expect(line.bottom).toBeLessThanOrEqual(bar.bottom - 6);
  expect(bar.bottom).toBeLessThan(results.top);
  expect(bar.top).toBeGreaterThanOrEqual(-1);
});

test('equal plans are told apart by day only when every day is known', async ({ page }) => {
  const [a, b] = await openPair(page, () => []);
  const slot = { start: 610, end: 660, campus: null, location: null, weeks: [1], dates: ['2026-09-07'] };
  const answer = (second: object[], uncertain: boolean): PlanResponse => ({
    complete: true, examined: 3, reasons: [],
    candidates: [[a, [{ ...slot, day: 1 }]], [b, second]].map(([o, slots]) => ({
      id: (o as Offering).id, school: 'nthu', courseCode: (o as Offering).courseCode, slots, uncertain: o === b && uncertain, partialDates: false, warnings: []
    })) as PlanResponse['candidates'],
    plans: [a, b].map((o) => ({ offeringIds: [o.id], credits: 3, score: 98, uncertain: o === b && uncertain, explanations: [] }))
  });
  const decide = page.locator('.decide');
  for (const [json, text] of [
    [answer([{ ...slot, day: 5 }], false), '2 份都是 3 學分，差在上課日。'],
    [answer([], true), '2 份都是 3 學分，差在班次，1 份時間待確認。'],
    [answer([{ ...slot, day: 5 }], true), '2 份都是 3 學分，差在班次，1 份時間待確認。']
  ] as const) {
    await page.unroute('**/shortlist/plan/solve');
    await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json }));
    await solve(page);
    await expect(decide).toContainText(text);
  }
});

test('one-section plans wait behind their count until one is wanted, and keep their numbers', async ({ page }) => {
  await openPair(page, ([a, b]) => [
    { offeringIds: [a], credits: 2, score: 98, uncertain: false, explanations: [] },
    { offeringIds: [a, b], credits: 6, score: 90, uncertain: false, explanations: [] },
    { offeringIds: [b], credits: 4, score: 88, uncertain: false, explanations: [] }
  ]);
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  const shown = page.getByRole('group', { name: '切換方案' }).getByRole('button');
  await expect(shown.locator('.number')).toHaveText(['方案 2']);
  await expect(shown).toContainText('2 班');
  const fold = page.locator('.alone');
  await expect(fold).not.toHaveAttribute('open');
  // The score behind an open plan is explained once, with the method.
  await expect(page.locator('#plan-results .why')).toBeHidden();
  await fold.locator('summary').click();
  const third = fold.getByRole('button', { name: /^方案 3/ });
  await third.click();
  await expect(third).toBeFocused();
  await expect(page.locator('#plan-detail')).toContainText('方案 3 · 4 學分 · 1 班');
  // Going back to the fuller plan leaves the list as the reader left it.
  await shown.click();
  await expect(third).toBeVisible();
  // The preference may lead to one of them: its card is then in view.
  await fold.locator('summary').click();
  await page.locator('#plan-compare > summary').click();
  await page.locator('#plan-results').getByLabel('天數越少越前面').check();
  await expect(fold.getByRole('button', { name: /^方案 1/ })).toBeVisible();
});

test('days are only called the fewest, or stated as a count, when every time is confirmed', async ({ page }) => {
  let days: [number[], number[]] = [[1, 2], [3]];
  let open = [false, true];
  const [a, b] = await openPair(page, () => []);
  await page.route('**/shortlist/plan/solve', (route) => route.fulfill({ headers: { 'cache-control': 'private, no-store' }, json: {
    complete: true, examined: 3, reasons: [],
    candidates: [a, b].map((o, i) => ({ id: o.id, school: 'nthu', courseCode: o.courseCode, uncertain: open[i], partialDates: false, warnings: [],
      slots: days[i].map((day) => ({ day, start: 610, end: 660, campus: null, location: null, weeks: [1], dates: ['2026-09-07'] })) })),
    plans: [a, b].map((o, i) => ({ offeringIds: [o.id], credits: 2 + i, score: 100 - 2 * days[i].length, uncertain: open[i], explanations: [] }))
  } satisfies PlanResponse }));
  const first = page.getByRole('button', { name: /^方案 1/ });
  // A confirmed plan leads an open one with fewer known days.
  await solve(page);
  await expect(first).toContainText('時間已確認');
  await expect(first).not.toContainText('天數最少');
  await expect(page.locator('#plan-detail')).toContainText('已知 1 天上課 · 時間待確認');
  // Nothing known about the first one's days is not zero days.
  [days, open] = [[[], [3]], [true, true]];
  await solve(page);
  await expect(first).not.toContainText(/天數最少|時間已確認/);
  [days, open] = [[[1], [2, 3]], [false, false]];
  await solve(page);
  await expect(first).toContainText('天數最少');
  await expect(page.locator('#plan-detail')).toContainText('2 天上課');
  await expect(page.locator('#plan-detail')).not.toContainText('已知');
});

test('a list cut short says before the plans how it was picked, and leads with finding more credits', async ({ page }) => {
  const [a, b] = await openPair(page, (ids) => [...ids, ...ids, ids[0]].map((id, i) => ({ offeringIds: [id], credits: 1, score: 98 - i, uncertain: false, explanations: [] })));
  expect(a.credits! + b.credits!).toBeGreaterThan(1);
  await solve(page);
  const decide = page.locator('.decide');
  await expect(decide).toContainText('這些課表依天數評分挑出，可能還有學分更高的組合。');
  const find = decide.getByRole('button', { name: '找超過 1 學分的方案' });
  await expect(find).toHaveClass(/primary/);
  expect((await decide.boundingBox())!.y).toBeLessThan((await page.locator('#plan-results .options').first().boundingBox())!.y);
  // Someone who asked for few days is told the same, without being pushed to more credits.
  await page.locator('#plan-settings').getByLabel('天數越少越前面').check();
  await expect(find).not.toHaveClass(/primary/);
});

test('an answer without plans still reaches the top, with no control half under the pinned bar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPair(page, () => []);
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  await expect(page.getByRole('heading', { name: '找不到符合條件的課表' })).toBeVisible();
  await expect.poll(() => page.locator('#plan-results').evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBeLessThan(110);
  const half = await page.locator('#plan-settings :is(input, button, a, select, summary)').evaluateAll((controls) => {
    const bar = document.querySelector('#generate')!;
    const { bottom } = bar.getBoundingClientRect();
    return controls.filter((el) => !bar.contains(el) && el.checkVisibility()).filter((el) => {
      const box = el.getBoundingClientRect();
      return box.top < bottom && box.bottom > bottom;
    }).map((el) => el.getAttribute('aria-label') ?? el.textContent);
  });
  expect(half).toEqual([]);
});
