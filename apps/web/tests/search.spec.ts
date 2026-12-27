import { expect, test } from '@playwright/test';
import type { Offering } from '@unicourse/api-client';
import { courseParts } from '../src/lib/result-groups';
import { API } from './servers';
import { displayMenu, openDisplay } from './display-menu';

test('focusing a partly scrolled-off save button clears the pinned result header', async ({ page }) => {
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const save = page.locator('.result .shortlist-toggle button').nth(3);
  await save.evaluate((button) => window.scrollBy(0, button.getBoundingClientRect().top + 18));
  // A tap at the centre of a partially obscured button must never jump to another page.
  if (await page.locator('.pin-saved').isVisible()) {
    expect(await save.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2)?.closest('a')?.href;
    })).toBeUndefined();
  }
  await save.focus();
  await expect(save).toBeFocused();
  await expect.poll(() => save.evaluate((button) => {
    const top = Math.max(...Array.from(document.querySelectorAll('.page-pin, .list-head'),
      (element) => element.getBoundingClientRect().bottom));
    return button.getBoundingClientRect().top >= top;
  })).toBe(true);
  await save.click({ trial: true });
});

test('searches Chinese titles, filters by school and opens the mobile details page', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('combobox', { name: /^學期/ })).toHaveValue('115-1');
  await page.getByRole('searchbox', { name: '關鍵字' }).fill('資料');
  await page.getByRole('button', { name: '搜尋' }).click();
  // The overview page also lists demo courses named 資料結構 in the ranking, so wait for the search URL.
  await page.waitForURL(/[?&]q=/);
  await expect(page.getByRole('link', { name: '資料結構' })).toHaveCount(2);
  await expect(page.getByText('共 2 班次', { exact: true })).toBeVisible();
  // Every result is the same SectionSummary row: missing seat numbers read 未公布 (and are spoken in full).
  const firstSeats = page.getByRole('article').first().locator('.seat-figure');
  await expect(firstSeats.getByText('未公布', { exact: true })).toBeVisible();
  await expect(firstSeats.getByText('修課人數與名額都未公布', { exact: true })).toHaveCount(1);
  // No dash shorthand any more, so no key for it.
  await expect(page.getByText('—＝人數與名額都未公布', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.locator('select[name=sort]')).toHaveValue('relevance');
  await page.waitForLoadState('networkidle');
  const display = displayMenu(page).locator('summary');
  const schoolChips = page.getByRole('navigation', { name: '依學校縮小範圍' });
  await expect(schoolChips).toHaveCount(0);
  await display.click();
  await page.getByRole('combobox', { name: '分組方式' }).selectOption('title');
  await expect(page).toHaveURL(/[?&]group=title(?:&|$)/);
  const grouped = page.getByRole('region', { name: '資料結構' });
  await expect(grouped.getByText('本頁 2 校、2 班')).toBeVisible();
  await expect(grouped.getByRole('article')).toHaveCount(2);
  await expect(schoolChips).toHaveCount(0);
  await display.click();
  await expect(page.getByText(/選取後篩選全部結果/)).toBeVisible();
  await schoolChips.getByRole('link', { name: '國立臺灣師範大學 1 班' }).click();
  await expect(page).toHaveURL(/[?&]school=ntnu(&|$)/);
  await expect(page.getByRole('link', { name: '資料結構' })).toHaveCount(1);
  const course = page.getByRole('article');
  // The chosen school and term are named once, in the applied-filter chips; cards leave them to their link name.
  const applied = page.getByRole('group', { name: '已套用的篩選' });
  await expect(applied.getByText(/國立臺灣師範大學/)).toBeVisible();
  await expect(course.getByText('國立臺灣師範大學')).toHaveCount(0);
  await expect(course.getByRole('link', { name: /國立臺灣師範大學 115-1/ })).toBeVisible();
  await expect(applied).toContainText(/115-1 學期/);
  await expect(course.getByText(/DEMO101/)).toBeVisible();

  await page.getByRole('link', { name: '資料結構' }).click();
  await expect(page.getByRole('heading', { name: '資料結構' })).toBeVisible();
  await expect(page.getByText('示範資料，非校方實際開課紀錄。')).toBeVisible();
  await expect(page.getByText('國立臺灣師範大學', { exact: true })).toBeVisible();
});

