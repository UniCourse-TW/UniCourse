import { expect, test, type Page } from '@playwright/test';
import { clashSummary, compareWeek, type WeekOffering } from '../src/routes/shortlist/compare/week';
import { API } from './servers';

const section = (school: string, schedule: [number, string[], string?][], term = '115-1'): WeekOffering => ({
  school, term, scheduleText: null, schedule: schedule.map(([day, periods, location]) => ({ day, periods, location: location ?? null }))
}) as WeekOffering;

/** 清大 Tue/Thu, 清大 Mon evening, 清大 114-2 Mon (clock unknown), 陽明交大 with no published time. */
async function journeyIds(page: Page) {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { limit: '50' } });
  const { courses } = (await response.json()) as { courses: { id: string; school: string; term: string; courseCode: string }[] };
  const ids = [['nthu', 'DEMO201', '115-1'], ['nthu', 'DEMO202', '115-1'], ['nthu', 'DEMO201', '114-2'], ['nycu', 'DEMO101', '115-1']]
    .map(([school, code, term]) => courses.find((course) => course.school === school && course.courseCode === code && course.term === term)?.id);
  expect(ids.every(Boolean)).toBe(true);
  return ids as string[];
}
const compareUrl = (ids: string[]) => `/shortlist/compare?ids=${ids.join('.')}`;

test('the week keeps verified and unverified clocks apart on the day they share', () => {
  const { days, unlisted } = compareWeek([
    section('nthu', [[5, ['3']], [3, ['4', '3'], '示範館 101']]),
    section('ntnu', [[3, ['3', '4']]]),
    section('nycu', [[3, ['7', '8']]])
  ], true);
  expect(unlisted).toEqual([]);
  expect(days.map(({ day }) => day)).toEqual([3, 5]);
  expect(days[0].meetings).toEqual([
    { index: 0, main: '10:10–11:00、11:10–12:00', pending: false, periods: ['3', '4'], location: '示範館 101' },
    { index: 1, main: '鐘點未確認', pending: true, periods: ['3', '4'], location: undefined },
    { index: 2, main: '15:30–16:20、16:30–17:20', pending: false, periods: ['7', '8'], location: undefined }
  ]);
  expect(days[0].unverified).toEqual([{ pair: [0, 1], pending: [1] }]);
  expect(days[1].unverified).toEqual([]);
});

test('one period code with two verified clocks is reported as different, never as the same time', () => {
  const noon = [section('nthu', [[2, ['n']]]), section('nycu', [[2, ['n']]])];
  const [day] = compareWeek(noon, true).days;
  expect(day.meetings.map(({ main }) => main)).toEqual(['12:10–13:00', '12:20–13:10']);
  expect(day.overlaps).toEqual([{ pair: [0, 1], time: '12:20–13:00' }]);
  expect(day.shifted).toEqual([{ pair: [0, 1], period: 'n' }]);
  expect(day.unverified).toEqual([]);
  // The same code and clock at both schools needs no note, and terms are never matched with each other.
  expect(compareWeek([section('nthu', [[2, ['3']]]), section('nycu', [[2, ['3']]])], true).days[0].shifted).toEqual([]);
  expect(compareWeek([noon[0], section('nycu', [[2, ['n']]], '115-2')], true).days[0].shifted).toEqual([]);
});

