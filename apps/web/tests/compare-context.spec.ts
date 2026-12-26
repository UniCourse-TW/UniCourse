import { expect, test, type Locator, type Page } from '@playwright/test';
import { compareFields, compareReturnHref, readCompareOrigin } from '../src/lib/compare-return';
import { legendNames } from '../src/lib/shortlist-format';
import { API } from './servers';

/** Four 清大 sections: 線性代數 in two terms (one teacher), and two other courses. */
async function fourIds(page: Page) {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { school: 'nthu', limit: '50' } });
  const { courses } = (await response.json()) as { courses: { id: string; term: string; courseCode: string }[] };
  const ids = [['DEMO201', '115-1'], ['DEMO202', '115-1'], ['DEMO204', '114-2'], ['DEMO201', '114-2']]
    .map(([code, term]) => courses.find((course) => course.courseCode === code && course.term === term)?.id);
  expect(ids.every(Boolean)).toBe(true);
  return ids as string[];
}

/** Three of them, all 必修, so 「只看差異」 has a row to hide. The middle one is 林範例's. */
async function requiredIds(page: Page) {
  const [current, , calculus, older] = await fourIds(page);
  return [current, calculus, older];
}

const compareUrl = (ids: string[], diff = false) => `/shortlist/compare?ids=${ids.join('.')}${diff ? '&diff=1' : ''}`;
const enlarge = (page: Page, percent: number) => page.addStyleTag({ content: `html { font-size: ${percent}% !important; }` });
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** Phones keep the weekday list folded until a clash, the differences view or a tap opens it. */
async function openTimes(page: Page, part = ':has(#p-schedule)') {
  const fold = page.locator('.phone details.fold' + part);
  if (!await fold.evaluate((el: HTMLDetailsElement) => el.open)) await fold.locator(':scope > summary').click();
}

test('return fields rebuild a comparison address only from offering IDs', () => {
  const read = (query: string) => readCompareOrigin(new URLSearchParams(query));
  const origin = { ids: ['11', '22', '33'], differences: true, at: '22' };
  expect(read(String(new URLSearchParams(compareFields(origin))))).toEqual(origin);
  expect(compareReturnHref(origin)).toBe('/shortlist/compare?ids=11.22.33&diff=1#teacher-22');
  for (const query of [
    '', 'compare=11&at=11', 'compare=11.22', 'compare=11.22&at=33', 'compare=11.11&at=11', 'compare=1.2.3.4.5&at=1',
    'compare=https://example.com&at=11', 'compare=//example.com.22&at=22', 'compare=11.22%23x&at=11', 'compare=11.-2&at=11'
  ]) expect(read(query), query).toBeNull();
});

test('comparison labels distinguish identical class numbers and absent numbers by course code', () => {
  for (const classCode of ['01', null]) {
    const sections = ['A101', 'B101'].map((courseCode) => ({
      title: '微積分', schoolName: '國立清華大學', term: '115-1', classCode, courseCode
    }));
    const [a, b] = legendNames(sections);
    expect(a).toContain('A101');
    expect(b).toContain('B101');
  }
});

test('the phone names the shared course and school once above the short section labels', async ({ page }) => {
  const calculus = { title: '微積分', schoolName: '國立清華大學', courseCode: 'MATH', term: '115-1' };
  expect(legendNames(['05', '02'].map((classCode) => ({ ...calculus, classCode })))).toEqual(['05', '02']);

  const [current, , , older] = await fourIds(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(compareUrl([current, older], true), { waitUntil: 'networkidle' });
  const title = page.locator('.shared-title');
  await expect(title).toBeInViewport({ ratio: 1 });
  await expect(title).toContainText('線性代數');
  await expect(title).toContainText('國立清華大學');
  await expect(page.locator('.legend-name')).toHaveText(['115-1 01', '114-2 01']);
  await expect(page.locator('#compare-candidates')).toBeHidden();
});

function lineCount(locator: Locator, text: string) {
  return locator.evaluate((node, text) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let part = walker.nextNode(); part; part = walker.nextNode()) {
      const start = part.textContent!.indexOf(text);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(part, start);
      range.setEnd(part, start + text.length);
      return range.getClientRects().length;
    }
    return 0;
  }, text);
}

test('four phone labels keep the school together and rooms apart from the clock times', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search?term=115-1&limit=50`);
  const { courses } = await response.json() as { courses: { id: string; school: string; courseCode: string }[] };
  const [first, second, , older] = await fourIds(page);
  const nycu = courses.find((course) => course.school === 'nycu' && course.courseCode === 'DEMO101')!;
  await page.goto(compareUrl([first, second, nycu.id, older]), { waitUntil: 'networkidle' });
  await openTimes(page);
  await page.evaluate(() => scrollTo(0, 0));
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const school = page.locator('.legend-name').filter({ hasText: '陽明交通' });
    await expect(school).toBeInViewport({ ratio: 1 });
    expect(await lineCount(school, '陽明交通')).toBe(1);
    const day = page.locator('#p-schedule .day').filter({ hasText: '週二' });
    await expect(day.locator('.day-name')).toHaveText('週二');
    const time = day.locator('.meet');
    await expect(time).toHaveCount(1);
    await expect(time.locator('.when')).toHaveText(/^\s*10:10–11:00、11:10–12:00\s+第 3、4 節\s*$/);
    for (const clock of ['10:10–11:00', '11:10–12:00']) expect(await lineCount(time, clock), `${width} ${clock}`).toBe(1);
    await expect(time).not.toContainText('·');
    await expect(time.locator('.room')).toContainText('示範館 101');
    await expect(time.locator('.room')).toHaveCSS('display', 'block');
    const clockBox = (await time.locator('.when').boundingBox())!;
    expect((await time.locator('.room').boundingBox())!.y).toBeGreaterThanOrEqual(clockBox.y + clockBox.height - 1);
    await expect(page.locator('#p-schedule')).toContainText('鐘點未確認');
    expect(await noSideScroll(page)).toBe(true);
  }
});

test('the pinned phone key opens a course and comes back to the same comparison row', async ({ page }) => {
  const ids = (await fourIds(page)).slice(0, 2);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl(ids, true), { waitUntil: 'networkidle' });
  await expect(page.getByRole('link', { name: /用候選清單排課/ })).toHaveAttribute('href', `/shortlist/plan?term=115-1&compare=${ids.join('.')}&at=${ids[0]}&diff=1`);
  const names = page.getByRole('button', { name: '展開班次全名' });
  const link = page.locator('.key-bar a').nth(1);
  await page.locator('#p-seats').scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollBy(0, 300));
  const before = await page.evaluate(() => scrollY);
  // One line of letters stays pinned; the full names open from it without moving the page.
  expect((await page.locator('.key-bar .key-panel').boundingBox())!.height).toBeLessThan(50);
  // Real taps: the automation driver would scroll the pinned line into view first.
  await expect(names).toBeInViewport({ ratio: 1 });
  // Its name keeps the letters and short names on screen, and a covered full name takes no tap.
  await expect(names).toHaveAccessibleName(/^A .+ B .+ 展開班次全名$/);
  await expect(page.locator('.key')).toHaveAttribute('inert', '');
  const line = (await names.boundingBox())!;
  await page.touchscreen.tap(line.x + line.width / 2, line.y + line.height / 2);
  await expect(link).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(before);
  const box = (await link.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('計算機程式設計');
  await page.locator('.back-compare').first().click();
  await expect(page).toHaveURL(`${compareUrl(ids, true)}#key-${ids[1]}`);
  await expect(link).toBeFocused();
  expect(Math.abs(before - await page.evaluate(() => scrollY))).toBeLessThan(3);
});