test('filters by term and shows snapshot v2 details', async ({ page }) => {
  await page.goto('/?q=線性&school=nthu', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '篩選', exact: true }).click();
  const term = page.getByRole('combobox', { name: /^學期/ });
  await expect(term).toHaveValue('115-1');
  await expect(page.getByRole('link', { name: '線性代數' })).toHaveCount(1);
  const card = page.getByRole('article');
  // Teacher, time, credits, 必選修 and unit are on the result itself (no disclosure to open).
  for (const detail of ['示範數學系', '3 學分', '必修', '王示範']) {
    await expect(card.getByText(detail, { exact: true })).toBeVisible();
  }
  // School and term are chosen above, so the card leaves them to the heading line and its link name.
  await expect(page.getByRole('group', { name: '已套用的篩選' })).toContainText(/國立清華大學.*115-1 學期/);
  await expect(card.getByRole('link', { name: /國立清華大學 115-1/ })).toBeVisible();
  await expect(card.getByText(/週二 第 3、4 節（10:10–11:00、11:10–12:00）/)).toBeVisible();
  // The second meeting is on the result too, and the room they share is said once.
  await expect(card.getByText(/週四 第 3 節（10:10–11:00）/)).toBeVisible();
  await expect(card.getByText('示範館 101', { exact: true })).toHaveCount(1);
  await expect(card.getByText(/班次 01/)).toBeVisible();
  // Seats read 「修課 / 名額 人」 with the fill rate; a full bar is a full class, so it needs no key.
  await expect(card.locator('.seat-figure').getByText(/^58 \/ 60 人$/)).toBeVisible();
  const share = await card.locator('.seat-figure .meter').evaluate((bar) =>
    bar.querySelector('.fill')!.getBoundingClientRect().width / bar.getBoundingClientRect().width);
  expect(share).toBeCloseTo(58 / 60);
  await expect(page.getByText(/滿格|刻線/)).toHaveCount(0);
  await expect(page.getByText('名額為匯入時資料，非即時', { exact: true })).toBeVisible();

  // fixtures/nthu-114-2.json has a 線性代數 offering too, so each term filter shows a different set.
  // With the filter panel open, menus wait for its one button.
  const apply = page.getByRole('button', { name: '套用篩選' });
  await term.selectOption('all');
  await expect(page).not.toHaveURL(/[?&]term=all(&|$)/);
  await apply.click();
  await expect(page).toHaveURL(/[?&]term=all(&|$)/);
  await expect(page.locator('select[name=term]')).toHaveValue('all');
  await expect(page.getByRole('link', { name: '線性代數' })).toHaveCount(2);
  await openDisplay(page);
  await page.getByRole('combobox', { name: /^排序/ }).selectOption('enrolled');
  await expect(page).toHaveURL(/[?&]sort=enrolled(&|$)/);
  await expect(page.locator('select[name="sort"]')).toHaveValue('enrolled');
  await expect(page.getByRole('article').first().getByText('115-1')).toBeVisible();

  if (!(await term.isVisible())) await page.getByRole('button', { name: '篩選', exact: true }).click();
  await term.selectOption('114-2');
  await apply.click();
  await expect(page).toHaveURL(/[?&]term=114-2(&|$)/);
  await expect(page.locator('select[name=term]')).toHaveValue('114-2');
  await expect(page.getByRole('link', { name: '線性代數' })).toHaveCount(1);
  await expect(card.getByRole('link', { name: /國立清華大學 114-2/ })).toBeVisible();
  await expect(card.getByText('115-1')).toHaveCount(0);

  await page.getByRole('button', { name: '篩選', exact: true }).click();
  await term.selectOption('115-1');
  await apply.click();
  await expect(page).toHaveURL(/[?&]term=115-1(&|$)/);
  await expect(page.getByRole('link', { name: '線性代數' })).toHaveCount(1);
  await page.getByRole('link', { name: '線性代數' }).click();
  await expect(page.getByRole('heading', { name: '線性代數' })).toBeVisible();
  await expect(page.getByText('Linear Algebra (Demo)')).toBeVisible();
  // Teacher, time/room and credits/必選修 are labelled lines under the title; seat counts in the tiles above
  // the fold; school fields are a definition list further down.
  const keyFacts = page.locator('.key-facts');
  await expect(keyFacts.getByText('時間地點', { exact: true })).toBeVisible();
  await expect(keyFacts).toContainText('週二 第 3、4 節');
  await expect(keyFacts).toContainText('示範館 101');
  await expect(page.getByText('3 學分', { exact: true })).toBeVisible();
  await expect(page.getByText('必修', { exact: true }).first()).toBeVisible();
  const facts = page.getByRole('group', { name: '課程重點' });
  await expect(facts.getByText('/ 60 人')).toBeVisible();
  await expect(page.locator('#extra').locator('xpath=ancestor::details')).toContainText('授課方式講授');
  await expect(page.getByRole('link', { name: '課綱' })).toBeVisible();
  // Cross-term history: 115-1 is this page, 114-2 links to its own offering.
  const history = page.getByRole('table', { name: /各學期開課與修課人數/ });
  await expect(history.getByRole('row', { name: /115-1/ })).toContainText('本頁');
  // The bar key is visible on the table itself (phones too), not packed into the column header.
  await expect(page.getByText('灰底滿格＝100%', { exact: false })).toBeVisible();
  // Numbers and the fill rate are separate columns.
  await expect(history.getByRole('columnheader', { name: '滿額率' })).toHaveCount(1);
  await expect(history.getByRole('row', { name: /114-2/ }).getByRole('link', { name: /114-2/ })).toHaveAttribute('href', /^\/courses\/\d+$/);

  // The course page breadcrumb leads to the department page.
  await page.getByRole('navigation', { name: '所在位置' }).getByRole('link', { name: '示範數學系' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '示範數學系' })).toBeVisible();
  await page.goto('/?school=nthu&term=115-1&department=示範數學系');
  await page.getByRole('button', { name: '篩選', exact: true }).click();
  const department = page.getByLabel('開課單位', { exact: true });
  await expect(department).toBeVisible();
  await expect(department).toHaveValue('示範數學系');
  await department.fill('數學');
  await apply.click();
  await expect(page.getByRole('link', { name: '移除篩選：示範數學系' })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(1);
});

