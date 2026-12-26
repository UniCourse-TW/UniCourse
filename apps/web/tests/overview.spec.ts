import { expect, test } from '@playwright/test';
import { API, WEB } from './servers';

test('marks sign-in as current, keeps error pages neutral and shows progress during client navigation', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: '主要導覽' });
  const login = nav.getByRole('link', { name: '登入／註冊' });
  const progress = page.locator('.site-header .progress');
  await page.goto('/auth?next=%2Fschools');
  await expect(login).toHaveAttribute('href', '/auth?next=%2Fschools');
  await expect(login).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('.tabs [aria-current]')).toHaveCount(0);

  expect((await page.goto('/courses/999999999'))?.status()).toBe(404);
  await expect(nav.locator('[aria-current]')).toHaveCount(0);
  await expect(progress).toHaveCount(0);
  await page.waitForLoadState('networkidle');

  const release = Promise.withResolvers<void>();
  await page.route('**/schools/__data.json*', async (route) => {
    await release.promise;
    await route.continue();
  });
  try {
    await nav.getByRole('link', { name: '學校', exact: true }).click();
    await expect(progress).toBeVisible();
    await expect(progress).toHaveCSS('height', '2px');
    await expect(progress).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  } finally {
    release.resolve();
  }
  await expect(page).toHaveURL('/schools');
  await expect(progress).toHaveCount(0);
  await expect(nav.getByRole('link', { name: '學校', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('shows historical enrollment, filters the ranking and browses a school and its department', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });

  const ranking = page.getByRole('region', { name: /^累計修課人數排行/ });
  const rankingViews = ranking.getByRole('navigation', { name: '排行檢視' });
  await expect(rankingViews.getByRole('link', { name: '跨校排行' })).toHaveAttribute('aria-current', 'true');
  const linearAlgebra = ranking.getByRole('listitem').filter({ hasText: 'DEMO201' });
  await expect(linearAlgebra.getByRole('link', { name: '線性代數' })).toHaveAttribute('href', /^\/courses\/\d+$/);
  await expect(linearAlgebra.getByText('Linear Algebra (Demo)')).toBeHidden();
  await expect(linearAlgebra.getByText(/國立清華大學\s*DEMO201/)).toBeVisible();
  await expect(linearAlgebra.getByText('示範', { exact: true })).toBeVisible();
  await expect(linearAlgebra.getByText(/2 學期/)).toBeVisible();
  await expect(linearAlgebra.getByText('115-1 58 人')).toBeVisible();
  await expect(linearAlgebra.getByText('較 114-2 +3')).toBeVisible();
  await expect(linearAlgebra.locator('svg')).toHaveCount(0);
  const singleTerm = ranking.getByRole('listitem').filter({ hasText: 'DEMO202' });
  await expect(singleTerm).toHaveCount(0);
  await rankingViews.getByRole('link', { name: '整體排行' }).click();
  await expect(rankingViews.getByRole('link', { name: '整體排行' })).toHaveAttribute('aria-current', 'true');
  await expect(singleTerm.getByText('115-1 72 人', { exact: true })).toBeVisible();
  await expect(singleTerm.locator('svg')).toHaveCount(0);
  expect((await linearAlgebra.boundingBox())?.height).toBeLessThan(100);
  await ranking.getByText('計算方式', { exact: true }).click();
  await expect(ranking.getByText(/列在有修課人數的課之後/)).toBeVisible();
  await expect(ranking.getByRole('list').getByText('人數與名額未公布').first()).toBeVisible();

  const rankSchool = ranking.getByLabel('排行範圍');
  await rankSchool.selectOption('nthu');
  await expect(page).toHaveURL(/[?&]rank_school=nthu([&#]|$)/);
  await expect(rankSchool).toHaveValue('nthu');
  await expect(ranking.getByText(/依同校同課號跨學期加總/)).toBeVisible();
  await expect(ranking).not.toContainText('選課號碼');
  await expect(ranking.getByRole('listitem')).toHaveCount(4);
  await expect(ranking.getByRole('link', { name: '資料結構' })).toHaveCount(0);
  await ranking.getByRole('checkbox', { name: '納入零學分及行政活動' }).check();
  await expect(page).toHaveURL(/[?&]include_non_academic=true([&#]|$)/);

  const snapshot = page.getByRole('region', { name: '目前收錄' });
  await expect(snapshot.getByText('開課班次')).toBeVisible();
  await expect(snapshot.getByText('114-2 至 115-1')).toBeVisible();
  await expect(page.getByRole('region', { name: '目前收錄' }).getByRole('link', { name: '看累計修課排行' })).toHaveAttribute('href', '#ranking');
  const coverage = page.getByRole('region', { name: '各校收錄摘要' });
  await expect(coverage.getByText(/涵蓋 4 個學期以上/)).toBeVisible();
  await coverage.locator('.recent-coverage summary').click();
  await expect(coverage.getByRole('link', { name: '國立清華大學' })).toHaveAttribute('href', '/schools/nthu');
  await coverage.getByRole('link', { name: /查看全部 \d+ 所學校/ }).click();
  await expect(page).toHaveURL('/schools?view=all#directory');

  const school = page.getByRole('table').getByRole('row').filter({ hasText: '國立清華大學' });
  const details = school.getByLabel('國立清華大學的收錄明細');
  await expect(details).toBeVisible();
  await details.click();
  await expect(school.getByText(/學年覆蓋：/)).toBeVisible();
  await expect(school.locator('.full-coverage').getByText(/最近更新 .*（臺北時間）/)).toHaveCount(1);
  await details.click();
  await school.getByRole('link', { name: '國立清華大學', exact: true }).click();
  await expect(page).toHaveURL('/schools/nthu');
  await expect(page.getByRole('heading', { name: '國立清華大學' })).toBeVisible();
  const historySection = page.getByRole('region', { name: '歷年收錄' });
  await expect(historySection.getByRole('link', { name: '114-2' })).toBeVisible();
  await expect(historySection.getByRole('link', { name: '115-1', exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: '校內累計修課人次排行' })).toBeVisible();
  await expect(historySection.getByText('每學期開課班次 · 114-2 至 115-1')).toBeVisible();
  await expect(page.getByRole('region', { name: /開課單位/ }).getByRole('searchbox', { name: '搜尋開課單位' })).toBeVisible();

  await page.getByRole('link', { name: '示範數學系' }).click();
  await expect(page).toHaveURL(`/schools/nthu/departments/${encodeURIComponent('示範數學系')}`);
  await expect(page.getByRole('heading', { name: '示範數學系' })).toBeVisible();
  const termLinks = page.getByRole('navigation', { name: '切換學期' });
  await expect(termLinks.getByRole('link', { name: '115-1' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('list', { name: '必選修分布（班次）' })).toBeVisible();
  await expect(page.getByRole('region', { name: '歷年開課變化' }).getByText('已公布修課人次')).toBeVisible();
  await expect(page.getByRole('list', { name: '115-1 學期開課班次' }).getByText(/週二 第 3、4 節/)).toBeVisible();
  await expect(page.getByRole('list', { name: '115-1 學期開課班次' }).getByText('餘 2')).toBeVisible();
  await termLinks.getByRole('link', { name: '114-2' }).click();
  await expect(page).toHaveURL(/[?&]term=114-2/);
  await expect(page.getByRole('list', { name: '114-2 學期開課班次' }).getByText(/週一（原文推讀） 第 3、4 節/)).toBeVisible();

  await page.getByRole('link', { name: '王示範', exact: true }).first().click();
  await expect(page).toHaveURL(`/instructors/nthu/${encodeURIComponent('王示範')}`);
  await expect(page.getByRole('heading', { name: '王示範', level: 1, exact: true })).toBeVisible();
  const history = page.getByRole('table', { name: '課程與學年授課紀錄' });
  await expect(history.getByRole('link', { name: /線性代數，115 學年，修課人次・班次：58・1 班.*查看最新班次/ })).toBeVisible();
  await expect(page.getByRole('list', { name: '授課班次' }).getByRole('link', { name: '王示範', exact: true })).toHaveCount(0);
  // Filters apply on change on every viewport (no 套用 button with JavaScript).
  await page.getByRole('combobox', { name: '學期' }).selectOption('114-2');
  await expect(page).toHaveURL(/[?&]term=114-2/);
  await expect(page.getByRole('list', { name: '授課班次' }).getByRole('listitem')).toHaveCount(1);
});

test('returns a localized 404 for an unknown department', async ({ page }) => {
  const response = await page.goto('/schools/nthu/departments/not-found');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: '找不到這個開課單位' })).toBeVisible();
  // Every 404 offers a way out: back to the school plus the nationwide status page.
  await expect(page.getByRole('link', { name: '回學校頁' })).toHaveAttribute('href', '/schools/nthu');
  await expect(page.getByRole('link', { name: '看各校收錄狀態' })).toBeVisible();
});

test('shows indexed instructor discussions separately from outbound searches', async ({ page }) => {
  await page.goto(`/instructors/nthu/${encodeURIComponent('王示範')}`);
  await page.getByRole('link', { name: '外站討論 ↓' }).click();
  const discussions = page.getByRole('region', { name: '外站討論' });
  await expect(discussions.getByText('已索引 2 篇')).toBeVisible();
  await expect(discussions.getByRole('link', { name: /線性代數 王示範/ })).toHaveAttribute('href', 'https://example.com/demo/ptt/DEMO_Course/1');
  await expect(discussions.getByText(/示範資料：老師講解清楚/)).toBeVisible();
  await expect(discussions.getByRole('heading', { name: '到其他網站搜尋' })).toBeVisible();
  await expect(discussions.getByRole('link', { name: /搜尋 Dcard/ })).toHaveAttribute('href', /^https:\/\/www\.dcard\.tw\/search\?/);
});

test('shows recovery links for an empty semester', async ({ page }) => {
  const department = `/schools/nthu/departments/${encodeURIComponent('示範數學系')}`;
  await page.goto(`${department}?term=999-1`);
  await expect(page.getByText('999-1 學期沒有開課紀錄')).toBeVisible();
  await page.getByRole('link', { name: '查看所有學期' }).click();
  await expect(page.getByRole('list', { name: '所有學期開課班次' }).getByRole('listitem')).toHaveCount(3);
});

test('an unknown teacher offers a prefilled search, a school link and retry', async ({ page }) => {
  const path = '/instructors/nthu/not-found';
  expect((await page.goto(path))?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: '找不到這位教師' })).toBeVisible();
  const form = page.getByRole('search', { name: '搜尋課程' });
  await expect(form.getByRole('searchbox')).toHaveValue('not-found');
  await expect(form.getByRole('combobox')).toHaveValue('all');
  await expect(page.getByRole('link', { name: '用教師名搜尋課程' })).toHaveAttribute('href', '/?school=nthu&term=all&q=not-found');
  await expect(page.getByRole('link', { name: '回學校頁' })).toHaveAttribute('href', '/schools/nthu');
  await expect(page.getByRole('link', { name: '重試' })).toHaveAttribute('href', path);
  await form.getByRole('button', { name: '搜尋課程' }).click();
  await expect(page).toHaveURL(/\?q=not-found&term=all$/);
});

test('derives directory coverage from crawler status and imported offerings', async ({ page, request }) => {
  const { institutions } = await (await request.get(`${API}/api/institutions`)).json();
  type School = { status: string; offerings: number; terms: string[] };
  const blockedCount = institutions.filter((school: School) => school.status === 'blocked').length;
  const liveCount = institutions.filter((school: School) => school.status === 'live' && school.offerings > 0 && school.terms.length).length;
  const pendingCount = institutions.filter((school: School) => ['live', 'partial'].includes(school.status) && (!school.offerings || !school.terms.length)).length;

  await page.goto('/schools', { waitUntil: 'networkidle' });
  // Schools with courses to search come first; the whole directory is one link away and any filter searches it.
  const scope = page.getByRole('navigation', { name: '名錄範圍' });
  await expect(scope.getByRole('link', { name: `可查課程 ${liveCount} 所` })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('table', { name: /大專校院收錄狀態/ }).locator('tbody tr')).toHaveCount(liveCount);
  await scope.getByRole('link', { name: `全部學校 ${institutions.length} 所` }).click();
  await expect(page).toHaveURL('/schools?view=all#directory');
  // Addresses from before this view, and re-sorting the whole directory, keep listing every school.
  for (const old of ['?sort=name&order=asc', '?size=50', '?directory_order=name:asc', '?page=1']) {
    await page.goto('/schools' + old);
    await expect(scope.getByRole('link', { name: /全部學校/ })).toHaveAttribute('aria-current', 'true');
  }
  await page.getByRole('columnheader').getByRole('link', { name: '學校' }).click();
  await expect(page).toHaveURL(/sort=name&order=asc.*view=all/);
  await expect(page.getByRole('table', { name: /大專校院收錄狀態/ }).locator('tbody tr')).toHaveCount(Math.min(20, institutions.length));
  // And back: an order in the address does not trap the reader in either list.
  await scope.getByRole('link', { name: /可查課程/ }).click();
  await expect(page).toHaveURL(/view=imported/);
  await expect(page.getByRole('table', { name: /大專校院收錄狀態/ }).locator('tbody tr')).toHaveCount(liveCount);
  await scope.getByRole('link', { name: /全部學校/ }).click();
  await expect(scope.getByRole('link', { name: /全部學校/ })).toHaveAttribute('aria-current', 'true');
  await page.goto('/');
  await page.getByRole('link', { name: /查看全部 \d+ 所學校/ }).click();
  await expect(scope.getByRole('link', { name: /全部學校/ })).toHaveAttribute('aria-current', 'true');
  // The filter panel below is opened by a click, so the page has to be ready for it.
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 1, name: '各校收錄狀態' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '學校' })).toHaveAttribute(
    'aria-current',
    'page'
  );

  const shortcuts = page.getByRole('list', { name: '收錄狀態統計' });
  async function openShortcuts() {
    if (!(await shortcuts.isVisible())) await page.getByText('篩選與排序').click();
    await expect(shortcuts).toBeVisible();
  }
  await openShortcuts();
  const chips = shortcuts.getByRole('link');
  await expect(chips.filter({ hasNotText: '待收錄' }).filter({ hasText: /(^|\s)0 所/ })).toHaveCount(0);
  await expect(chips.filter({ hasText: '已收錄' })).toContainText(`已收錄 ${liveCount} 所`);
  if (pendingCount) await expect(chips.filter({ hasText: '待收錄' })).toContainText(`待收錄 ${pendingCount} 所`);
  else await expect(chips.filter({ hasText: '待收錄' })).toHaveCount(0);
  const blockedChip = chips.filter({ hasText: '暫時無法取得' });
  if (blockedCount) await expect(blockedChip).toContainText(`暫時無法取得 ${blockedCount} 所`);
  else await expect(blockedChip).toHaveCount(0);

  const table = page.getByRole('table', { name: /大專校院收錄狀態/ });
  const rows = table.locator('tbody tr:not(.group)');
  await expect(rows).toHaveCount(Math.min(20, institutions.length));
  await expect(page.getByRole('combobox', { name: '每頁' })).toHaveValue('20');
  await expect(page.getByRole('combobox', { name: '名錄排序' })).toHaveValue('terms:desc');
  await expect(page.getByRole('navigation', { name: '依教育體系篩選' }).getByRole('link', { name: /一般大學 \d+/ })).toBeVisible();

  // NCKU's own site asks for a CAPTCHA, so its data comes from the national platform. The e2e fixtures
  // hold no NCKU offerings, so it is waiting for import and has no school page link yet.
  const ncku = rows.filter({ hasText: '國立成功大學' });
  await expect(ncku.getByText('0005', { exact: true })).toBeVisible();
  await ncku.getByLabel('國立成功大學的收錄明細').click();
  await expect(ncku.getByRole('link', { name: '課程資源網說明' })).toHaveAttribute('href', '#resource-network');
  await expect(ncku.getByRole('link', { name: '國立成功大學收錄紀錄 ↗' })).toHaveAttribute(
    'href',
    'https://github.com/UniCourse-TW/UniCourse/issues/1'
  );
  await expect(ncku.getByRole('link', { name: '國立成功大學', exact: true })).toHaveCount(0);

  const nthu = rows.filter({ hasText: '國立清華大學' });
  await expect(nthu.getByRole('link', { name: '國立清華大學', exact: true })).toHaveAttribute('href', '/schools/nthu');
  await expect(nthu.getByRole('img', { name: /國立清華大學.*114 學年：1 學期/ })).toBeVisible();

  if (institutions.length > 20) {
    await expect(page.getByRole('link', { name: '前往分頁 ↓' })).toHaveAttribute('href', '#directory-pages');
    await page.getByRole('navigation', { name: '學校名錄分頁' }).getByRole('link', { name: '下一頁' }).click();
    await expect(page).toHaveURL(/[?&]page=2/);
    await expect(rows).toHaveCount(Math.min(20, institutions.length - 20));
    await page.waitForLoadState('networkidle');
    await openShortcuts();
    const sort = page.getByRole('combobox', { name: '名錄排序' });
    await sort.selectOption('offerings:desc');
    await expect(page).toHaveURL(/directory_order=offerings%3Adesc/);
    await openShortcuts();
    await expect(sort).toHaveValue('offerings:desc');
  }

  const status = page.getByRole('combobox', { name: '收錄狀態' });
  // A cold dev server can re-render the page after the first click and close the disclosure again.
  await expect(async () => {
    if (!(await status.isVisible())) await page.getByText('篩選與排序', { exact: true }).click();
    await expect(status).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await status.selectOption('live');
  await page.getByRole('button', { name: '套用篩選' }).click();
  await expect(page).toHaveURL(/\/schools\?.*status=live/);
  await expect(status).toHaveValue('live');
  await openShortcuts();
  await expect(rows).toHaveCount(Math.min(20, liveCount));
  await expect(rows.filter({ hasText: '國立清華大學' })).toHaveCount(1);
  await expect(rows.filter({ hasText: '國立成功大學' })).toHaveCount(0);
  await expect(chips.filter({ hasText: '已收錄' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByText(/本頁皆已收錄/)).toBeVisible();
  await expect(table.locator('th').filter({ hasText: /^收錄狀態/ })).toHaveCount(0);

  await chips.filter({ hasText: '待收錄' }).click();
  await expect(page).toHaveURL(/status=pending_import/);
  await expect(rows).toHaveCount(Math.min(20, pendingCount));
  await expect(rows.filter({ hasText: /每日更新|每週更新/ })).toHaveCount(0);
  const ntu = rows.filter({ hasText: '國立臺灣大學' });
  await expect(page.getByText(/本頁皆待收錄/)).toBeVisible();
  const ntuDetails = ntu.getByLabel('國立臺灣大學的收錄明細');
  await expect(ntuDetails).toHaveAccessibleName(/國立臺灣大學的收錄明細.*課程整理中/);
  await expect(ntu.getByText('爬蟲已接入，本站尚無匯入')).toBeHidden();
  await ntuDetails.click();
  await expect(ntu.getByText('爬蟲已接入，本站尚無匯入').filter({ visible: true })).toBeVisible();
  await expect(ntu.getByRole('link', { name: '國立臺灣大學', exact: true })).toHaveCount(0);

  // Keyword search accepts 台 for 臺 and matches school codes.
  await page.goto('/schools?q=台灣大學');
  await expect(rows.filter({ hasText: '國立臺灣大學' })).toHaveCount(1);
  await page.goto('/schools?q=0002');
  await expect(rows).toHaveCount(1);
});

test('keeps school and department navigation usable without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL: WEB });
  try {
    const page = await context.newPage();
    await page.goto('/schools');
    await page.getByRole('searchbox', { name: '搜尋學校' }).fill('0002');
    await page.getByRole('button', { name: '搜尋', exact: true }).click();
    await expect(page.getByRole('table').locator('tbody tr:not(.group)')).toHaveCount(1);
    await page.getByRole('link', { name: '國立清華大學', exact: true }).click();
    await page.getByRole('link', { name: '示範數學系' }).click();
    await page.getByRole('navigation', { name: '切換學期' }).getByRole('link', { name: '114-2' }).click();
    await expect(page).toHaveURL(/[?&]term=114-2/);
    await expect(page.getByRole('region', { name: '114-2 學期課表' }).getByText(/週一（原文推讀） 第 3、4 節/).filter({ visible: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('tabbing through the header follows each visible row from left to right', async ({ page }) => {
  await page.goto('/schools', { waitUntil: 'networkidle' });
  const nav = page.getByRole('navigation', { name: '主要導覽' });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const controls = nav.locator('a:visible, input:visible, button:visible');
    const count = await controls.count();
    await expect(nav.getByRole('link', { name: '網站總覽' })).toHaveCount(1);
    await controls.first().focus();
    let last = (await controls.first().boundingBox())!;
    for (let i = 1; i < count; i++) {
      await page.keyboard.press('Tab');
      await expect(controls.nth(i)).toBeFocused();
      const box = (await controls.nth(i).boundingBox())!;
      expect(box.y + box.height / 2).toBeGreaterThanOrEqual(last.y + last.height / 2 - 1);
      if (box.y < last.y + last.height) expect(box.x).toBeGreaterThan(last.x);
      last = box;
    }
  }
});

test('the directory recognises the same school abbreviations as the landscape', async ({ page }) => {
  for (const [q, school] of [['清大', '國立清華大學'], ['交大', '國立陽明交通大學'], ['台師大', '國立臺灣師範大學'], ['NTHU', '國立清華大學']]) {
    await page.goto('/schools?q=' + encodeURIComponent(q));
    await expect(page.getByRole('table').getByRole('link', { name: school, exact: true })).toBeVisible();
  }
});

test('NCHU explains term-specific enrollment and capacity in school and mixed rankings', async ({ page }) => {
  await page.goto('/?rank_school=nchu#ranking', { waitUntil: 'networkidle' });
  const ranking = page.locator('#ranking');
  await expect(ranking.getByText(/當學期的修課人次/)).toBeVisible();
  await ranking.getByText('計算方式', { exact: true }).click();
  await expect(ranking.getByText(/選課號碼.*不同學期/)).toBeVisible();
  await expect(ranking).not.toContainText('跨學期加總');

  // The shared seed has no NCHU rows. Render the capacity-only cases without changing the catalog.
  const [school, mixed] = await page.evaluate(async ({ svelte, home }) => {
    const { mount } = await import(svelte);
    const { default: Home } = await import(home);
    const terms = ['115-1', '114-2'];
    const nchu = terms.map((term, i) => ({
      school: 'nchu', schoolName: '國立中興大學', courseCode: '6906@' + term.replace('-', ''),
      latestOfferingId: String(i + 1), title: ['循環經濟', '綠色科學與永續發展'][i],
      terms: 1, enrolledTotal: null, capacityTotal: 60, trend: [], sectionsByTerm: { [term]: 1 }
    }));
    const other = { ...nchu[0], school: 'nthu', schoolName: '國立清華大學', courseCode: 'DEMO201', title: '線性代數' };
    return [nchu, [other, { ...nchu[1], capacityTotal: null }]].map((rankings, i) => {
      const target = document.createElement('div');
      const overview = { rankings, rankSchool: i ? '' : 'nchu', recentTerms: terms, institutions: null };
      mount(Home, { target, props: { schools: [], terms, overview } });
      return target.querySelector('#ranking')!.textContent!;
    });
  }, { svelte: '/@id/svelte', home: '/src/lib/overview-home.svelte' });
  expect(school).toContain('中興大學的名額分學期計算');
  expect(school).not.toContain('跨學期');
  expect(mixed).toContain('固定課號的名額跨學期加總');
  expect(mixed).toContain('中興大學的名額分學期計算');
});

test('courses without published enrollment have no ranks or empty trend tables', async ({ page }) => {
  await page.goto('/?rank_school=ntnu#ranking');
  const section = page.locator('#ranking');
  await expect(section.getByRole('heading', { name: '開課紀錄' })).toBeVisible();
  await expect(section).toContainText('未公布修課人數，不列名次');
  await expect(section).toContainText('同校同課號跨學期彙整');
  await expect(section.locator('.rank-number, .mobile-latest')).toHaveCount(0);
  await expect(section.getByText('查看各期修課人數')).toHaveCount(0);
  await expect(section.getByRole('link', { name: '資料結構' })).toBeVisible();
});