test('every jump on a phone keeps the four letters named above the row it opens', async ({ page }) => {
  const ids = await fourIds(page);
  for (const width of [360, 390, 700]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
    await expect(page.getByRole('list', { name: '班次代號' }).getByRole('listitem')).toHaveCount(4);
    // Once the full names scroll away, one pinned line keeps every letter with its short name.
    const key = page.locator('.key-bar .key-panel');
    const names = key.locator('.bar-item');
    // No gap in between: as soon as the first full name passes the top, the line is there.
    const first = (await page.getByRole('list', { name: '班次代號' }).boundingBox())!.y;
    await expect(key).toBeHidden();
    await page.evaluate((y) => scrollTo(0, y), first + 8);
    await expect(key).toBeVisible();
    await expect(names).toHaveCount(4);
    for (const name of await names.all()) await expect(name).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => scrollTo(0, 0));
    await expect(key).toBeHidden();
    // Teachers and the other deciding facts are side by side on the first screen, under the key.
    const glance = page.getByRole('table', { name: '重點對照' });
    await expect(glance.getByRole('row', { name: /^教師/ })).toBeInViewport({ ratio: 1 });
    // Another test may be rating one of these courses, which adds a row for it.
    await expect(glance.getByRole('rowheader').filter({ hasNotText: '站內評價' })).toHaveText([/^時段/, '教師', '上課時間', '修課／名額', '學分', '必選修', '歷年人次↓', '外站討論↓']);
    await expect(glance.getByRole('row', { name: /^教師/ }).getByRole('cell')).toHaveCount(4);
    // The table is the contents too: a row with more to say leads to it.
    for (const [label, target] of [[/^時段/, '#p-schedule'], [/^歷年人次/, '#p-course'], [/^外站討論/, '#p-reviews']] as const) {
      await glance.getByRole('rowheader').getByRole('link', { name: label }).click();
      await expect(page.locator(target)).toBeFocused();
      for (const name of await names.all()) await expect(name).toBeInViewport({ ratio: 1 });
      const box = (await key.boundingBox())!;
      expect(box.height).toBeLessThan(50);
      expect((await page.locator(target).boundingBox())!.y, `${width} ${label}`).toBeGreaterThanOrEqual(box.y + box.height);
    }
    expect(await noSideScroll(page)).toBe(true);
  }
});

test('large text names each value once and reaches the teachers on the first screen', async ({ page }) => {
  const ids = await fourIds(page);
  for (const [width, percent] of [[390, 150], [320, 100], [320, 200]]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
    await openTimes(page);
    await openTimes(page, ':not(:has(#p-schedule))');
    await page.evaluate(() => scrollTo(0, 0));
    await enlarge(page, percent);
    // The deciding facts start on the first screen, and each letter there carries its name too.
    const glance = page.getByRole('table', { name: '重點對照' });
    if (percent < 200) await expect(glance).toBeInViewport();
    await expect(glance.locator('th .cell-name').first()).toBeVisible();
    for (const row of ['#p-teacher', '#p-schedule', '#p-seats']) {
      // A cell may stand for several sections; each letter keeps one visible name.
      const identities = page.locator(`${row} .identity`);
      expect(await identities.count()).toBeGreaterThanOrEqual(3);
      for (const identity of await identities.all()) {
        await expect(identity.locator('.cell-name')).toBeVisible();
        await expect(identity.locator('.section-tag:visible')).toHaveCount(0);
      }
    }
    expect(await noSideScroll(page)).toBe(true);
  }
});

test('schools compared at large text are not named twice beside a value', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '50' } });
  const { courses } = (await response.json()) as { courses: { id: string; school: string }[] };
  const pair = ['nthu', 'ntnu'].map((school) => courses.find((course) => course.school === school)!.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl(pair), { waitUntil: 'networkidle' });
  await openTimes(page);
  const tags = page.locator('#p-schedule .section-tag');
  await expect(tags.first()).toBeVisible();
  await enlarge(page, 150);
  await expect(page.locator('#p-schedule .cell-name').first()).toBeVisible();
  await expect(tags.first()).toBeHidden();
  await expect(tags.last()).toBeHidden();
});

test('comparison links on a phone are at least 44 px both ways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl(await fourIds(page)), { waitUntil: 'networkidle' });
  await page.locator('.p-fold > summary').filter({ hasText: '評價來源' }).click();
  const links = page.locator('.phone :is(.teacher, .together a, .cand-school a, .cand-title, .links a, .sub-link):visible');
  expect(await links.count()).toBeGreaterThan(10);
  const small = await links.evaluateAll((nodes) => nodes.map((node) => {
    const { width, height } = node.getBoundingClientRect();
    return [node.textContent, width, height] as const;
  }).filter(([, width, height]) => width < 44 || height < 44));
  expect(small).toEqual([]);
});