test('uses one result list with a sticky column header and keeps all parts inside the phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?q=線性&school=nthu&term=all', { waitUntil: 'networkidle' });
  const navSearch = page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '前往查課' });
  await expect(navSearch).toHaveAttribute('href', '#course-keyword');
  // The same SectionSummary rows as on phones, laid out in one line each under a header row with the same tracks.
  const list = page.locator('.results-list');
  const header = list.locator('.list-head');
  await expect(header).toBeVisible();
  await expect(header).toHaveCSS('position', 'sticky');
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article').first().getByRole('heading')).toContainText('線性代數');
  const schedule = page.getByRole('article').first().getByText(/第 3、4 節/);
  await expect(schedule).toBeVisible();
  expect(await schedule.evaluate((element) => element.closest('a'))).toBeNull();
  // Each column heading sits over its fact: the 修課／名額 header starts where the seat figures start.
  const seatsHeader = header.getByRole('link', { name: /^修課／名額/ });
  const headerBox = await seatsHeader.boundingBox();
  const seatBox = await page.getByRole('article').first().locator('.seat-figure').boundingBox();
  expect(Math.abs((headerBox?.x ?? 0) - (seatBox?.x ?? 999))).toBeLessThan(4);
  // Per-row labels are spoken, not shown, under the header.
  await expect(page.getByRole('article').first().getByText('時間地點', { exact: true })).toHaveCSS('clip-path', 'inset(50%)');
  await expect(page.getByText('名額為匯入時資料，非即時')).toBeInViewport();
  // Sorting from the header row: 修課／名額 sorts by enrolment (largest first) and says so.
  await expect(seatsHeader).toHaveAccessibleName(/切換為修課人數高到低/);
  await expect(seatsHeader).not.toHaveAttribute('aria-current', 'true');
  await seatsHeader.click();
  await expect(page).toHaveURL(/[?&]sort=enrolled(&|$)/);
  await expect(header.getByRole('link', { name: /^修課／名額\s*・修課人數高到低\s*（目前排序）$/ })).toBeVisible();
  await expect(displayMenu(page).locator('summary')).toContainText('修課人數高到低');
  await expect(page.getByRole('article').first()).toContainText('58 / 60');
  await openDisplay(page);
  await page.getByRole('combobox', { name: '分組方式' }).selectOption('term');
  await expect(page.getByRole('heading', { level: 2, name: /^114-2 學期/ })).toContainText('本頁 1 班');
  await header.getByRole('link', { name: /^課程/ }).click();
  await expect(page).toHaveURL(/[?&]sort=title(&|$)/);
  await openDisplay(page);
  await expect(page.getByRole('combobox', { name: '組內排序' })).toHaveValue('title');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/[?&]group=term(&|$)/);
  await expect(page.getByRole('heading', { level: 2, name: /^114-2 學期/ })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(header).toBeHidden();
  await expect(page.getByRole('article')).toHaveCount(2);
  // Narrow rows show the same facts with visible labels.
  await expect(page.getByRole('article').first().getByText('時間地點', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/terms');
  await expect(page.getByRole('searchbox', { name: '跨校查課關鍵字' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(navSearch).toHaveAttribute('href', '/#course-keyword');
  await navSearch.click();
  await expect(page).toHaveURL('/#course-keyword');
  await expect(page.getByRole('searchbox', { name: '關鍵字' })).toBeInViewport();
});

test('keeps global filters on pagination redirects and offers applicable empty-state actions', async ({ page }) => {
  await page.goto('/?q=線性&school=nthu&term=all&sort=title&page=9');
  await expect(page).toHaveURL('/?q=%E7%B7%9A%E6%80%A7&school=nthu&term=all&sort=title');
  await expect(page.getByText('共 2 班次')).toBeVisible();
  await page.goto('/?q=zzzz-no-such-course&term=all');
  await expect(page.getByRole('status')).toContainText('0 班次');
  const results = page.getByRole('region', { name: '搜尋結果' });
  await expect(page.getByRole('heading', { level: 1, name: '查無「zzzz-no-such-course」' })).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(1);
  await expect(results.getByRole('link', { name: '查全部學期' })).toHaveCount(0);
  await expect(results.getByRole('searchbox', { name: '關鍵字' })).toHaveValue('zzzz-no-such-course');
  await expect(page.getByText(/0 班次.*所有學校.*全部學期/)).toBeVisible();
  await expect(results.getByText(/較短的課名/)).toBeVisible();
  // The empty state keeps the same form: the visible 關鍵字 label and the same 「搜尋」 button.
  await expect(results.getByText('關鍵字', { exact: true })).toBeVisible();
  await expect(results.getByRole('button', { name: '搜尋', exact: true })).toBeVisible();
  await expect(results.getByRole('link', { name: /zzzz/ })).toHaveCount(0);
  await expect(results.getByRole('link', { name: '資料結構', exact: true })).toBeVisible();
  await results.locator('.advanced summary').filter({ hasText: '更多篩選' }).click();
  await expect(results.getByLabel('開課單位', { exact: true })).toBeVisible();
  // Nothing to sort without results.
  await expect(results.getByLabel('排序', { exact: true })).toHaveCount(0);
  await expect(results.getByRole('link', { name: '看所有學校' })).toBeVisible();
  await results.getByRole('button', { name: '清除關鍵字' }).click();
  await expect(results.getByRole('searchbox')).toHaveValue('');
  await expect(results.getByRole('searchbox')).toBeFocused();
  // Still the search page (with no hits), so the header's search shortcut keeps marking the location.
  await expect(page.getByRole('link', { name: '前往查課' })).toHaveAttribute('aria-current', 'location');
  await page.goto('/?q=zzzz&school=nthu&term=115-1');
  await expect(results.getByRole('combobox', { name: '學校' })).toHaveValue('nthu');
  await expect(results.getByText(/全部學期都查無符合的班次/)).toBeVisible();
  await expect(results.getByRole('link', { name: /保留關鍵字，清除篩選|查全部學期|改搜所有學校/ })).toHaveCount(0);
  await page.goto('/?q=線性代數錯&term=all');
  await results.getByRole('link', { name: '線性代數 2 班', exact: true }).click();
  await expect(results.getByRole('article')).toHaveCount(2);
  await expect(results.getByRole('link', { name: /^線性代數/ })).toHaveCount(2);
});

test('submits a search and persists the SSR theme without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, colorScheme: 'light' });
  const page = await context.newPage();
  try {
    await page.goto('/');
    const ranking = page.getByRole('region', { name: /^累計修課人數排行/ });
    await ranking.getByLabel('排行範圍').selectOption('nthu');
    await ranking.getByRole('button', { name: '套用', exact: true }).click();
    await expect(page).toHaveURL(/rank_school=nthu/);
    const nav = page.getByRole('navigation', { name: '主要導覽' });
    await nav.getByRole('button', { name: '切換為深色主題' }).click();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(10, 10, 10)');
    await page.getByRole('searchbox', { name: '關鍵字' }).fill('資料');
    await page.getByRole('button', { name: '查全部學期', exact: true }).click();
    await expect(page.getByRole('heading', { name: '搜尋「資料」' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: '學期' })).toHaveValue('all');
    await openDisplay(page);
    await page.getByRole('combobox', { name: '排序' }).selectOption('enrolled');
    await page.getByRole('button', { name: '搜尋', exact: true }).click();
    await expect(page).toHaveURL(/[?&]sort=enrolled(&|$)/);
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(10, 10, 10)');
    await nav.getByRole('button', { name: '切換為淺色主題' }).click();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.getByRole('heading', { name: '搜尋「資料」' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('preserves search terms typed before hydration', async ({ page }) => {
  const hydration = Promise.withResolvers<void>();
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() === 'script') await hydration.promise;
    await route.continue();
  });
  try {
    await page.goto('/?q=zzzz&term=all', { waitUntil: 'commit' });
    const keyword = page.getByRole('searchbox', { name: '關鍵字' });
    await expect(keyword).toHaveValue('zzzz');
    await keyword.fill('線性代數');
    hydration.resolve();
    await page.waitForLoadState('networkidle');
    await expect(keyword).toHaveValue('線性代數');
    await page.getByRole('button', { name: '搜尋', exact: true }).click();
    await expect(page.getByRole('heading', { name: '搜尋「線性代數」' })).toBeVisible();
  } finally {
    hydration.resolve();
  }
});

test('school, term and sort menus keep the keyboard focus and the new result is announced', async ({ page }) => {
  // Sorting applies at once. School and term belong to the form and wait for its button.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  const status = page.locator('p.sr-only[role=status]');
  await expect(status).toContainText('全部學期');
  const sort = page.getByRole('combobox', { name: '排序' });
  await openDisplay(page);
  await sort.focus();
  await sort.selectOption('enrolled');
  await expect(page).toHaveURL(/[?&]sort=enrolled(&|$)/);
  await expect(status).toContainText('依修課人數高到低');
  // The menu closes over the new order, and its button, which names that order, takes the focus.
  await expect(sort).toBeHidden();
  await expect(displayMenu(page).locator('summary')).toBeFocused();
  await expect(displayMenu(page).locator('summary')).toContainText('修課人數高到低');

  const term = page.getByRole('combobox', { name: /^學期/ });
  await term.focus();
  await term.selectOption('114-2');
  await expect(term).toBeFocused();
  await expect(page).not.toHaveURL(/term=114-2/);
  await page.getByRole('button', { name: '搜尋', exact: true }).click();
  await expect(page).toHaveURL(/term=114-2/);
  await expect(status).toContainText('114-2');

  // Without results the form moves into the empty state, and back again.
  const school = page.getByRole('combobox', { name: /^學校/ });
  await page.goto('/?q=線性&term=114-2&school=nthu', { waitUntil: 'networkidle' });
  await school.focus();
  await school.selectOption('nycu');
  await expect(school).toBeFocused();
  await page.getByRole('button', { name: '搜尋', exact: true }).click();
  await expect(status).toContainText('0 班次');
  await school.selectOption('nthu');
  await page.getByRole('button', { name: '搜尋', exact: true }).click();
  await expect(page).toHaveURL(/school=nthu/);
  await expect(status).toContainText('國立清華大學');
});

test('enrolment bars share one track, so their lengths compare across rows', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/?term=all');
    // The small fixture contains one published quota. Compare the exact same row
    // with and without its status, which used to change the track width.
    const figure = page.locator('.results-list .seat-figure').filter({ hasText: '接近額滿' }).first();
    const meter = figure.locator('.meter');
    await expect(meter).toBeVisible();
    // Capture both widths on the same DOM node. Removing the badge also
    // removes the visible text used to locate this particular figure.
    const [before, after] = await figure.evaluate((row) => {
      const bar = row.querySelector('.meter')!;
      const width = bar.getBoundingClientRect().width;
      row.querySelector('.status')!.remove();
      return [width, bar.getBoundingClientRect().width];
    });
    expect(before).toBeGreaterThan(0);
    expect(after).toBe(before);
  }
});

test('the saved row leads to the shortlist, and coming back restores the place and the focus', async ({ page }) => {
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const results = page.getByRole('region', { name: '搜尋結果' });
  const row = results.getByRole('article').nth(2);
  const id = await row.locator('[data-offering]').getAttribute('data-offering');
  const opened = page.locator(`[data-offering="${id}"]`);
  await row.getByRole('button', { name: /^加入候選/ }).click();
  const pinned = row.getByRole('link', { name: '看候選清單（1 班）' });
  await pinned.scrollIntoViewIfNeeded();
  await expect(pinned).toBeInViewport();
  const scroll = await page.evaluate(() => Math.round(window.scrollY));
  // A plain DOM click records the exact position without Playwright auto-scrolling.
  await pinned.evaluate((link: HTMLAnchorElement) => link.click());
  await expect(page).toHaveURL('/shortlist');
  await page.getByRole('link', { name: /回到搜尋結果/ }).click();
  await expect(opened).toBeFocused();
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(scroll);

  // The browser's own Back does the same.
  await pinned.click();
  await expect(page).toHaveURL('/shortlist');
  await page.goBack();
  await expect(opened).toBeFocused();

  // Nothing used yet: the first section in view.
  await page.goto('/?term=all&sort=title', { waitUntil: 'networkidle' });
  await results.getByRole('link', { name: '候選 1 班，查看全部候選' }).click();
  await expect(page).toHaveURL('/shortlist');
  await page.goBack();
  await expect(results.getByRole('article').first().locator('[data-offering]')).toBeFocused();
});

test('an empty search without a keyword counts the sections found by clearing every filter', async ({ page, request }) => {
  const total = async (params: Record<string, string>) => (await (await request.get(`${API}/api/courses/search`, { params })).json()).total;
  const department = '不存在的單位';
  await page.goto(`/?school=nthu&term=115-1&department=${department}`);
  const results = page.getByRole('region', { name: '搜尋結果' });
  await expect(results.getByRole('link', { name: `清除篩選 ${await total({})} 班` })).toHaveAttribute('href', '/?term=all');
  await expect(results.getByRole('link', { name: `改搜所有學校 ${await total({ term: '115-1' })} 班` })).toBeVisible();
  // A known empty alternative should not be presented as a way out.
  await page.goto('/?q=zzzz&term=115-1');
  await expect(results.getByRole('link', { name: /查全部學期/ })).toHaveCount(0);
  await expect(results.getByText(/全部學期都查無符合的班次/)).toBeVisible();
  await expect(results.getByRole('link', { name: /清除篩選/ })).toHaveCount(0);
});

test('meeting, credits and availability use the full result set, including on a no-JS submission', async ({ browser }) => {
  for (const javaScriptEnabled of [true, false]) {
    const page = await browser.newPage({ javaScriptEnabled, viewport: { width: 390, height: 844 } });
    try {
      await page.goto('/?school=nthu&term=all', { waitUntil: 'networkidle' });
      const form = page.getByRole('search');
      if (javaScriptEnabled) await page.getByRole('button', { name: '篩選', exact: true }).click();
      else await form.locator('.advanced summary').click();
      await form.getByLabel('星期').selectOption('2');
      await form.getByLabel('節次代號').fill('4');
      await form.getByLabel('學分', { exact: true }).fill('3');
      await form.getByLabel('匯入時尚有名額').check();
      await form.getByRole('button', { name: '套用篩選' }).click();
      await expect(page.getByText('共 1 班次', { exact: true })).toBeVisible();
      await expect(page.getByRole('article')).toContainText('線性代數');
      await expect(page.getByRole('link', { name: '移除篩選：週二' })).toBeVisible();
      await page.goto('/?q=線性代數&term=all&school=nthu&day=4&period=4&openSeats=true');
      await expect(page.getByRole('heading', { level: 1 })).toContainText('查無');
      await expect(form).toContainText('有 2 班符合基本條件');
      await expect(form).toContainText('請確認學校使用的節次代號');
      const clear = page.getByRole('link', { name: '不限時段、學分與名額 2 班' });
      await clear.click();
      await expect(page.getByText('共 2 班次', { exact: true })).toBeVisible();
      await expect(page).toHaveURL(/school=nthu&term=all$/);
    } finally {
      await page.close();
    }
  }
});

test('invalid optional filters have their own recovery action', async ({ page }) => {
  await page.goto('/?q=線性&day=8');
  await expect(page.getByRole('heading', { name: '請檢查進階條件' })).toBeVisible();
  await page.getByRole('link', { name: '清除時段、學分與名額條件' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('線性');
  await expect(page.getByRole('article').first()).toBeVisible();
});

test('clearing the times, credits and seats keeps the teacher the button does not name', async ({ page }) => {
  await page.goto('/?q=線性代數&school=nthu&term=115-1&instructor=王示範&period=3、4&credits=3');
  await expect(page.getByRole('link', { name: '改查第 3 節' })).toHaveAttribute('href', /instructor=.*period=3/);
  await page.getByRole('link', { name: '清除時段、學分與名額條件' }).click();
  await expect(page.getByRole('link', { name: '移除篩選：教師 王示範' })).toBeVisible();
  await expect(page.locator('.results-list article')).toContainText('王示範');
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ q: '線性代數', school: 'nthu', term: '115-1', instructor: '王示範' });
  // The recovery that does name the teacher still takes it off.
  await page.goto('/?q=線性代數&school=nthu&term=115-1&instructor=王示範&day=5');
  await page.getByRole('link', { name: /^不限教師、時段、學分與名額/ }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has('instructor'));
});

test('a hidden invalid credit filter can be corrected after a keyword search', async ({ page }) => {
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const form = page.getByRole('search');
  await page.getByRole('button', { name: '篩選', exact: true }).click();
  await form.getByLabel('學分', { exact: true }).fill('-1');
  await form.getByRole('button', { name: '篩選', exact: true }).click();
  await expect(form.locator('[name=credits]')).toBeHidden();
  await form.getByRole('searchbox').fill('線性');
  await form.getByRole('searchbox').press('Enter');
  await expect(page.getByRole('heading', { name: '請檢查進階條件' })).toBeVisible();
  await page.getByRole('link', { name: '清除時段、學分與名額條件' }).click();
  await expect(form.getByRole('searchbox')).toHaveValue('線性');
  await expect(page.getByRole('article').first()).toBeVisible();
});

test('arrowing through schools and editing advanced filters wait for confirmation', async ({ page }) => {
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  const form = page.getByRole('search');
  await page.getByRole('button', { name: '篩選', exact: true }).click();
  const school = form.getByLabel('學校', { exact: true });
  const start = page.url();
  await school.press('ArrowDown');
  await school.press('ArrowDown');
  await school.press('Escape');
  await expect(school).toHaveValue('');
  await expect(page).toHaveURL(start);
  await school.press('ArrowDown');
  const value = await school.inputValue();
  await school.press('Enter');
  await expect(page).toHaveURL(start);
  await form.getByRole('button', { name: '套用篩選' }).click();
  await expect(page).toHaveURL(new RegExp('school=' + value));
  await page.goto('/?school=nthu&term=115-1', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '篩選', exact: true }).click();
  await form.getByLabel('星期').selectOption('2');
  await form.getByLabel('學期', { exact: true }).selectOption('all');
  await expect(form.getByRole('status')).toContainText('結果尚未更新');
  await expect(page).toHaveURL('/?school=nthu&term=115-1');
  await form.getByRole('button', { name: '套用篩選' }).click();
  await expect(page).toHaveURL(/term=all.*day=2/);
  await expect(form.getByRole('status')).toHaveCount(0);
});

test('a new tab can resume a cached search at a saved local section', async ({ page, context }) => {
  await page.goto('/?q=線性&school=nthu&term=all', { waitUntil: 'networkidle' });
  const card = page.getByRole('article').last();
  const id = await card.locator('[data-offering]').getAttribute('data-offering');
  await card.getByRole('button', { name: /^加入候選/ }).click();
  await expect(card.getByRole('button', { name: /^移出候選/ })).toBeVisible();
  const next = await context.newPage();
  await next.goto('/shortlist');
  await next.getByRole('link', { name: /接續這個瀏覽器/ }).click();
  await expect(next).toHaveURL(page.url());
  await expect(next.locator(`[data-offering="${id}"]`)).toBeFocused();
  await next.close();
});

test('editing a department holds the sort and an empty result keeps its own return link', async ({ page }) => {
  await page.goto('/?school=nthu&term=all&q=線性', { waitUntil: 'networkidle' });
  const start = page.url();
  const form = page.getByRole('search');
  await page.getByRole('button', { name: '篩選', exact: true }).click();
  await form.getByLabel('開課單位').fill('不存在的學系');
  await expect(form.getByRole('status')).toContainText('結果尚未更新');
  await openDisplay(page);
  await page.getByRole('combobox', { name: '排序' }).selectOption('title');
  await expect(page).toHaveURL(start);
  await form.getByRole('button', { name: '套用篩選' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('查無');
  const empty = page.url();
  expect(new URL(empty).searchParams.get('sort')).toBe('title');
  await page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: /候選清單/ }).click();
  await expect(page.getByRole('link', { name: /回到搜尋結果/ })).toContainText('不存在的學系・0 班次');
  await page.getByRole('link', { name: /回到搜尋結果/ }).click();
  await expect(page).toHaveURL(empty);
  await expect(form.getByLabel('開課單位')).toHaveValue('不存在的學系');
});

test('jumping to a page keeps the draft separate from the applied search', async ({ page }) => {
  // The demo catalog fits on one page. Give it a second page to expose the real jump form.
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  await page.route('**/__data.json*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const data = body.nodes.at(-1).data;
    const search = data[data[0].content];
    search.page = search.totalPages = data.push(2) - 1;
    await route.fulfill({ response, json: body });
  }, { times: 1 });
  const form = page.getByRole('search');
  const keyword = form.getByRole('searchbox');
  await keyword.fill('線性');
  await keyword.press('Enter');
  const pager = page.getByRole('navigation', { name: '班次分頁（結果後）' });
  await pager.getByText('跳頁').click();
  await keyword.fill('資料結構');
  await pager.getByRole('spinbutton', { name: '頁碼' }).fill('1');
  await pager.getByRole('button', { name: '前往' }).click();
  await expect(page).toHaveURL(/[?&]page=1(&|$)/);
  await expect(keyword).toHaveValue('資料結構');
  await expect(form.getByRole('status')).toContainText('結果尚未更新');
  await openDisplay(page);
  await page.getByRole('combobox', { name: '排序' }).selectOption('title');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('線性');
  await keyword.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('資料結構');
  await expect(page).toHaveURL(/sort=title/);
  await expect(form.getByRole('status')).toHaveCount(0);
});

test('jumping to results keeps unapplied changes visible when returning to the form', async ({ page }) => {
  await page.goto('/?school=nthu&term=all&q=線性', { waitUntil: 'networkidle' });
  const form = page.getByRole('search');
  await page.getByRole('button', { name: '篩選', exact: true }).click();
  await form.getByLabel('開課單位').fill('示範數學系');
  await page.getByRole('link', { name: '看結果' }).click();
  await expect(page.locator('#search-results')).toBeFocused();
  await expect(form.getByRole('status')).toContainText('結果尚未更新');
  await expect(form.getByLabel('開課單位')).toHaveValue('示範數學系');
});

test('the home page resumes a cached search without displaying the keyword', async ({ page, context }) => {
  await page.goto('/?school=nthu&term=all&q=線性&sort=title', { waitUntil: 'networkidle' });
  const next = await context.newPage();
  await next.goto('/');
  const resume = next.getByRole('link', { name: '接續上次搜尋' });
  await expect(resume).toHaveText('接續上次搜尋');
  await expect(resume).toHaveAccessibleDescription(/全部學期・第 1 頁/);
  await expect(next.locator('#resume-info')).not.toContainText('線性');
  await resume.click();
  await expect(next).toHaveURL(page.url());
  await expect(next.getByRole('searchbox')).toHaveValue('線性');
  await next.close();
});

test('desktop course navigation can search directly without an intermediate page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/schools/nthu', { waitUntil: 'networkidle' });
  const nav = page.getByRole('navigation', { name: '主要導覽' });
  const query = nav.getByRole('searchbox', { name: '跨校查課關鍵字' });
  await query.fill('資料結構');
  await query.press('Enter');
  await expect(page.getByRole('heading', { name: '搜尋「資料結構」' })).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(1);
  await expect(page.getByRole('article')).toHaveCount(2);
});

