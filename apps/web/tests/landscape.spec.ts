import { expect, test } from '@playwright/test';

test('the old static address redirects and the page renders from the bundled data', async ({ page }) => {
  const response = await page.goto('/landscape.html');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL('/landscape');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('臺灣大專校院課程網站總覽');
  const tiles = page.getByRole('group', { name: '網站統計' });
  for (const label of ['已盤點到網站的學校', '官方網站', '第三方網站', '運作中']) await expect(tiles.getByRole('term').filter({ hasText: label })).toBeVisible();
  // Desktop shows the sortable table; phones get one short row per site instead.
  const schoolJump = page.locator('#filters a[href="#schools-title"]');
  await expect(schoolJump).toBeInViewport();
  await schoolJump.click();
  const schoolPager = page.getByRole('navigation', { name: '各校網站分頁' });
  await expect(page.locator('.school-table .school')).toHaveCount(10);
  await schoolPager.getByRole('link', { name: '下一頁' }).click();
  await expect(page).toHaveURL(/school_page=2#schools-title$/);
  await expect(page.locator('.school-table .school').first()).not.toContainText('國立政治大學');

  const thirdParty = page.getByRole('table', { name: /第三方查課網站/ }).or(page.getByRole('list', { name: '第三方查課網站' }));
  await expect(thirdParty.filter({ visible: true })).toHaveCount(0);
  const thirdJump = page.locator('#filters a[href="#third-party"]');
  await thirdJump.press('Enter');
  await expect(thirdParty.filter({ visible: true })).toHaveCount(1);
  await expect(thirdJump).toHaveAttribute('aria-current', 'location');
  await expect(page).toHaveURL(/#third-party$/);
  const thirdHeading = page.locator('#third-party');
  await expect(page.locator('#schools-title')).toBeHidden();
  const thirdPager = page.getByRole('navigation', { name: '第三方查課網站分頁' });
  const firstRows = await thirdParty.filter({ visible: true }).getByRole('link').allTextContents();
  await thirdPager.getByRole('link', { name: '下一頁' }).click();
  await expect(page).toHaveURL(/third_page=2#third-party$/);
  await expect(page).toHaveURL(/school_page=2/);
  await page.locator('#filters a[href="#cross"]').click();
  await page.getByRole('navigation', { name: '跨校與全國平台分頁' }).getByRole('link', { name: '下一頁' }).click();
  await expect(page).toHaveURL(/platform_page=2#cross$/);
  await page.locator('a[href="#third-party"]').first().click();
  await expect(thirdParty.filter({ visible: true }).getByRole('link').first()).not.toHaveText(firstRows[0]);
  await expect(thirdHeading).toBeInViewport();
  await expect.poll(() => thirdHeading.evaluate((heading) => {
    const toolbar = document.getElementById('filters')!;
    return heading.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom;
  })).toBeGreaterThanOrEqual(0);
  // Each school is one summary row; a fragment link opens that school's sites and its UniCourse link.
  await schoolJump.click();
  await expect(page.getByRole('heading', { name: /^各校（\d+ 所）$/ })).toBeVisible();
  const ntu = page.locator('#ntu');
  await page.goto('/landscape');
  await expect(ntu.getByRole('heading', { level: 3 })).toContainText('國立臺灣大學');
  await expect(ntu.locator(':scope > summary')).toContainText(/運作 \d+\s*停止 \d+\s*不明 \d+/);
  await expect(ntu.getByRole('list', { name: '國立臺灣大學的課程網站' })).toBeHidden();
  await page.goto('/landscape#ntu');
  await expect(ntu.getByRole('list', { name: '國立臺灣大學的課程網站' })).toBeVisible();
  // Deep links can also reveal a school from a later page.
  await page.goto('/landscape#fcu');
  await expect(page.locator('#fcu').getByRole('list', { name: '逢甲大學的課程網站' })).toBeVisible();
});

test('filters are plain query parameters and narrow the school sections', async ({ page }) => {
  await page.goto('/landscape?q=%E8%87%BA%E5%A4%A7&kind=third');
  await expect(page.getByRole('status')).toContainText(/符合 \d+ \/ \d+ 個網站/);
  await expect(page.getByRole('link', { name: '移除篩選：「臺大」' })).toBeVisible();
  await expect(page.getByRole('link', { name: '移除篩選：第三方' })).toBeVisible();
  const sections = page.locator('.schools details.school');
  await expect(sections.first()).toContainText('國立臺灣大學');
  await expect(sections.first().locator('.kind')).toHaveText(Array((await sections.first().locator('.kind').count())).fill('第三方'));

  // One search box: a typed school name also offers a jump to that school's section.
  await page.goto('/landscape');
  await expect(page.locator('.landscape input[type="search"]')).toHaveCount(1);
  const box = page.getByRole('combobox', { name: '搜尋校名、網站或功能' });
  await box.fill('清大');
  await page.getByRole('option', { name: /國立清華大學/ }).click();
  await expect(page).toHaveURL(/\/landscape#nthu$/);
  await expect(box).toHaveValue('');

  await page.goto('/landscape?q=zzzz-no-such-site');
  await expect(page.getByText('沒有符合的網站')).toBeVisible();
  await expect(page.getByRole('link', { name: '清除篩選' })).toHaveAttribute('href', '/landscape');
});

test('the legal documents have a table of contents and the review-index sections', async ({ page }) => {
  await page.goto('/terms');
  const toc = page.getByRole('navigation', { name: '目錄' });
  // Phones start with the contents collapsed; desktop CSS keeps them open.
  if (!(await toc.getByRole('link', { name: '外部評論索引' }).isVisible())) await toc.getByText('目錄').click();
  await expect(toc.getByRole('link', { name: '外部評論索引' })).toHaveAttribute('href', '#reviews');
  await expect(page.locator('#reviews')).toHaveText('外部評論索引');
  // What is kept is open text; only the long rules fold.
  await expect(page.locator('#reviews-kept')).toBeVisible();
  await expect(page.getByText('不超過 120 字的摘要', { exact: false })).toBeVisible();
  const rules = page.locator('details', { has: page.locator('#reviews-policy') });
  await expect(rules.getByText('評價範本的欄位提示', { exact: false })).toBeHidden();
  await page.locator('#reviews-policy').click();
  await expect(rules.getByText('評價範本的欄位提示', { exact: false })).toBeVisible();
  await expect(page.getByRole('link', { name: /在 GitHub 公開回報/ })).toHaveAttribute('href', /github\.com/);

  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: '外部評論索引儲存的資料' })).toBeVisible();
  await page.getByText('查看索引儲存的 5 類資料', { exact: true }).click();
  await expect(page.getByRole('table').nth(1).getByRole('row')).toHaveCount(6);
});

test('unknown pages and courses get a helpful 404 with a search box', async ({ page }) => {
  let response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle('找不到這個頁面｜UniCourse');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('找不到這個頁面');
  await expect(page.getByRole('button', { name: '搜尋課程' })).toBeVisible();
  await expect(page.getByRole('link', { name: '回首頁' })).toHaveAttribute('href', '/');

  response = await page.goto('/courses/999999999');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('找不到這個開課班次');
  await expect(page.getByRole('combobox', { name: '學期', exact: true })).toHaveValue('all');
  await page.getByRole('searchbox').fill('資料');
  await page.getByRole('button', { name: '搜尋課程' }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/' && url.searchParams.get('term') === 'all' && url.searchParams.get('q') === '資料');
});

test('tablet widths keep the wide directory inside its own scroll region', async ({ page }) => {
  await page.goto('/landscape#by-system', { waitUntil: 'networkidle' });
  for (const width of [641, 768, 820, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const track = page.locator('.stack .track').first();
    await expect(track).toBeVisible();
    expect((await track.boundingBox())!.width).toBeGreaterThan(60);
  }
});

test('directory fragments, sorting and pagination work without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL, viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    await page.goto('/landscape?status=active');
    await page.locator('#filters a[href="#third-party"]').click();
    const table = page.getByRole('table', { name: /第三方查課網站/ });
    await table.getByRole('link', { name: '網站', exact: true }).click();
    await expect(table.locator('[aria-sort="ascending"]')).toHaveText(/網站/);
    await page.getByRole('navigation', { name: '第三方查課網站分頁' }).getByRole('link', { name: '下一頁' }).click();
    await expect(page).toHaveURL(/status=active&third_sort=site&third_page=2#third-party$/);
    await page.locator('#filters a[href="#cross"]').click();
    const site = page.getByRole('list', { name: '跨校與全國平台' }).getByRole('link').first();
    expect((await site.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.locator('#filters a[href="#by-system"]').click();
    await expect(page.locator('#by-system')).toBeVisible();
    await page.goBack();
    await expect(site).toBeVisible();
    await page.goBack();
    await expect(table).toBeVisible();
  } finally {
    await context.close();
  }
});

test('desktop keeps the chosen directory through filtering and history', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/landscape#third-party', { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: '只看運作中' }).click();
  await expect(page).toHaveURL('/landscape?status=active#third-party');
  await expect(page.locator('#third-party')).toBeVisible();
  await page.locator('#filters a[href="#by-system"]').click();
  const ranking = page.getByRole('list', { name: '第三方工具最多的學校' });
  const school = ranking.getByRole('link').first();
  expect((await school.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await school.click();
  await expect(page.locator('.school:target[open]')).toBeVisible();
  await page.goBack();
  await expect(ranking).toBeVisible();
  await page.goBack();
  await expect(page.locator('#third-party')).toBeVisible();
});