for (const [width, height] of [[390, 844], [1280, 700]]) {
  test(`a course returns to the expanded comparison and source title at ${width}px`, async ({ page }) => {
    const ids = await requiredIds(page);
    await page.setViewportSize({ width, height });
    await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '只看差異' }).click();
    if (width === 390) await page.locator('.p-fold > summary').filter({ hasText: '班次資訊與操作' }).click();
    const title = page.locator(`[data-course="${ids[1]}"]:visible`);
    await title.evaluate((link) => scrollBy(0, link.getBoundingClientRect().top - 240));
    const before = (await title.boundingBox())!.y;
    await title.click();
    await expect(page.getByRole('heading', { level: 1, name: '微積分' })).toBeVisible();
    await page.reload({ waitUntil: 'networkidle' });
    const back = page.getByRole('link', { name: '回到並排比較（3 班・只看差異）' });
    await expect(back).toHaveCount(2);
    await back.first().click();
    await expect(page).toHaveURL(`${compareUrl(ids, true)}#course-${ids[1]}`);
    await expect(page.getByRole('button', { name: '顯示全部' })).toBeVisible();
    if (width === 390) await expect(page.locator('details:has(#compare-candidates)')).toHaveAttribute('open', '');
    await expect(title).toBeFocused();
    expect(Math.abs((await title.boundingBox())!.y - before)).toBeLessThan(3);
  });

  test(`a filtered teacher returns to the same differences, link and position at ${width}px`, async ({ page }) => {
    const ids = await requiredIds(page);
    await page.setViewportSize({ width, height });
    await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '只看差異' }).click();
    await expect(page).toHaveURL(compareUrl(ids, true));
    // Not where the router would leave the page: a link away from the top and from the pinned bars.
    const teacher = page.locator(`[data-teacher="${ids[1]}"]:visible`);
    await teacher.evaluate((link) => scrollBy(0, link.getBoundingClientRect().top - 320));
    const before = (await teacher.boundingBox())!.y;
    await teacher.click();
    await expect(page.getByRole('heading', { level: 1, name: '林範例' })).toBeVisible();

    const back = page.getByRole('link', { name: '回到並排比較（3 班・只看差異）' });
    await expect(back).toHaveCount(2);
    await page.getByRole('combobox', { name: '學期' }).selectOption('114-2');
    await expect(page).toHaveURL(/[?&]term=114-2/);
    await page.getByRole('combobox', { name: '課程' }).selectOption('DEMO204');
    await expect(page.getByRole('group', { name: '已套用的篩選' }).getByRole('link')).toHaveCount(2);
    await page.getByRole('link', { name: '清除篩選' }).click();
    await expect(page.getByRole('group', { name: '已套用的篩選' })).toHaveCount(0);
    await page.reload({ waitUntil: 'networkidle' });
    await back.last().click();

    await expect(page).toHaveURL(`${compareUrl(ids, true)}#teacher-${ids[1]}`);
    await expect(page.getByRole('button', { name: '顯示全部' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: '並排比較 3 個班次' })).toBeVisible();
    await expect(teacher).toBeFocused();
    expect(Math.abs((await teacher.boundingBox())!.y - before)).toBeLessThan(3);
    // Still there after the router's delayed fragment handling.
    await page.waitForTimeout(300);
    await expect(teacher).toBeFocused();
    expect(Math.abs((await teacher.boundingBox())!.y - before)).toBeLessThan(3);
  });
}

test('retrying a course while back online keeps comparison and search returns separate', async ({ page, context }) => {
  const ids = await requiredIds(page);
  await page.goto('/?q=線性&school=nthu&term=all', { waitUntil: 'networkidle' });
  await page.getByRole('article').first().getByRole('link', { name: '線性代數' }).click();
  await expect(page).toHaveURL(/\/courses\/\d+$/);
  await expect(page.getByRole('link', { name: /回到並排比較/ })).toHaveCount(0);
  await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
  await context.setOffline(true);
  try {
    await page.locator(`[data-course="${ids[0]}"]:visible`).click();
    await expect(page.getByText(/目前離線，已保留這一頁/)).toBeVisible();
    await expect(page).toHaveURL(compareUrl(ids));
  } finally {
    await context.setOffline(false);
  }
  await page.getByRole('link', { name: '重試' }).click();
  await expect(page.getByRole('link', { name: '回到並排比較（3 班）' }).first()).toHaveAttribute('href', `${compareUrl(ids)}#course-${ids[0]}`);
  await expect(page.getByRole('link', { name: /回到搜尋結果\s*：「線性」/ })).toBeVisible();
});

test('the browser Back button and undoing a dropped section keep the differences view', async ({ page }) => {
  const ids = await requiredIds(page);
  await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '只看差異' }).click();
  await page.locator(`[data-teacher="${ids[1]}"]:visible`).click();
  await expect(page.getByRole('heading', { level: 1, name: '林範例' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: '顯示全部' })).toBeVisible();
  await page.locator('.p-fold > summary').filter({ hasText: '班次資訊與操作' }).click();
  await page.getByRole('link', { name: /^不比這班：C/ }).click();
  await expect(page).toHaveURL(compareUrl([ids[0], ids[1]], true));
  await page.getByRole('button', { name: '復原', exact: true }).click();
  await expect(page).toHaveURL(compareUrl(ids, true));
  await expect(page.getByRole('button', { name: '顯示全部' })).toBeVisible();
  await page.getByRole('button', { name: '顯示全部' }).click();
  await expect(page).toHaveURL(compareUrl(ids));
  // Undo restores the section set, while the reader's latest view remains shareable.
  await page.getByRole('link', { name: /^不比這班：C/ }).click();
  await expect(page).toHaveURL(compareUrl(ids.slice(0, 2)));
  await page.getByRole('button', { name: '只看差異' }).click();
  await page.getByRole('button', { name: '復原', exact: true }).click();
  await expect(page).toHaveURL(compareUrl(ids, true));
  await expect(page.getByRole('button', { name: '顯示全部' })).toBeVisible();
});

test('the comparison, course and search ways back stay separate on a teacher page', async ({ page }) => {
  const ids = await fourIds(page);
  await page.goto('/?q=線性&school=nthu&term=all', { waitUntil: 'networkidle' });
  await page.getByRole('article').first().getByRole('link', { name: '線性代數' }).click();
  await expect(page).toHaveURL(/\/courses\/\d+$/);
  const teacher = `/instructors/nthu/${encodeURIComponent('王示範')}`;
  await page.goto(`${teacher}?from=${ids[0]}&${new URLSearchParams(compareFields({ ids, differences: false, at: ids[0] }))}`, { waitUntil: 'networkidle' });
  await page.getByRole('combobox', { name: '學期' }).selectOption('114-2');
  await expect(page).toHaveURL(/[?&]term=114-2/);
  await expect(page.getByRole('link', { name: /^回到 線性代數/ })).toHaveAttribute('href', `/courses/${ids[0]}?${new URLSearchParams(compareFields({ ids, differences: false, at: ids[0] }))}`);
  await expect(page.getByRole('link', { name: /回到搜尋結果\s*：「線性」/ })).toBeVisible();
  await expect(page.getByRole('link', { name: '回到並排比較（4 班）' }).first()).toHaveAttribute('href', `${compareUrl(ids)}#teacher-${ids[0]}`);
  // Anything but plain offering IDs offers no way back, and is not carried along by the filters.
  await page.goto(`${teacher}?compare=https://example.com&at=${ids[0]}&diff=1`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('link', { name: /回到並排比較/ })).toHaveCount(0);
  await expect(page.locator('input[name="compare"]')).toHaveCount(0);
});