test('a school facet cannot silently submit a draft on the next menu change', async ({ page }) => {
  await page.goto('/?q=資料&term=all', { waitUntil: 'networkidle' });
  const form = page.getByRole('search');
  const filters = form.getByRole('button', { name: '篩選', exact: true });
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('article').first()).toBeInViewport();
  await filters.click();
  await form.getByRole('searchbox').fill('線性');
  await form.getByLabel('學分', { exact: true }).fill('6');
  await openDisplay(page);
  const applied = page.url();
  const facet = page.locator('.quick-filters a').first();
  const school = new URL((await facet.getAttribute('href'))!, applied).searchParams.get('school');
  expect(school).toBeTruthy();
  await facet.click();
  await expect(form.locator('[name=school]')).toHaveValue(school!);
  await expect(page).toHaveURL(applied);
  await expect(form.getByRole('status')).toContainText('結果尚未更新');
  await form.getByLabel('學期', { exact: true }).selectOption('115-1');
  await expect(page).toHaveURL(applied);
  await expect(form.getByRole('searchbox')).toHaveValue('線性');
  await form.getByRole('link', { name: '放棄修改' }).click();
  await expect(form.getByRole('searchbox')).toHaveValue('資料');
  await expect(form.getByRole('status')).toHaveCount(0);
  await expect(form.locator('[name=credits]')).toHaveValue('');
});

