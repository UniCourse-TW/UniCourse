import { expect, test } from '@playwright/test';
import { API, DOWN, WEB } from './servers';

const teacher = `/instructors/nthu/${encodeURIComponent('王示範')}`;
const department = `/schools/nthu/departments/${encodeURIComponent('示範數學系')}`;

test('an empty search says how many sections each wider scope would find', async ({ page }) => {
  await page.goto('/?q=線性&school=ntnu&term=115-1');
  const results = page.getByRole('region', { name: '搜尋結果' });
  await expect(results.getByRole('link', { name: '查全部學期 0 班' })).toBeVisible();
  await expect(results.getByRole('link', { name: '保留關鍵字，清除篩選 2 班' })).toBeVisible();
  await results.getByRole('link', { name: '改搜所有學校 1 班' }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
});

test('floating menus close with Escape, which returns focus, and with a press outside', async ({ page }) => {
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const summary = page.locator('summary', { hasText: '班次分組' });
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
  await expect(row.getByRole('button', { name: /^已加入 移出候選/ })).toBeVisible();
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
  const saved = card.getByRole('button', { name: /^已加入 移出候選：線性代數/ });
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
    await expect(page.getByText('調整條件後按「搜尋」')).toBeVisible();
    await expect(page.getByText(/會立即更新/)).toBeHidden();
    await page.getByRole('combobox', { name: '排序' }).selectOption('enrolled');
    await page.getByRole('button', { name: '套用排序' }).click();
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