test('wide teacher lists name their columns once and keep each value under its column', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/instructors/nthu/${encodeURIComponent('王示範')}`, { waitUntil: 'networkidle' });
  const head = page.locator('.list-head');
  await expect(head).toBeVisible();
  const list = page.getByRole('list', { name: '授課班次' });
  const facts = list.locator('.facts').first();
  const left = (nodes: Element[]) => nodes.map((node) => node.getBoundingClientRect().left);
  const columns = await head.locator('div > span').evaluateAll(left);
  const values = await facts.locator('dd').evaluateAll(left);
  expect(values).toHaveLength(3);
  for (const [index, x] of values.entries()) expect(Math.abs(x - columns[index])).toBeLessThan(2);
  // Still in each row for screen readers, but not drawn.
  await expect(facts.locator('dt')).toHaveText(['時間地點', '學分', '修課／名額']);
  for (const box of await facts.locator('dt').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width))) expect(box).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(head).toBeHidden();
  expect((await facts.locator('dt').first().boundingBox())!.width).toBeGreaterThan(20);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('signing in, rating and deleting keep the validated comparison without scripts', async ({ page }) => {
    const ids = await fourIds(page);
    const origin = `compare=${ids.join('.')}&at=${ids[1]}&diff=1`;
    const course = `/courses/${ids[1]}?${origin}#ratings`;
    const back = page.locator('.back-compare').first();
    const href = `${compareUrl(ids, true)}#course-${ids[1]}`;
    await page.goto(`/courses/${ids[1]}?${origin}&extra=ignored#ratings`);
    await page.locator('#ratings').getByRole('link', { name: /^登入/ }).click();
    expect(new URL(page.url()).searchParams.get('next')).toBe(course);
    await page.getByRole('link', { name: '建立帳號', exact: true }).click();
    await page.getByLabel('帳號').fill(`rating_${Date.now().toString(36)}`);
    await page.getByLabel('密碼').fill('example passphrase');
    await page.getByRole('button', { name: '建立帳號' }).click();
    await expect(page).toHaveURL(course);
    await expect(back).toHaveAttribute('href', href);
    const form = page.locator('#rate-form');
    try {
      await form.locator('.score').nth(3).click();
      await form.getByRole('button', { name: '送出評價' }).click();
      await expect(form.getByText('已儲存你的評價。')).toBeVisible();
      await expect(back).toHaveAttribute('href', href);
      await page.goto(compareUrl(ids, true));
      await page.locator('.p-fold > summary').filter({ hasText: '評價來源' }).click();
      const review = page.locator(`.phone a[href^="/courses/${ids[1]}"]`).filter({ hasText: '看評價' });
      await expect(review).toHaveAttribute('href', course);
      await review.click();
      await expect(back).toHaveAttribute('href', href);
      await form.locator('summary').click();
      await form.getByRole('button', { name: '刪除我的評價' }).click();
      await expect(form.getByText('已刪除你的評價。')).toBeVisible();
      await expect(back).toHaveAttribute('href', href);
    } finally {
      await page.request.delete(`${API}/api/courses/nthu/DEMO202/ratings/me`);
    }
  });

  test('the desktop course return fragment targets the visible column without scripts', async ({ page }) => {
    const ids = await requiredIds(page);
    await page.setViewportSize({ width: 1280, height: 700 });
    await page.goto(compareUrl(ids, true));
    const title = page.locator(`.desktop [data-course="${ids[1]}"]`);
    await title.click();
    await page.locator('.back-compare').first().click();
    await expect(page.locator(':target')).toBeVisible();
    await expect(title).toBeInViewport({ ratio: 1 });

    await page.goto(compareUrl(ids));
    await page.locator('.desktop').getByRole('link', { name: /看文章/ }).first().click();
    await expect(page).toHaveURL(/#external-reviews$/);
    await page.locator('.back-compare').first().click();
    await expect(page.locator(':target')).toBeVisible();
    await expect(page).toHaveURL(`${compareUrl(ids)}#wide-course-${ids[0]}`);
  });

  test('desktop teacher filters return to the visible teacher without scripts', async ({ page }) => {
    const ids = await requiredIds(page);
    await page.setViewportSize({ width: 1280, height: 700 });
    await page.goto(compareUrl(ids, true));
    const teacher = page.locator(`.desktop [data-teacher="${ids[1]}"]`);
    await teacher.click();
    await page.getByRole('combobox', { name: '學期' }).selectOption('114-2');
    await page.getByRole('button', { name: '套用' }).click();
    await page.getByRole('link', { name: '回到並排比較（3 班・只看差異）' }).first().click();
    await expect(page).toHaveURL(`${compareUrl(ids, true)}#wide-teacher-${ids[1]}`);
    await expect(page.locator(':target')).toBeVisible();
    await expect(page.locator(':target .teacher')).toHaveText(['林範例']);
    await expect(teacher).toBeInViewport({ ratio: 1 });
  });

  test('a course link returns directly to its section without scripts', async ({ page }) => {
    const ids = await requiredIds(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(compareUrl(ids, true));
    const title = page.locator(`#course-${ids[1]}`);
    await page.locator('.p-fold > summary').filter({ hasText: '班次資訊與操作' }).click();
    await title.click();
    await page.getByRole('link', { name: '回到並排比較（3 班・只看差異）' }).last().click();
    await expect(page).toHaveURL(`${compareUrl(ids, true)}#course-${ids[1]}`);
    await expect(title).toBeInViewport({ ratio: 1 });

    await page.goto(`/courses/${ids[0]}?compare=${ids.join('.')}&at=${ids[1]}`);
    await expect(page.getByRole('link', { name: /回到並排比較/ })).toHaveCount(0);
  });

  test('the key stays pinned and a teacher leads back to the same differences', async ({ page }) => {
    const ids = await requiredIds(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(compareUrl(ids));
    await page.getByRole('table', { name: '重點對照' }).getByRole('link', { name: /^外站討論/ }).click();
    for (const name of await page.getByRole('list', { name: '班次代號' }).getByRole('listitem').all()) await expect(name).toBeInViewport({ ratio: 1 });
    await page.getByRole('link', { name: '只看差異' }).click();
    await expect(page).toHaveURL(compareUrl(ids, true));
    // The folds are the browser's own, so the full section list opens here too.
    if (!await page.getByRole('list', { name: '比較的班次' }).isVisible()) await page.locator('.p-fold > summary').filter({ hasText: '班次資訊與操作' }).click();
    await expect(page.getByRole('list', { name: '比較的班次' })).toBeVisible();
    await page.locator('#p-teacher').getByRole('link', { name: '林範例' }).click();
    await page.getByRole('combobox', { name: '課程' }).selectOption('DEMO204');
    await page.getByRole('button', { name: '套用' }).click();
    await expect(page).toHaveURL(/[?&]course=DEMO204/);
    await page.getByRole('link', { name: '回到並排比較（3 班・只看差異）' }).first().click();
    await expect(page).toHaveURL(`${compareUrl(ids, true)}#teacher-${ids[1]}`);
    // In view and below the pinned letters, not under them.
    const cell = (await page.locator(`#teacher-${ids[1]}`).boundingBox())!;
    const key = (await page.getByRole('list', { name: '班次代號' }).boundingBox())!;
    expect(cell.y).toBeGreaterThanOrEqual(key.y + key.height - 1);
    expect(cell.y + cell.height).toBeLessThanOrEqual(844);
    await expect(page.getByRole('link', { name: '顯示全部' })).toHaveAttribute('href', compareUrl(ids));
  });
});

test('the glance table separates a clash, an open question and times it cannot read', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search?term=115-1&limit=50`);
  const { courses } = await response.json() as { courses: { id: string; school: string; title: string; schedule: unknown[] | null; scheduleText: string | null }[] };
  const id = (school: string, title: string) => courses.find((course) => course.school === school && course.title === title)!.id;
  const ids = [id('nthu', '線性代數'), id('nthu', '藝術與人文導論'), id('ntnu', '資料結構')];
  await page.setViewportSize({ width: 390, height: 844 });
  const glance = page.getByRole('table', { name: '重點對照' });
  const row = (label: string) => glance.getByRole('row').filter({ has: page.getByRole('rowheader', { name: label }) }).getByRole('cell');
  for (const suffix of ['', '&diff=1']) {
    await page.goto(compareUrl(ids) + suffix, { waitUntil: 'networkidle' });
    // Only the two sections without a readable time are in question. One section alone is compared with nothing.
    await expect(row('時段').locator('span')).toHaveText(['B、C 時間待確認']);
    // 「未定」 is published, so only the section without any time says 「未公布」.
    await expect(row('上課時間')).toHaveText(['二 10:10–12:00 四 10:10–11:00', '見下方', '未公布']);
  }
  // Wide screens open with the same answer, above the table.
  await page.setViewportSize({ width: 1280, height: 800 });
  const verdict = page.getByRole('list', { name: '時段' });
  await expect(verdict.getByRole('listitem')).toHaveText(['B、C 時間待確認']);
  await expect(verdict).toBeInViewport();
});

test('sections that do not meet are said to be clear, as far as their known times go', async ({ page }) => {
  const [first, , , older] = await fourIds(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(compareUrl([first, older]), { waitUntil: 'networkidle' });
  const verdict = page.getByRole('list', { name: '時段' }).getByRole('listitem');
  await expect(verdict).toHaveText(['A、B 為不同學期，未比對']);
  const { courses } = await (await page.request.get(`${API}/api/courses/search?term=115-1&limit=50`)).json() as { courses: { id: string; school: string; schedule: { day: number }[] | null }[] };
  const timed = courses.filter(({ school, schedule }) => ['nthu', 'nycu'].includes(school) && schedule?.length);
  const other = timed.find(({ id, schedule }) => id !== first && !schedule!.some(({ day }) => [2, 4].includes(day)))!;
  await page.goto(compareUrl([first, other.id]), { waitUntil: 'networkidle' });
  await expect(verdict).toHaveText(['A、B 已知時段未見重疊']);
});

test('two sections that share every time keep the times their clash points at', async ({ page }) => {
  const [first, second] = await fourIds(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${first}.${second}`, domain: '127.0.0.1', path: '/' }]);
  // The fixtures hold no such pair, so B gets A's times, and the overlap the API would report, on the way to the browser.
  await page.route('**/shortlist/compare/__data.json*', async (route) => {
    const response = await route.fetch();
    const body = await response.json() as { nodes: ({ data?: unknown[] } | null)[] };
    for (const node of body.nodes) {
      const data = node?.data;
      if (!data) continue;
      const offerings = data.filter((value): value is Record<string, number> => Boolean(value) && typeof value === 'object' && 'courseCode' in value! && 'schedule' in value!);
      const comparison = data.find((value): value is Record<string, number> => Boolean(value) && typeof value === 'object' && 'notes' in value! && 'items' in value!);
      if (offerings.length < 2 || !comparison) continue;
      const [a, b] = offerings;
      Object.assign(b, { schedule: a.schedule, scheduleText: a.scheduleText });
      const add = (value: unknown) => data.push(value) - 1;
      const note = add({ kind: add('schedule_overlap'), offeringIds: add([a.id, b.id]), terms: add([]), periods: add([add('3'), add('4')]), day: add(2) });
      (data[comparison.notes] as number[]).push(note);
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await page.locator('.compare-top').getByRole('button', { name: '比較所選 2 班' }).click();
  await expect(page).toHaveURL(/\/shortlist\/compare/);
  const glance = page.getByRole('table', { name: '重點對照' });
  await expect(glance).toContainText('A 與 B 上課時間重疊');
  for (const view of ['all', 'differences']) {
    if (view === 'differences') await page.getByRole('button', { name: '只看差異' }).click();
    await glance.getByRole('link', { name: '看各日時段' }).click();
    await expect(page.locator('#p-schedule')).toBeInViewport();
    await expect(page.locator('#p-schedule')).toContainText('10:10–11:00');
  }
  // The wide table keeps the row in the differences view too, and says why nothing in it differs.
  await page.setViewportSize({ width: 1280, height: 800 });
  const week = page.getByRole('region', { name: '班次比較表' }).locator('.week-row').first();
  await expect(week.getByRole('rowheader')).toContainText('全部相同');
});

test('a section alone in its term is said not to be compared beside a finding about the others', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { limit: '50' } });
  const { courses } = await response.json() as { courses: { id: string; school: string; term: string; title: string }[] };
  const id = (term: string, title: string, school = 'nthu') => courses.find((course) => course.term === term && course.title === title && course.school === school)!.id;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl([id('115-1', '線性代數'), id('115-1', '藝術與人文導論'), id('114-2', '線性代數')]), { waitUntil: 'networkidle' });
  await expect(page.locator('.together td span')).toHaveText(['B 時間待確認', 'C 為不同學期，未比對']);
});