test('resuming from home in the same tab returns to the last section', async ({ page }) => {
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const title = page.locator('article [data-offering]').last();
  const id = await title.getAttribute('data-offering');
  await title.click();
  await page.waitForURL(/courses\/\d+/);
  await page.goto('/');
  await page.getByRole('link', { name: '接續上次搜尋' }).click();
  await expect(page).toHaveURL('/?term=all');
  await expect(page.locator(`[data-offering="${id}"]`)).toBeFocused();
  await expect(title).toBeInViewport();
});

test('a keyboard shortcut bypasses both the header and the filter controls when there are results', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/?term=all', { waitUntil: 'networkidle' });
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: '跳至主要內容' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: '跳至查課結果' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#search-results')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#search-results :focus')).toBeInViewport();
  }
  await page.goto('/?q=zzzz-no-such-course');
  await expect(page.getByRole('link', { name: '跳至查課結果' })).toHaveCount(0);
});

test('returning to a teacher link does not recenter the partly visible course card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 550 });
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const card = page.locator('.result:has(.teachers a)').nth(2);
  const teacher = card.locator('.teachers a').first();
  for (const via of ['link', 'back']) {
    await teacher.evaluate((a) => window.scrollBy(0, a.getBoundingClientRect().top - 57));
    const before = await page.evaluate(() => window.scrollY);
    expect((await card.locator('[data-offering]').boundingBox())!.y).toBeLessThan(0);
    // Tap at the actual reading position without Playwright scrolling the link into its preferred margins.
    const box = (await teacher.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForURL(/\/instructors\//);
    if (via === 'link') await page.getByRole('link', { name: /回到搜尋結果/ }).first().click();
    else await page.goBack();
    await expect(teacher).toBeFocused();
    expect(Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThanOrEqual(1);
  }
});

test('a direct home visit resumes the newest successful search and its reading position in the same tab', async ({ page }) => {
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  await page.locator('.result [data-offering]').first().click();
  await page.waitForURL(/courses\/\d+/);
  await page.goto('/?term=all&sort=title', { waitUntil: 'networkidle' });
  const current = page.url();
  const y = await page.evaluate(() => {
    window.scrollTo(0, 620);
    return window.scrollY;
  });
  expect(y).toBeGreaterThan(0);
  await page.goto('/', { waitUntil: 'networkidle' });
  const link = page.getByRole('link', { name: '接續上次搜尋' });
  await expect(link).toHaveAttribute('href', '/?term=all&sort=title');
  await link.click();
  await expect(page).toHaveURL(current);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
});

test('sections of one title are read by term, then by course, and only a long group folds its older terms', () => {
  const row = (term: string, school: string, courseCode: string, credits: number | null = 3) =>
    ({ term, school, schoolName: school, courseCode, credits, requirement: 'required' }) as unknown as Offering;
  const rows = [row('113-2', 'nthu', 'A'), row('115-1', 'nthu', 'A'), row('115-1', 'ntnu', 'B', 2), row('115-1', 'nthu', 'A'), row('115-1', 'ntnu', 'B', null)];
  const [newest, older] = courseParts(rows);
  expect([newest.term, newest.folded, newest.schools, newest.count]).toEqual(['115-1', false, 2, 4]);
  expect([older.term, older.folded, older.schools, older.count]).toEqual(['113-2', true, 1, 1]);
  // What the sections share is said above them only when all of them agree.
  expect(newest.parts.map(({ courseCode, credits, rows }) => [courseCode, credits, rows.length])).toEqual([['A', '3 學分・必修', 2], ['B', null, 2]]);
  expect(courseParts(rows.slice(0, 4)).map(({ folded }) => folded)).toEqual([false, false]);
});

test('a course group says what its sections share once, and returning to an older one opens its term again', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The fixtures hold two sections of this course: repeat the newer one on the way to the browser to make a long group.
  await page.route('**/__data.json*', async (route) => {
    const response = await route.fetch();
    const lines = (await response.text()).split('\n').map((line) => {
      if (!line.trim()) return line;
      const message = JSON.parse(line);
      for (const flat of [message.data, ...(message.nodes ?? []).map((node: { data?: unknown[] } | null) => node?.data)]) {
        if (!Array.isArray(flat)) continue;
        const result = flat.find((value) => value && typeof value === 'object' && 'courses' in value && 'total' in value);
        const courses = result && flat[result.courses] as number[];
        const newer = courses?.find((at: number) => flat[flat[at].term] === '115-1');
        if (!courses || newer === undefined) continue;
        for (let i = 0; i < 4; i++) courses.push(flat.push({ ...flat[newer], id: flat.push(String(9_000_000 + i)) - 1, classCode: flat.push(`9${i}`) - 1 }) - 1);
      }
      return JSON.stringify(message);
    });
    await route.fulfill({ response, body: lines.join('\n') });
  });
  await page.goto('/?q=線性代數&term=all', { waitUntil: 'networkidle' });
  await openDisplay(page);
  await page.getByRole('combobox', { name: '分組方式' }).selectOption('title');
  const group = page.getByRole('region', { name: '線性代數' });
  await expect(group.getByRole('heading', { level: 3 })).toHaveText(/^清華 115-1 DEMO201/);
  await expect(group.getByRole('article')).toHaveCount(5);
  const row = group.getByRole('article').last();
  await expect(row.getByRole('heading', { level: 4 })).toHaveText('班次 93');
  await expect(row.locator('.meta')).toHaveCount(0);
  await expect(row.locator('.credits')).toBeHidden();
  const older = group.locator('details.older');
  await expect(older.locator('summary')).toHaveText('114-2 學期 1 班');
  await older.locator('summary').click();
  const title = older.locator('[data-offering]');
  await expect(title).toHaveAccessibleName(/^班次 \S+ 線性代數（國立清華大學 114-2/);
  // One line holds the section and its teacher, with a full target each.
  const [name, teacher] = [(await title.boundingBox())!, (await older.locator('.teachers a').first().boundingBox())!];
  expect(Math.min(name.height, teacher.height)).toBeGreaterThanOrEqual(43.9);
  expect(Math.abs(name.y - teacher.y)).toBeLessThan(6);
  expect(name.x + name.width).toBeLessThanOrEqual(teacher.x);
  await title.click();
  await page.waitForURL(/\/courses\/\d+/);
  await page.getByRole('link', { name: /回到搜尋結果/ }).first().click();
  await expect(older).toHaveAttribute('open', '');
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport();
});

test('large text keeps the filter button and the applied term on one row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '24px'; }));
  await page.goto('/?q=線性代數', { waitUntil: 'networkidle' });
  const button = (await page.getByRole('button', { name: '篩選', exact: true }).boundingBox())!;
  const chip = (await page.getByRole('group', { name: '已套用的篩選' }).getByRole('link').first().boundingBox())!;
  expect(Math.abs(button.y - chip.y)).toBeLessThan(4);
  expect(button.x + button.width).toBeLessThanOrEqual(chip.x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('choosing an order closes its menu before the results arrive, for pointer and keyboard alike', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  const held = Promise.withResolvers<void>();
  await page.route('**/__data.json*', async (route) => { await held.promise; await route.continue(); });
  const summary = displayMenu(page).locator('summary');
  await openDisplay(page);
  const sort = page.getByRole('combobox', { name: '排序' });
  await sort.focus();
  await sort.selectOption('enrolled');
  await expect(page.locator('.pin-context')).toHaveText('搜尋中…');
  await expect(page.locator('.pin-context')).toBeInViewport({ ratio: 1 });
  await expect(sort).toBeHidden();
  await expect(summary).toBeFocused();
  held.resolve();
  await expect(page).toHaveURL(/[?&]sort=enrolled(&|$)/);
  // Arrow presses only choose. Leaving the menu's field applies, and the focus is never lost to the page.
  await openDisplay(page);
  await sort.focus();
  await sort.press('Home');
  await expect(page).toHaveURL(/[?&]sort=enrolled(&|$)/);
  await sort.press('Tab');
  await expect(page).not.toHaveURL(/sort=enrolled/);
  await expect(sort).toBeHidden();
  await expect(summary).toBeFocused();
});

test('a column heading used during an edit shows that its order is waiting', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  const start = page.url();
  await page.getByRole('searchbox').fill('資料');
  await page.locator('.list-head').getByRole('link', { name: /^修課／名額/ }).click();
  const sort = page.getByRole('combobox', { name: '排序' });
  await expect(sort).toBeFocused();
  await expect(sort).toHaveValue('enrolled');
  await expect(page).toHaveURL(start);
  await page.getByRole('button', { name: '套用篩選' }).click();
  await expect(page).toHaveURL(/sort=enrolled/);
});

test('applying the phone filters folds the panel, also when nothing was changed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  const panel = page.getByRole('button', { name: '篩選', exact: true });
  await panel.click();
  await expect(panel).toHaveAttribute('aria-expanded', 'true');
  // A value set without an input event, as some keyboards and assistive tools do.
  await page.getByRole('combobox', { name: '星期' }).evaluate((menu: HTMLSelectElement) => { menu.value = '2'; });
  await page.getByRole('button', { name: '套用篩選' }).click();
  await expect(page).toHaveURL(/day=2/);
  await expect(panel).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('article').first()).toBeInViewport({ ratio: 1 });
});

