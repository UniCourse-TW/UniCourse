import { expect, test } from '@playwright/test';
import { scheduleLines } from '../src/lib/schedule';
import { API, DOWN, WEB } from './servers';
import { displayMenu, openDisplay } from './display-menu';

const teacher = `/instructors/nthu/${encodeURIComponent('王示範')}`;
const department = `/schools/nthu/departments/${encodeURIComponent('示範數學系')}`;

test('an empty search says how many sections each wider scope would find', async ({ page }) => {
  await page.goto('/?q=線性&school=ntnu&term=115-1');
  const results = page.getByRole('region', { name: '搜尋結果' });
  await expect(results.getByRole('link', { name: /查全部學期/ })).toHaveCount(0);
  await expect(results.getByRole('link', { name: '保留關鍵字，清除篩選 2 班' })).toBeVisible();
  await results.getByRole('link', { name: '改搜所有學校 1 班' }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
});

test('floating menus close with Escape, which returns focus, and with a press outside', async ({ page }) => {
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const summary = displayMenu(page).locator('summary');
  const group = page.getByRole('combobox', { name: '分組方式' });
  await summary.click();
  await group.focus();
  await page.keyboard.press('Escape');
  await expect(group).toBeHidden();
  await expect(summary).toBeFocused();
  await summary.click();
  await expect(group).toBeVisible();
  await page.getByRole('heading', { level: 1 }).click();
  await expect(group).toBeHidden();

  await page.goto('/landscape', { waitUntil: 'networkidle' });
  const filters = page.locator('.landscape summary', { hasText: '篩選' });
  await filters.click();
  await page.getByRole('combobox', { name: '體系' }).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox', { name: '體系' })).toBeHidden();
  await expect(filters).toBeFocused();
});

test('filtering an instructor keeps the way back to the course it was opened from', async ({ page, request }) => {
  const { courses } = await (await request.get(`${API}/api/courses/search`, { params: { q: '線性', school: 'nthu', term: '115-1' } })).json();
  const course = `/courses/${courses[0].id}`;
  await page.goto(course, { waitUntil: 'networkidle' });
  await expect(page.getByText('1 年級', { exact: true })).toBeVisible();
  // A full page load makes the course the referrer, the case where the link may use the history.
  await page.evaluate((href) => { location.href = href; }, `${teacher}?from=${courses[0].id}`);
  await page.waitForURL(/\/instructors\//);
  await page.waitForLoadState('networkidle');
  await page.getByRole('combobox', { name: '學期' }).selectOption('114-2');
  await expect(page).toHaveURL(new RegExp(`[?&]from=${courses[0].id}&term=114-2`));
  const back = page.getByRole('link', { name: /回到 線性代數/ });
  await expect(back).toBeVisible();
  await page.getByRole('combobox', { name: '課程' }).selectOption('DEMO201');
  const applied = page.getByRole('group', { name: '已套用的篩選' });
  // Wait for the second GET to replace the one-chip state before removing the term.
  await expect(applied.getByRole('link')).toHaveCount(2);
  await applied.getByRole('link', { name: '移除篩選：114-2 學期' }).click();
  await expect(applied.getByRole('link')).toHaveCount(1);
  await page.getByRole('link', { name: '清除篩選' }).click();
  await expect(applied).toHaveCount(0);
  await back.click();
  await expect(page).toHaveURL(course);
});

test('school filters come off one at a time and clearing them keeps the order', async ({ page }) => {
  await page.goto('/schools?q=國立&ownership=public&sort=name&order=asc&size=50', { waitUntil: 'networkidle' });
  const applied = page.getByRole('group', { name: '已套用的篩選' });
  await applied.getByRole('link', { name: '移除篩選：公立' }).click();
  await expect(page).not.toHaveURL(/ownership=/);
  await expect(applied.getByRole('link', { name: '移除篩選：「國立」' })).toBeVisible();
  await applied.getByRole('link', { name: '清除篩選' }).click();
  await expect(page).toHaveURL('/schools?sort=name&order=asc&size=50#directory');
});

test('a school page searches its own courses and a department list saves sections', async ({ page }) => {
  await page.goto('/schools/nthu');
  const lookup = page.getByRole('search', { name: '查本校課程' });
  await lookup.getByRole('searchbox', { name: '本校課程關鍵字' }).fill('線性');
  await lookup.getByRole('button', { name: '查本校課程' }).click();
  await expect(page).toHaveURL(/school=nthu/);
  await expect(page.getByRole('article')).toHaveCount(2);

  await page.goto(`${department}?term=115-1`, { waitUntil: 'networkidle' });
  const row = page.getByRole('list', { name: '115-1 學期開課班次' }).getByRole('listitem');
  await row.getByRole('button', { name: /^加入候選：線性代數/ }).click();
  await expect(row.getByRole('button', { name: /^移出候選/ })).toBeVisible();
  await expect(page).toHaveURL(/\/departments\//);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await expect(page.locator('.toast')).toBeVisible();
  await page.locator('.nav-shortlist').click();
  await expect(page).toHaveURL('/shortlist');
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.goto(`${department}?term=115-1&q=微積分`);
  await page.getByRole('link', { name: '在所有學期找「微積分」' }).click();
  await expect(page.getByRole('list', { name: '所有學期開課班次' }).getByRole('listitem')).toHaveCount(1);
});

test('large text keeps saved department actions below the timetable and course statistics in one column', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${department}?term=115-1&q=線性代數`, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
  const card = page.getByRole('list', { name: '115-1 學期開課班次' }).getByRole('listitem').first();
  await card.getByRole('button', { name: /^加入候選：線性代數/ }).click();
  const saved = card.getByRole('button', { name: /^移出候選：線性代數/ });
  await expect(saved).toBeVisible();
  const meeting = await card.locator('.meeting').boundingBox();
  const button = await saved.boundingBox();
  expect(button!.y).toBeGreaterThanOrEqual(meeting!.y + meeting!.height);
  expect(button!.x + button!.width).toBeLessThanOrEqual(390);
  await card.getByRole('link', { name: '線性代數', exact: true }).click();
  await expect(page).toHaveURL(/\/courses\/\d+$/);
  await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
  const tiles = page.getByRole('group', { name: '課程重點' }).locator('.tile');
  await expect(tiles.first()).toBeVisible();
  const boxes = await tiles.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect()));
  expect(boxes.length).toBeGreaterThanOrEqual(3);
  for (const [index, box] of boxes.entries()) {
    expect(box.x).toBe(boxes[0].x);
    if (index) expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1].bottom);
  }
});

test('search controls can be applied, and are described correctly, without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL: WEB });
  try {
    const page = await context.newPage();
    await page.goto('/?term=all');
    // Nothing promises an immediate update, and the form has one button that works.
    await expect(page.getByText(/立即更新/)).toHaveCount(0);
    await page.getByRole('combobox', { name: /^學期/ }).selectOption('115-1');
    await page.getByRole('search').getByRole('button', { name: '搜尋', exact: true }).click();
    await expect(page).toHaveURL(/term=115-1/);
    await openDisplay(page);
    await page.getByRole('combobox', { name: '排序' }).selectOption('enrolled');
    await page.getByRole('button', { name: '套用排序與分組' }).click();
    await expect(page).toHaveURL(/sort=enrolled/);
  } finally {
    await context.close();
  }
});

test('the home page does not present an outage as unpublished data', async ({ page }) => {
  await page.goto(`${DOWN}/`);
  await expect(page.getByText('課程資料庫暫時無法連線，搜尋與統計請稍後再試。')).toBeVisible();
  await expect(page.getByText('暫時無法取得更新時間')).toBeVisible();
  await expect(page.getByText(/未公布/)).toHaveCount(0);
});

test('narrow phones keep text at 200% without pushing the page past the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  for (const path of ['/', '/?term=all', '/schools/nthu', department, teacher, '/landscape', '/forum', '/terms', '/privacy']) {
    await page.goto(path);
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const sizes = await page.evaluate(() => {
      const root = document.documentElement;
      return [getComputedStyle(root).fontSize, root.scrollWidth - root.clientWidth];
    });
    expect(sizes, path).toEqual(['32px', 0]);
  }
});

test('meetings read from Monday to Sunday in each school\'s own period order', () => {
  const lines = (school: string, ...schedule: [number, string][]) =>
    scheduleLines({ school, scheduleText: null, schedule: schedule.map(([day, periods]) => ({ day, periods: periods.split(' ') })) });
  // The noon period sits between 4 and 5, at a different time in each school.
  expect(lines('nycu', [4, '5 n'], [1, 'n'])).toEqual(['週一 12:20–13:10', '週四 12:20–13:10、第 5 節']);
  expect(lines('nthu', [4, 'n 4 3 5'])).toEqual(['週四 第 3、4 節、12:10–13:00、第 5 節']);
  expect(lines('nycu', [7, '1'], [2, '7'], [2, 'z'])).toEqual(['週二 07:00–07:50', '週二 第 7 節', '週日 第 1 節']);
  expect(lines('nccu', [3, '5 D'])).toEqual(['週三 第 D、5 節']);
  expect(lines('ntu', [3, 'A 10'])).toEqual(['週三 第 10、A 節']);
  // A label whose place in the day is unknown stays as published, in the published order.
  expect(lines('nycu', [5, '5 X 3'])).toEqual(['週五 第 5、X、3 節']);
  // Decoded lines keep their source label; text in another form is not touched.
  expect(scheduleLines({ school: 'nycu', schedule: null, scheduleText: 'R5n 示範館101;Mn' })).toEqual(['週一（原文推讀） 12:20–13:10', '週四（原文推讀） 12:20–13:10、第 5 節 · 示範館101']);
  expect(scheduleLines({ school: 'nycu', schedule: null, scheduleText: '時間未定（另行公告）' })).toEqual(['時間未定（另行公告）']);
});

test('course, teacher and department pages word a meeting the same way, with full-size section links', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { courses } = await (await request.get(`${API}/api/courses/search`, { params: { q: 'DEMO202', school: 'nthu', term: '115-1' } })).json();
  const when = '週一 第 a、b 節（18:30–19:20、19:30–20:20）';
  await page.goto(`/courses/${courses[0].id}`);
  await expect(page.locator('.key-facts')).toContainText(when);
  await page.goto(`/schools/nthu/departments/${encodeURIComponent('示範資訊工程學系')}?term=115-1&q=DEMO202`);
  await expect(page.getByRole('list', { name: '115-1 學期開課班次' })).toContainText(when);
  await page.goto(`/instructors/nthu/${encodeURIComponent('林範例')}`);
  const sections = page.getByRole('list', { name: '授課班次' });
  await expect(sections).toContainText(when);
  const link = await sections.locator(`a[href="/courses/${courses[0].id}"]`).boundingBox();
  expect(link!.height).toBeGreaterThanOrEqual(44);
});

test('the department filter form may shrink to the phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(department);
  const form = page.getByRole('form', { name: '課表篩選' });
  // Firefox takes the automatic minimum from the unwrapped fields, so the rule itself is checked here.
  await expect(form).toHaveCSS('min-width', '0px');
  const box = await form.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
});

test('the department keeps two phone sections in reach and shows how much of each quota is taken', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${department}?term=all`, { waitUntil: 'networkidle' });
  const sections = page.getByRole('list', { name: '所有學期開課班次' }).getByRole('listitem');
  await expect(sections.nth(1)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('combobox', { name: '排序' })).toBeInViewport();
  const codes = page.locator('.source-codes summary');
  await codes.press('Enter');
  await expect(sections.first().locator('.source-code')).toBeVisible();
  await expect(page.locator('.seat-key')).toContainText('非即時');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const rows = width === 390 ? sections : page.getByRole('table', { name: '所有學期開課班次' }).locator('tbody tr');
    const row = rows.filter({ hasText: '匯入時餘 2 名' });
    await expect(row).toHaveCount(1);
    const meter = row.locator('.seat-figure .meter');
    const track = await meter.boundingBox();
    const fill = await meter.locator('.fill').boundingBox();
    expect(fill!.width / track!.width).toBeCloseTo(58 / 60);
    await expect(rows.first().locator('.seat-figure')).toContainText('未公布');
    await expect(rows.first().locator('.meter')).toHaveCount(0);
    await expect(rows.locator('a[href$="#ratings"]')).toHaveCount(0);
  }
});

test('a department GET keeps the class, query and sort when changing terms without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL: WEB, viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto(`${department}?term=115-1`);
    await page.getByRole('navigation', { name: '班次類別' }).getByRole('link', { name: '必修' }).click();
    await page.getByRole('searchbox', { name: '搜尋教師或課程' }).fill('線性');
    await page.getByRole('combobox', { name: '排序' }).selectOption('title');
    await page.getByRole('button', { name: '搜尋', exact: true }).click();
    await page.getByRole('navigation', { name: '切換學期' }).getByRole('link', { name: '114-2' }).click();
    await expect(page.getByRole('list', { name: '114-2 學期開課班次' })).toContainText('線性代數');
    await expect(page.getByRole('combobox', { name: '排序' })).toHaveValue('title');
    await expect(page.getByRole('searchbox', { name: '搜尋教師或課程' })).toHaveValue('線性');
    await expect(page).toHaveURL(/class_filter=required/);
    await page.goBack();
    await expect(page.getByRole('list', { name: '115-1 學期開課班次' })).toContainText('線性代數');
  } finally {
    await context.close();
  }
});