for (const fragment of ['none', 'shortcut', 'return link'] as const) test(`the browser Back button opens the same folds and returns to the same height (fragment: ${fragment})`, async ({ page }) => {
  const ids = await requiredIds(page);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
  const part = (name: string) => page.locator('.p-fold > summary').filter({ hasText: name });
  const title = page.locator(`[data-course="${ids[1]}"]:visible`);
  if (fragment === 'return link') {
    await part('班次資訊與操作').click();
    await title.click();
    await page.getByRole('link', { name: /回到並排比較/ }).first().click();
    await expect(title).toBeFocused();
    await expect(page).toHaveURL(/#course-/);
    await part('歷年資料').click();
  } else {
    if (fragment === 'shortcut') {
      await page.getByRole('table', { name: '重點對照' }).getByRole('link', { name: /^歷年人次/ }).click();
      await expect(page).toHaveURL(/#p-course$/);
    } else await part('歷年資料').click();
    await part('班次資訊與操作').click();
  }
  await openTimes(page);
  await title.evaluate((link) => scrollBy(0, link.getBoundingClientRect().top - 360));
  const before = (await title.boundingBox())!.y;
  await title.click();
  await expect(page.getByRole('heading', { level: 1, name: '微積分' })).toBeVisible();
  await page.goBack();
  await expect(title).toBeVisible();
  await expect.poll(async () => Math.abs((await title.boundingBox())!.y - before)).toBeLessThan(3);
  // Still there once the router has finished with the focus and the fragment.
  await page.waitForTimeout(200);
  expect(Math.abs((await title.boundingBox())!.y - before)).toBeLessThan(3);
  await expect(page.locator('#p-schedule .meet').first()).toBeVisible();
  await expect(page.locator('#p-trend')).toBeVisible();
  await expect(page.locator('#p-reviews')).toBeHidden();
});

test('a total that covers part of the terms says how many in the glance table', async ({ page }) => {
  const [first, second] = await fourIds(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${first}.${second}`, domain: '127.0.0.1', path: '/' }]);
  // Every synthetic course publishes all of its terms, so one of them loses four on the way to the browser.
  await page.route('**/shortlist/compare/__data.json*', async (route) => {
    const response = await route.fetch();
    const body = await response.json() as { nodes: ({ data?: unknown[] } | null)[] };
    for (const node of body.nodes) {
      const data = node?.data;
      const course = data?.find((value): value is Record<string, number> => Boolean(value) && typeof value === 'object' && 'enrolledTerms' in value!);
      if (data && course) { course.terms = data.push(5) - 1; course.enrolledTerms = data.push(1) - 1; }
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await page.locator('.compare-top').getByRole('button', { name: '比較所選 2 班' }).click();
  const cells = page.getByRole('table', { name: '重點對照' }).getByRole('row', { name: /^歷年人次/ }).getByRole('cell');
  await expect(cells.first()).toContainText('1/5 期');
  await expect(cells.last()).not.toContainText('期');
});

test.describe('jumps without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('every shortcut opens the part it names', async ({ page }) => {
    const ids = await requiredIds(page);
    await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [name, part] of [[/^歷年人次/, '#p-history'], [/^外站討論/, '#p-links'], [/^時段/, '#p-schedule .meet']] as const) {
      await page.goto(compareUrl(ids));
      await expect(page.locator(part).first()).toBeHidden();
      await page.getByRole('table', { name: '重點對照' }).getByRole('link', { name }).click();
      await expect(page.locator(part).first()).toBeInViewport();
    }
  });
});

test('at very large text a shortcut keeps the heading of the part it opens in view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%'; }));
  await page.goto(compareUrl(await fourIds(page)), { waitUntil: 'networkidle' });
  for (const [name, title] of [[/^歷年人次/, '#course-title'], [/^外站討論/, '#reviews-title']] as const) {
    await page.getByRole('table', { name: '重點對照' }).getByRole('link', { name }).click();
    await expect(page.locator(title)).toBeInViewport({ ratio: 1 });
  }
});

test('the return link shows the parts that were open, in either view', async ({ page }) => {
  const ids = await requiredIds(page);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl(ids), { waitUntil: 'networkidle' });
  await openTimes(page);
  await page.locator('.p-fold > summary').filter({ hasText: '歷年資料' }).click();
  const teacher = page.locator(`[data-teacher="${ids[1]}"]:visible`);
  await teacher.click();
  await page.getByRole('link', { name: /回到並排比較/ }).first().click();
  await expect(teacher).toBeFocused();
  await expect(page.locator('#p-schedule .meet').first()).toBeVisible();
  await expect(page.locator('#p-trend')).toBeVisible();
  await expect(page.locator('#p-reviews')).toBeHidden();
  // The planner's way back is the same comparison too.
  await page.getByRole('link', { name: /用候選清單排課/ }).click();
  await page.getByRole('link', { name: /回到並排比較/ }).click();
  await expect(page.locator('#compare-plan')).toBeFocused();
  await expect(page.locator('#p-trend')).toBeVisible();
  // Another comparison starts folded.
  await page.goto(compareUrl(ids.slice(0, 2)), { waitUntil: 'networkidle' });
  await expect(page.locator('#p-trend')).toBeHidden();
});

test('phones read the answers before the caveats, and large text says a shared value once', async ({ page }) => {
  // One course in two terms: its credits and its history are the same in both columns.
  const [current, , , older] = await fourIds(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl([current, older]), { waitUntil: 'networkidle' });
  const glance = page.getByRole('table', { name: '重點對照' });
  const notes = page.locator('.notes:visible');
  await expect(notes).toHaveCount(1);
  expect((await notes.boundingBox())!.y).toBeGreaterThan((await glance.boundingBox())!.y);
  await enlarge(page, 200);
  const shared = glance.locator('tr.shared').first();
  await expect(shared).toBeVisible();
  const lines = await shared.getByRole('cell').evaluateAll((cells) => cells.filter((cell) => getComputedStyle(cell).clipPath === 'none').length);
  expect(lines).toBe(1);
  // Screen readers still get one value per section.
  await expect(shared.getByRole('cell')).toHaveCount(2);
  await page.evaluate(() => document.querySelectorAll('style').forEach((style) => { if (style.textContent?.includes('200%')) style.remove(); }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(notes).toHaveCount(1);
  expect((await notes.boundingBox())!.y).toBeLessThan((await page.getByRole('region', { name: '班次比較表' }).boundingBox())!.y);
});

test('facts missing from every section are never called the same at large text', async ({ page }) => {
  const { courses } = await (await page.request.get(`${API}/api/courses/search`, { params: { q: '資料結構', term: '115-1' } })).json() as { courses: { id: string; enrolled: number | null; capacity: number | null }[] };
  const bare = courses.filter(({ enrolled, capacity }) => enrolled == null && !capacity).slice(0, 2);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl(bare.map(({ id }) => id)), { waitUntil: 'networkidle' });
  await enlarge(page, 200);
  const glance = page.getByRole('table', { name: '重點對照' });
  const row = glance.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '修課／名額' }) });
  await expect(row).toHaveText(/修課／名額\s*未公布\s*未公布/);
  await expect(row).not.toHaveClass(/shared/);
  await expect(glance.locator('tr.shared').filter({ hasText: /未公布|見下方/ })).toHaveCount(0);
});

test('a missing quota hides no headcount, and two sections open with their times', async ({ page }) => {
  const { courses } = await (await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '50' } })).json() as { courses: { id: string; enrolled: number | null; capacity: number | null; schedule: unknown[] | null }[] };
  // A quota of 0 beside students is 「not published」 here as everywhere else.
  const counted = courses.filter(({ enrolled, capacity, schedule }) => enrolled && !capacity && schedule?.length).slice(0, 1);
  const full = courses.find(({ enrolled, capacity, id }) => enrolled && capacity && id !== counted[0].id)!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compareUrl([counted[0].id, full.id]), { waitUntil: 'networkidle' });
  const cells = page.getByRole('table', { name: '重點對照' }).getByRole('row').filter({ has: page.getByRole('rowheader', { name: '修課／名額' }) }).getByRole('cell');
  await expect(cells).toHaveText([`${counted[0].enrolled}／未公布`, `${full.enrolled}／${full.capacity} ${Math.round(100 * full.enrolled! / full.capacity!)}%`]);
  await expect(page.locator('#p-schedule .meet').first()).toBeVisible();
  await page.goto(compareUrl(await fourIds(page)), { waitUntil: 'networkidle' });
  await expect(page.locator('#p-schedule')).toBeHidden();
});

/** Opens a comparison of the two sections with `change` applied to what the browser receives. */
async function openChanged(page: Page, ids: string[], change: (offerings: Record<string, number>[], put: (value: unknown) => number, unknown: (...offerings: Record<string, number>[]) => void) => void) {
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.route('**/shortlist/compare/__data.json*', async (route) => {
    const response = await route.fetch();
    const body = await response.json() as { nodes: ({ data?: unknown[] } | null)[] };
    for (const node of body.nodes) {
      const data = node?.data;
      const offerings = data?.filter((value): value is Record<string, number> => Boolean(value) && typeof value === 'object' && 'courseCode' in value! && 'schedule' in value!) ?? [];
      if (!data || offerings.length < 2) continue;
      const put = (value: unknown) => data.push(value) - 1;
      const comparison = data.find((value): value is Record<string, number> => Boolean(value) && typeof value === 'object' && 'notes' in value! && 'items' in value!);
      const notes = () => data[comparison!.notes] as number[];
      const kind = (note: number) => data[(data[note] as { kind: number }).kind];
      // The API's own note for sections without structured times, in place of the one about the fixtures.
      change(offerings, put, (...sections) => (data[comparison!.notes] = notes().filter((note) => kind(note) !== 'schedule_unknown')) && notes().push(put({ kind: put('schedule_unknown'), offeringIds: put(sections.map(({ id }) => id)), terms: put([]), periods: put([]), day: put(null) })));
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  for (const box of await page.locator('.pick input').all()) await box.check();
  await page.locator('.compare-top').getByRole('button', { name: `比較所選 ${ids.length} 班` }).click();
  await expect(page).toHaveURL(/\/shortlist\/compare/);
}

test('the same period number at two schools is neither one time nor no difference', async ({ page }) => {
  const { courses } = await (await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '50' } })).json() as { courses: { id: string; school: string }[] };
  const pair = ['nthu', 'ntnu'].map((school) => courses.find((course) => course.school === school)!.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await openChanged(page, pair, (offerings, put) => {
    const slot = put([put({ day: put(2), periods: put([put('5')]) })]);
    // An older timetable, so neither school's clock is verified.
    // Equal credits give the differences view something to leave out.
    for (const offering of offerings) Object.assign(offering, { schedule: slot, scheduleText: put(null), term: put('113-1'), credits: put(3) });
  });
  const row = page.getByRole('table', { name: '重點對照' }).getByRole('row').filter({ has: page.getByRole('rowheader', { name: '上課時間' }) });
  await expect(row.getByRole('cell')).toHaveText(['二 第 5 節', '二 第 5 節']);
  await expect(row).not.toHaveClass(/shared/);
  await page.getByRole('button', { name: '只看差異' }).click();
  await expect(row).toBeVisible();
});

test('a period without a clock beside a verified one is not left out of the start', async ({ page }) => {
  const [first, second] = await fourIds(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openChanged(page, [first, second], ([one], put) => Object.assign(one, { schedule: put([put({ day: put(1), periods: put([put('0'), put('3')]) })]) }));
  const row = page.getByRole('table', { name: '重點對照' }).getByRole('row').filter({ has: page.getByRole('rowheader', { name: '上課時間' }) });
  await expect(row).toContainText('一 見下方');
  await expect(row).not.toContainText('一 10:10');
});

test('the times shortcut always leads somewhere, and a part it opens leads back', async ({ page }) => {
  const [current, , , older] = await fourIds(page);
  await page.setViewportSize({ width: 390, height: 844 });
  // One course at the same times in two terms: the times fold into 「全部相同」.
  await openChanged(page, [current, older], ([one, two]) => Object.assign(two, { schedule: one.schedule, scheduleText: one.scheduleText, school: one.school }));
  for (const view of ['all', 'differences']) {
    if (view === 'differences') await page.getByRole('button', { name: '只看差異' }).click();
    const links = page.locator('.phone a[href^="#"]:visible');
    for (const href of await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')!))) await expect(page.locator(href), `${view} ${href}`).toHaveCount(1);
  }
  await page.goto(compareUrl(await fourIds(page)), { waitUntil: 'networkidle' });
  const glance = page.getByRole('table', { name: '重點對照' });
  await glance.getByRole('link', { name: /^時段/ }).click();
  await page.getByRole('link', { name: '回重點對照' }).filter({ visible: true }).first().click();
  await expect(glance).toBeFocused();
  await expect(glance.getByRole('row', { name: /^教師/ })).toBeInViewport({ ratio: 1 });
});

test('the answer comes before the caveats, and an unverified clock is explained once', async ({ page }) => {
  const { courses } = await (await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '50' } })).json() as { courses: { id: string; school: string }[] };
  const pair = ['nthu', 'ntnu'].map((school) => courses.find((course) => course.school === school)!.id);
  await page.setViewportSize({ width: 1280, height: 900 });
  await openChanged(page, pair, (offerings, put) => {
    for (const offering of offerings) Object.assign(offering, { schedule: put([put({ day: put(2), periods: put([put('3')]) }), put({ day: put(4), periods: put([put('3')]) })]), scheduleText: put(null) });
  });
  const verdict = page.locator('.verdict');
  await expect(verdict).toContainText('B 鐘點未確認，與 A 在週二、週四同節次');
  expect((await verdict.boundingBox())!.y).toBeLessThan((await page.locator('.desktop .notes').boundingBox())!.y);
  await expect(page.locator('.desktop .day-note')).toHaveCount(0);
  await expect(page.locator('.desktop .notes')).not.toContainText('同節次');
});

test('equal periods in two terms are not called the same time without a verified clock', async ({ page }) => {
  const [first, second, other] = await fourIds(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await openChanged(page, [first, second, other], ([one, two, three], put) => {
    const same = { schedule: put([put({ day: put(2), periods: put([put('3')]) })]), scheduleText: put(null), school: one.school };
    Object.assign(one, same, { term: put('113-1') });
    Object.assign(two, same, { term: put('113-2') });
    Object.assign(three, same, { term: put('113-1') });
  });
  await expect(page.locator('.desktop .week-label .match-tag')).toHaveText('A、C 相同');
});

test('a section without a clock also names the ones that meet that day in other periods', async ({ page }) => {
  const { courses } = await (await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '50' } })).json() as { courses: { id: string; school: string }[] };
  const nthu = courses.filter((course) => course.school === 'nthu').slice(0, 2).map(({ id }) => id);
  const ids = [...nthu, courses.find((course) => course.school === 'ntnu')!.id];
  await page.setViewportSize({ width: 1280, height: 900 });
  await openChanged(page, ids, (offerings, put) => {
    for (const [index, offering] of offerings.entries()) {
      const period = put(index === 1 ? '7' : '3');
      Object.assign(offering, { schedule: put([put({ day: put(2), periods: put([period]) })]), scheduleText: put(null) });
    }
  });
  await expect(page.locator('.verdict')).toContainText('C 鐘點未確認，與 A 在週二同節次，與 B 在週二也無法比對');
});

test('times read from published text are a hint to check, not a clash and not unreadable', async ({ page }) => {
  const { courses } = await (await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '50' } })).json() as { courses: { id: string; school: string }[] };
  const pair = ['nthu', 'nycu'].map((school) => courses.find((course) => course.school === school)!.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await openChanged(page, pair, ([text, data], put, unknown) => {
    Object.assign(text, { schedule: put(null), scheduleText: put('T3 示範館') });
    Object.assign(data, { schedule: put([put({ day: put(2), periods: put([put('3')]) })]), scheduleText: put(null) });
    // Something equal, so the differences view has a row to leave out.
    for (const section of [text, data]) section.credits = put(3);
    unknown(text);
  });
  const answer = 'A 時段由校方原文推讀，與 B 在週二可能重疊，請核對';
  const glance = page.getByRole('table', { name: '重點對照' });
  await expect(page.locator('.together td span')).toHaveText([answer]);
  await expect(glance.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '上課時間' }) }).getByRole('cell')).toHaveText([/^二 10:10–11:00\s*原文推讀$/, '二 10:10–11:00']);
  await expect(page.locator('#p-schedule')).toContainText('A、B 10:10–11:00 可能重疊');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const main = page.locator('main');
    await expect(main.getByText(answer, { exact: true }).filter({ visible: true })).toHaveCount(1);
    for (const claim of ['上課時間重疊', '無法檢查', '時間待確認']) await expect(main.getByText(claim).filter({ visible: true }), `${width}px ${claim}`).toHaveCount(0);
    expect(await noSideScroll(page)).toBe(true);
  }
  // The reading is explained once among the notes, and stays in the differences view.
  await page.locator('.desktop .notes summary').click();
  await expect(page.locator('.desktop .notes')).toContainText(/A（.+） 的時段由校方原文推讀，尚未核實，重疊提示僅供核對。/);
  await page.getByRole('button', { name: '只看差異' }).click();
  await expect(page.locator('.verdict')).toContainText(answer);
});

for (const javaScriptEnabled of [true, false]) test(`a teacher opened from a compared course leads back to the same comparison (scripts: ${javaScriptEnabled})`, async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled, viewport: { width: 390, height: 844 } });
  try {
    const ids = await requiredIds(page);
    await page.goto(compareUrl(ids, true), { waitUntil: 'networkidle' });
    await page.locator(`.key [data-key="${ids[1]}"]`).click();
    const back = page.getByRole('link', { name: '回到並排比較（3 班・只看差異）' }).first();
    await expect(back).toHaveAttribute('href', `${compareUrl(ids, true)}#key-${ids[1]}`);
    const teacher = page.locator('.people').getByRole('link', { name: '林範例' });
    const historyTeacher = page.locator('.name-links').getByRole('link', { name: '林範例' });
    await expect(historyTeacher).toHaveAttribute('href', (await teacher.getAttribute('href'))!);
    await (javaScriptEnabled ? historyTeacher : teacher).click();
    await expect(page).toHaveURL(new RegExp(`/instructors/.*from=${ids[1]}`));
    // Narrowing the list twice keeps both ways back.
    await page.getByRole('combobox', { name: '學期' }).selectOption('114-2');
    if (!javaScriptEnabled) await page.getByRole('button', { name: '套用' }).click();
    await expect(page).toHaveURL(/[?&]term=114-2/);
    await expect(back).toHaveAttribute('href', `${compareUrl(ids, true)}#teacher-${ids[1]}`);
    await page.getByRole('link', { name: /^回到 微積分/ }).click();
    await expect(page).toHaveURL(new RegExp(`/courses/${ids[1]}[?]`));
    await expect(back).toHaveAttribute('href', `${compareUrl(ids, true)}#key-${ids[1]}`);
    await back.click();
    await expect(page).toHaveURL(`${compareUrl(ids, true)}#key-${ids[1]}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('並排比較 3 個班次');
  } finally {
    await page.close();
  }
});

test('a historical teacher who did not teach the compared section keeps its original links', async ({ page }) => {
  const ids = await requiredIds(page);
  const query = new URLSearchParams(compareFields({ ids, differences: true, at: ids[0] }));
  query.set('link', 'key');
  const course = `/courses/${ids[0]}?${query}`;
  await page.goto(course);
  // Model another teacher in the older term without changing the shared catalog.
  const history = new URL((await page.locator('.name-links a').last().getAttribute('href'))!, page.url());
  history.pathname = '/instructors/nthu/林範例';
  await page.goto(history.href, { waitUntil: 'networkidle' });
  await page.getByRole('combobox', { name: '學期' }).selectOption('114-2');
  await expect(page).toHaveURL(/[?&]term=114-2/);
  await expect(page.getByRole('link', { name: /回到並排比較/ }).first()).toHaveAttribute('href', `${compareUrl(ids, true)}#key-${ids[0]}`);
  await expect(page.getByRole('link', { name: '回到原班次' })).toHaveAttribute('href', course);
  await expect(page.getByRole('link', { name: /^回到 線性代數/ })).toHaveCount(0);
});

test('a teacher page passes a comparison on only to the section it was opened for', async ({ page }) => {
  const ids = await fourIds(page);
  const teacher = `/instructors/nthu/${encodeURIComponent('王示範')}`;
  const back = page.getByRole('link', { name: /^回到 線性代數/ });
  const fields = (at: string) => new URLSearchParams(compareFields({ ids, differences: true, at }));
  await page.goto(`${teacher}?from=${ids[0]}&${fields(ids[3])}`);
  await expect(back).toHaveAttribute('href', `/courses/${ids[0]}`);
  await page.goto(`${teacher}?from=${ids[0]}&${fields(ids[0])}&link=https://example.com`);
  await expect(back).toHaveAttribute('href', `/courses/${ids[0]}?${fields(ids[0])}`);
  await page.goto(`${teacher}?from=${ids[0]}&compare=1.x&at=1`);
  await expect(back).toHaveAttribute('href', `/courses/${ids[0]}`);
});