test('filters sent while a new order is still loading replace it and fold the panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  const held = Promise.withResolvers<void>();
  await page.route((url) => url.pathname.endsWith('__data.json') && !url.searchParams.has('day', '2'), async (route) => {
    await held.promise;
    await route.continue().catch(() => {});
  });
  await openDisplay(page);
  await page.getByRole('combobox', { name: '排序' }).selectOption('enrolled');
  await expect(page.locator('.pin-context')).toHaveText('搜尋中…');
  await expect(page.locator('.pin-context')).toBeVisible();
  const panel = page.locator('.toggle-filters');
  await panel.click();
  await page.getByRole('combobox', { name: '星期' }).selectOption('2');
  // The button reads 「搜尋中…」 while the first search is under way.
  await page.locator('.advanced-apply').click();
  await expect(page).toHaveURL(/day=2/);
  await expect(panel).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('結果尚未更新')).toHaveCount(0);
  await expect(page.getByRole('group', { name: '已套用的篩選' })).toContainText('週二');
  held.resolve();
});

for (const [name, query, size] of [['one result', '/?q=DEMO202&term=115-1', '16px'], ['very large text', '/?q=線性&term=all', '32px']] as const) {
  test(`loading is said beside the list with ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((value) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = value; }), size);
    await page.goto(query, { waitUntil: 'networkidle' });
    const held = Promise.withResolvers<void>();
    await page.route('**/__data.json*', async (route) => { await held.promise; await route.continue().catch(() => {}); });
    await openDisplay(page);
    await page.getByRole('combobox', { name: '排序' }).selectOption('enrolled');
    await expect(page.locator('.result-top, .page-pin').getByText(/^搜尋中/).filter({ visible: true })).toHaveCount(1);
    held.resolve();
  });
}

test('an abbreviation that finds nothing here still counts what a wider search finds', async ({ page }) => {
  await page.goto('/?q=線代&school=ntnu&term=115-1', { waitUntil: 'networkidle' });
  await expect(page.getByRole('article')).toHaveCount(0);
  await page.getByRole('link', { name: /^改搜所有學校 \d+ 班/ }).click();
  await expect(page.getByRole('article').first()).toContainText('線性代數');
});