test('sections of one school show both the verified clock and period codes, and unreadable or missing times stay listed', () => {
  const raw = (scheduleText: string | null) => ({ school: 'nthu', term: '115-1', schedule: null, scheduleText }) as WeekOffering;
  const own = compareWeek([section('nthu', [[1, ['a', 'b']], [3, ['3', '4']]]), raw('M3M4 示範館102'), raw('未定'), raw(null)], false);
  expect(own.days.map(({ day, meetings }) => [day, meetings.map(({ index, main, pending }) => [index, main, pending])])).toEqual([
    [1, [[0, '18:30–19:20、19:30–20:20', false], [1, '10:10–11:00、11:10–12:00', false]]],
    [3, [[0, '10:10–11:00、11:10–12:00', false]]]
  ]);
  expect(own.days[1].meetings[0].periods).toEqual(['3', '4']);
  expect(own.unlisted).toEqual([{ index: 2, text: '未定' }, { index: 3, text: null }]);
  expect(compareWeek([raw('週三 第 3 節（隔週）'), section('nycu', [[3, ['3']]])], true).unlisted)
    .toEqual([{ index: 0, text: '週三 第 3 節（隔週）（鐘點未確認）' }]);
});

test('phone times line up by weekday, with every section accounted for', async ({ page }) => {
  const ids = await journeyIds(page);
  for (const width of [360, 390, 700]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
    const schedule = page.locator('#p-schedule');
    await page.locator('.phone details.fold:has(#p-schedule) > summary').click();
    await expect(schedule.locator('.day-name')).toHaveText(['週一', '週二', '週四', '沒有列出星期']);
    const monday = schedule.locator('.day').first();
    await expect(monday.locator('.meet .letter')).toHaveText(['B', 'C']);
    await expect(monday.locator('.known')).toHaveText('18:30–19:20、19:30–20:20');
    await expect(monday.locator('.pending')).toHaveText('鐘點未確認');
    const known = (await monday.locator('.known').boundingBox())!;
    const pending = (await monday.locator('.pending').boundingBox())!;
    expect(Math.abs(known.x - pending.x)).toBeLessThan(1);
    await expect(schedule.locator('.unlisted .meet')).toContainText('校方未公布上課時間');
    await expect(schedule.locator('.unlisted .letter')).toHaveText('D');
    // The whole week reads under the pinned key without a second scroll.
    const key = (await page.getByRole('list', { name: '班次代號' }).boundingBox())!;
    expect((await schedule.locator('.week').boundingBox())!.height).toBeLessThan(844 - key.height - 100);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('large text puts the weekday and the full name above each time', async ({ page }) => {
  const ids = await journeyIds(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await page.locator('.phone details.fold:has(#p-schedule) > summary').click();
  const meets = page.locator('#p-schedule .meet');
  await expect(meets.first().locator('.cell-name')).toBeVisible();
  for (const meet of await meets.all()) {
    const name = (await meet.locator('.identity').boundingBox())!;
    const body = (await meet.locator('.meet-body').boundingBox())!;
    expect(body.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the wide table gives each weekday one row and keeps every cell under its section', async ({ page }) => {
  const ids = await journeyIds(page);
  for (const width of [844, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
    const table = page.getByRole('region', { name: '班次比較表' });
    const rows = table.locator('.week-row');
    await expect(rows.locator('.day-name')).toHaveText(['週一', '週二', '週四']);
    // The section without a published time says so once, beside all three days.
    await expect(rows.first().locator('td')).toHaveCount(4);
    await expect(rows.first().locator('td').last()).toHaveAttribute('rowspan', '3');
    await expect(rows.first().locator('td').last()).toHaveText('校方未公布上課時間');
    await expect(rows.nth(1).locator('td')).toHaveCount(3);
    await expect(rows.first().locator('td').first()).toHaveText('無已知時段');
    await expect(rows.first().locator('td').nth(1)).toContainText('18:30–19:20、19:30–20:20');
    await expect(rows.first().locator('td').nth(2)).toContainText('鐘點未確認');
    const heads = await table.locator('thead .cand').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().x));
    const cells = await rows.first().locator('td').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().x));
    for (const [index, x] of cells.entries()) expect(Math.abs(x - heads[index])).toBeLessThan(1);
    expect(await table.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the time shortcut opens the whole week in one step', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(compareUrl(await journeyIds(page)));
    await page.getByRole('table', { name: '重點對照' }).getByRole('link', { name: /^時段/ }).click();
    await expect(page.locator('#p-schedule .known').first()).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#p-schedule .pending').first()).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#p-schedule details')).toHaveCount(0);
    for (const name of await page.getByRole('list', { name: '班次代號' }).getByRole('listitem').all()) await expect(name).toBeInViewport({ ratio: 1 });
  });
});

test('a comparison survives a planner reload and term change, including differences and column order', async ({ page }) => {
  const ids = (await journeyIds(page)).reverse();
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/?term=all&q=線性代數', { waitUntil: 'networkidle' });
  await page.locator('article.result [data-offering]').first().click();
  const href = compareUrl(ids) + '&diff=1';
  await page.goto(href, { waitUntil: 'networkidle' });
  const leave = page.getByRole('link', { name: /用候選清單排課/ });
  await leave.scrollIntoViewIfNeeded();
  const left = (await leave.boundingBox())!.y;
  await leave.click();
  await expect(page).toHaveURL(/\/shortlist\/plan\?/);
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByRole('link', { name: /回到搜尋結果/ })).toBeVisible();
  await page.getByLabel('排課學期').selectOption('114-2');
  const back = page.getByRole('link', { name: '回到並排比較（4 班・只看差異）' });
  await expect(back).toHaveAttribute('href', href + '#compare-plan');
  await back.click();
  await expect(page).toHaveURL(href + '#compare-plan');
  // Back at the link that led to planning, at the same height on the screen, not at the top.
  const plan = page.getByRole('link', { name: /用候選清單排課/ });
  await expect(plan).toBeFocused();
  await expect(plan).toBeInViewport({ ratio: 1 });
  expect(Math.abs((await plan.boundingBox())!.y - left)).toBeLessThan(3);
  await page.goto('/shortlist/plan?compare=3.3&at=3&diff=1');
  await expect(page.getByRole('link', { name: /回到並排比較/ })).toHaveCount(0);
});

test('cross-school overlaps use only verified same-term minutes, keeping the break separate', () => {
  const { days } = compareWeek([
    section('nycu', [[3, ['2', '3']], [5, ['2']]]),
    section('nthu', [[3, ['2', '3']], [5, ['3']]]),
    section('nthu', [[3, ['2']]], '115-2'),
    section('ntnu', [[3, ['2']]])
  ], true);
  expect(days[0].overlaps).toEqual([
    { pair: [0, 1], time: '09:00–09:50' },
    { pair: [0, 1], time: '10:10–11:00' }
  ]);
  expect(days[1].overlaps).toEqual([]);
});

test('a mixed meeting keeps its known overlap and flags only the unverified periods', () => {
  const [day] = compareWeek([
    section('nthu', [[3, ['2', 'X'], '示範館']]),
    section('nycu', [[3, ['2']]])
  ], true).days;
  expect(day.overlaps).toEqual([{ pair: [0, 1], time: '09:00–09:50' }]);
  expect(day.meetings.filter((meeting) => meeting.pending)).toEqual([
    expect.objectContaining({ index: 0, periods: ['X'], location: '示範館' })
  ]);
  expect(day.unverified).toEqual([]);
  expect(day.shifted).toEqual([]);
});

test('a time read from published text can hint at an overlap, but never settles one', () => {
  const raw = (school: string, scheduleText: string, term = '115-1') => ({ school, term, schedule: null, scheduleText }) as WeekOffering;
  const read = (sections: WeekOffering[], cross = true) => {
    const week = compareWeek(sections, cross);
    return { overlaps: week.days.flatMap(({ overlaps }) => overlaps), summary: clashSummary(sections, week, [], sections.flatMap(({ schedule }, i) => schedule ? [] : [i])) };
  };
  // Across schools: the same minutes, but one side is only text.
  expect(read([raw('nthu', 'T3 示範館'), section('nycu', [[2, ['3']]])]))
    .toEqual({ overlaps: [{ pair: [0, 1], time: '10:10–11:00', inferred: true }], summary: { clashes: [], open: [0], clear: [] } });
  // Within a school the API compares structured data only, so the shared period is a hint here.
  expect(read([section('nthu', [[2, ['3', '4']]], '114-2'), raw('nthu', 'T3T4', '114-2')], false))
    .toEqual({ overlaps: [{ pair: [0, 1], time: '第 3、4 節', inferred: true }], summary: { clashes: [], open: [1], clear: [] } });
  // Another period, another term, and text nobody can read: no hint, and never 「未見重疊」.
  expect(read([raw('nthu', 'T4'), section('nycu', [[2, ['3']]])])).toEqual({ overlaps: [], summary: { clashes: [], open: [0], clear: [] } });
  expect(read([raw('nthu', 'T3', '114-2'), section('nycu', [[2, ['3']]])])).toEqual({ overlaps: [], summary: { clashes: [], open: [], clear: [] } });
  expect(read([raw('nthu', '時間未定'), section('nycu', [[2, ['3']]])]).overlaps).toEqual([]);
  // Structured times on both sides stay a finding.
  expect(read([section('nthu', [[2, ['3']]]), section('nycu', [[2, ['3']]])]).summary).toEqual({ clashes: [[0, 1]], open: [], clear: [] });
});

test('removing the other school keeps verified parts of a mixed meeting', () => {
  const own = [section('nthu', [[3, ['2', 'X']]]), section('nthu', [[3, ['3']]])];
  const before = compareWeek([...own, section('nycu', [[3, ['2']]])], true).days[0];
  const after = compareWeek(own, false).days[0];
  expect(after.meetings).toEqual(before.meetings.filter(({ index }) => index < own.length));
  expect(after.overlaps).toEqual([]);
});

test('a question stays with the section whose time causes it, and nothing unread is ever called clear', () => {
  const summary = (sections: WeekOffering[], sameSchool: number[][] = [], unknown: number[] = []) =>
    clashSummary(sections, compareWeek(sections, new Set(sections.map(({ school }) => school)).size > 1), sameSchool, unknown);
  const none = { ...section('nthu', []), schedule: null, scheduleText: '時間未定' };
  // The only partner has no readable time: nothing was compared, so nothing is clear.
  expect(summary([section('nthu', [[2, ['3']]]), none])).toEqual({ clashes: [], open: [1], clear: [] });
  // Another term cannot clash, whatever its times say.
  expect(summary([section('nthu', [[2, ['3']]]), { ...none, term: '114-2' }])).toEqual({ clashes: [], open: [], clear: [] });
  // One school: different periods are clear without a clock, and the API's overlap or doubt decides the rest.
  const pair = [section('ntnu', [[1, ['3']]]), section('ntnu', [[1, ['4', '5']]])];
  expect(summary(pair)).toEqual({ clashes: [], open: [], clear: [[0, 1]] });
  expect(summary(pair, [[0, 1]])).toEqual({ clashes: [[0, 1]], open: [], clear: [] });
  expect(summary(pair, [], [1])).toEqual({ clashes: [], open: [1], clear: [] });
  // A third section on the same day needs clocks for cross-school comparisons only.
  expect(summary([...pair, section('nthu', [[1, ['3']]])])).toEqual({ clashes: [], open: [0, 1], clear: [[0, 1]] });
  // One unverified clock at another school does not hide that the other three were compared.
  const four = [section('nthu', [[3, ['3']]]), section('nthu', [[2, ['4']]]), section('ntnu', [[3, ['3']]]), section('nycu', [[3, ['7']]])];
  expect(summary(four)).toEqual({ clashes: [], open: [2], clear: [[0, 1], [0, 3], [1, 2], [1, 3]] });
  // A clash with one section, a question about another.
  expect(summary([section('nthu', [[3, ['2']]]), section('nycu', [[3, ['2']]]), none])).toEqual({ clashes: [[0, 1]], open: [2], clear: [] });
});
