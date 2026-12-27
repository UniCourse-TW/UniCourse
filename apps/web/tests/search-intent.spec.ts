import { expect, test } from '@playwright/test';
import { askedHref, equivalentSpelling, nearMisses, searchSuggestions } from '../src/lib/server/search-suggestion';
import { displayMenu, openDisplay, setCompact } from './display-menu';
import { API } from './servers';

test('a department draft survives school and term changes and is applied once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?q=微積分&term=all', { waitUntil: 'networkidle' });
  const original = page.url();
  const form = page.getByRole('search');
  await form.getByRole('button', { name: '篩選', exact: true }).click();
  await expect(form.getByRole('button', { name: '套用篩選' })).toBeVisible();
  const department = form.getByLabel('開課單位');
  await department.fill('示範數學系');
  await form.getByLabel('學校', { exact: true }).selectOption('nthu');
  await expect(department).toHaveValue('示範數學系');
  await form.getByLabel('學期', { exact: true }).selectOption('114-2');
  await expect(page).toHaveURL(original);
  await expect(form.getByRole('status')).toContainText('結果尚未更新');
  await expect(form.getByText(/立即更新/)).toHaveCount(0);
  await form.getByRole('button', { name: '套用篩選' }).click();
  await expect(page.getByRole('link', { name: '移除篩選：示範數學系' })).toBeVisible();
  const params = new URL(page.url()).searchParams;
  expect(params.getAll('department')).toEqual(['示範數學系']);
  expect(params.get('school')).toBe('nthu');
  expect(params.get('term')).toBe('114-2');
  await expect(page.getByRole('article').first()).toContainText('微積分');
});

test('a school without the applied department explains the mismatch and keeps it editable', async ({ page }) => {
  await page.goto('/?school=nthu&department=示範數學系&term=all', { waitUntil: 'networkidle' });
  const form = page.getByRole('search');
  await form.getByRole('button', { name: '篩選', exact: true }).click();
  await form.getByLabel('學校', { exact: true }).selectOption('ntnu');
  await form.getByRole('button', { name: '套用篩選' }).click();
  const department = form.getByLabel('開課單位');
  await expect(department).toHaveAccessibleDescription(/臺灣師範大學.*沒有「示範數學系」.*移除開課單位/);
  await expect(department).toBeVisible();
  await expect(department).toHaveValue('示範數學系');
  await page.getByRole('link', { name: '移除篩選：示範數學系' }).click();
  await expect(page.getByRole('article').first()).toBeVisible();
  expect(new URL(page.url()).searchParams.get('school')).toBe('ntnu');
  expect(new URL(page.url()).searchParams.has('department')).toBe(false);
});

test('desktop disambiguation can be corrected without losing the school or query', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?q=線性&school=nthu&department=示範', { waitUntil: 'networkidle' });
  const form = page.getByRole('search');
  const department = form.getByLabel('開課單位');
  await expect(department).toHaveValue('示範');
  await expect(department).toHaveAccessibleDescription(/多個單位符合「示範」/);
  await department.fill('示範數學系');
  await department.press('Enter');
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(form.getByRole('status')).toHaveCount(0);
  await expect(form.getByRole('searchbox')).toHaveValue('線性');
  await expect(form.getByLabel('學校', { exact: true })).toHaveValue('nthu');
  await page.getByRole('link', { name: '移除篩選：國立清華大學' }).click();
  await expect(form.getByLabel('學校', { exact: true })).toHaveValue('');
  await expect(page.getByRole('link', { name: '移除篩選：示範數學系' })).toBeVisible();
});

for (const [query, facet, value, label] of [
  ['資料', 'school', 'ntnu', '學校'],
  ['線性', 'term', '114-2', '學期']
] as const) {
  test(`the ${facet} shortcut edits a pending search without navigating`, async ({ page }) => {
    await page.goto(`/?q=${query}&term=all`, { waitUntil: 'networkidle' });
    const start = page.url();
    const form = page.getByRole('search');
    await form.getByRole('button', { name: '篩選', exact: true }).click();
    await form.getByLabel('開課單位').fill('示範數學系');
    await form.getByLabel('學分', { exact: true }).fill('3');
    const display = page.locator('details[name=result-display]');
    await display.locator('summary').click();
    await expect(display).toContainText('和其他修改一起套用');
    await display.locator(`a[href*="${facet}=${value}"]`).click();
    await expect(form.getByLabel(label, { exact: true })).toHaveValue(value);
    await expect(form.getByLabel(label, { exact: true })).toBeFocused();
    await expect(form.getByLabel('開課單位')).toHaveValue('示範數學系');
    await expect(form.getByLabel('學分', { exact: true })).toHaveValue('3');
    await expect(page).toHaveURL(start);
    await form.getByRole('button', { name: '套用篩選' }).click();
    await expect(page).toHaveURL(new RegExp(`${facet}=${value}`));
    expect(new URL(page.url()).searchParams.get('department')).toBe('示範數學系');
    await expect(form.getByRole('status')).toHaveCount(0);
  });
}

test('an abbreviation with one meaning lists its course at once and says so', async ({ page }) => {
  await page.goto('/?q=線代&school=nthu&term=all&sort=title&group=term', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('搜尋「線代」');
  await expect(page.locator('.search-header .dek')).toHaveText('「線代」沒有相符班次，以下是「線性代數」的結果。');
  await expect(page.locator('.results-list article')).toHaveCount(2);
  await expect(page.locator('.results-list mark').first()).toHaveText('線性代數');
  // The words, the filters and the address stay the reader's own.
  await expect(page.getByRole('searchbox')).toHaveValue('線代');
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ q: '線代', school: 'nthu', term: 'all', sort: 'title', group: 'term' });
  // Nothing in this scope under the full name either: the usual ways out remain.
  await page.goto('/?q=線代&school=nycu&term=115-1');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('線代');
  await expect(page.locator('.results-list')).toHaveCount(0);
});

test('a verified expansion is optional and preserves filters, grouping and sort', async ({ page }) => {
  await page.goto('/?q=線代+清大&term=115-1&credits=3&sort=title&group=term&exact=1');
  await expect(page.getByRole('heading', { name: '搜尋建議「線代 清大」' })).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveValue('線代 清大');
  await expect(page.getByRole('link', { name: / 0 班$/ })).toHaveCount(0);
  const suggestion = page.getByRole('navigation', { name: '搜尋建議' }).getByRole('link');
  await expect(suggestion).toHaveAccessibleName('線性代數・國立清華大學 1 班');
  expect(new URL(page.url()).searchParams.get('q')).toBe('線代 清大');
  await suggestion.click();
  await expect(page.locator('.results-list article')).toHaveCount(1);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    q: '線性代數', school: 'nthu', term: '115-1', credits: '3', sort: 'title', group: 'term'
  });
});

test('a no-JS suggestion separates a known school and discloses a wider term', async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  try {
    await page.goto('/?q=微積分+清大');
    await expect(page.getByRole('searchbox')).toHaveValue('微積分 清大');
    await expect(page.getByRole('link', { name: /查全部學期/ })).toHaveCount(0);
    const suggestion = page.getByRole('link', { name: '微積分・國立清華大學・全部學期 1 班' });
    await suggestion.click();
    await expect(page.getByRole('article')).toContainText('微積分');
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ q: '微積分', school: 'nthu', term: 'all' });
    const form = page.getByRole('search');
    await form.getByLabel('開課單位').fill('示範數學系');
    await form.getByLabel('學校', { exact: true }).selectOption('nycu');
    await form.getByRole('button', { name: '搜尋', exact: true }).click();
    await expect(form.getByLabel('開課單位')).toHaveAccessibleDescription(/陽明交通大學.*示範數學系/);
  } finally {
    await page.close();
  }
});

test('school aliases must be unambiguous, available and compatible with the selected school', async ({ page }) => {
  await page.goto('/?q=NTHU+線代&exact=1');
  await expect(page.getByRole('link', { name: '線性代數・國立清華大學 1 班' })).toBeVisible();
  for (const query of ['微積分+清大&school=ntnu', '清大+微積分+師大', '微積分清大', '師大+線代']) {
    await page.goto('/?q=' + query);
    await expect(page.getByText('分開搜尋課名與學校')).toHaveCount(0);
  }
});

test('large text keeps the query in one field and the clear button finger-sized', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?q=線性代數', { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveAccessibleName('搜尋「線性代數」');
  expect(await heading.evaluate((h) => h.clientHeight <= parseFloat(getComputedStyle(h).lineHeight) + 1)).toBe(true);
  await expect(page.getByRole('searchbox')).toHaveValue('線性代數');
  await page.goto('/?q=微積分+清大', { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
  const clear = page.getByRole('button', { name: '清除關鍵字' });
  await expect(clear).toBeVisible();
  expect((await clear.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole('button', { name: '篩選', exact: true }).click();
  await expect(page.getByLabel('節次代號')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await clear.click();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  expect(new URL(page.url()).searchParams.get('q')).toBe('微積分 清大');
});

test('a missed course code or two keywords offer counted choices without submitting them', async ({ page }) => {
  await page.goto('/?q=demo-201&term=115-1&school=nthu');
  const link = page.getByRole('navigation', { name: '搜尋建議' }).getByRole('link');
  await expect(link).toHaveAccessibleName('DEMO201 1 班');
  await link.click();
  await expect(page.locator('.results-list article')).toContainText('線性代數');
  await page.goto('/?q=線性代數+王示範&term=115-1&school=nthu&credits=3');
  const links = page.getByRole('navigation', { name: '搜尋建議' }).getByRole('link');
  await expect(links).toHaveCount(3);
  await expect(links.first()).toHaveAccessibleName('線性代數・教師 王示範 1 班');
  const preview = page.getByRole('region', { name: '建議班次' });
  await expect(preview.getByRole('article')).toContainText('王示範');
  await expect(preview.getByText('名額為匯入時資料，非即時。')).toBeVisible();
  await expect(links.nth(1)).toHaveAccessibleName('線性代數 1 班');
  await expect(links.last()).toHaveAccessibleName(/王示範 [1-9]\d* 班/);
  await expect(page.getByRole('searchbox')).toHaveValue('線性代數 王示範');
  await links.last().click();
  await expect(page.locator('.results-list article').first()).toContainText('王示範');
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    q: '王示範', school: 'nthu', term: '115-1', credits: '3'
  });
  await page.goto('/?q=線性代數+週二&term=115-1&exact=1');
  await page.getByRole('link', { name: '線性代數・週二 1 班' }).click();
  await expect(page.locator('.results-list article')).toContainText('線性代數');
  expect(new URL(page.url()).searchParams.get('day')).toBe('2');
  await page.goto('/?q=線性代數+週二&term=115-1&day=3');
  await expect(page.getByRole('link', { name: /線性代數・週二/ })).toHaveCount(0);
});

test('compact search results retain section links and restore details after a return', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?school=nthu&term=all', { waitUntil: 'networkidle' });
  const rows = page.locator('.results-list');
  const first = rows.getByRole('article').first();
  const summary = displayMenu(page).locator('summary');
  const height = (await rows.boundingBox())!.height;
  await setCompact(page, true);
  await expect(first.locator('.dept')).toHaveCount(0);
  await expect(first.locator('.teachers a').first()).toBeVisible();
  await expect(first.getByRole('button', { name: /加入候選/ })).toBeVisible();
  expect((await rows.boundingBox())!.height).toBeLessThan(height);
  await first.locator('[data-offering]').click();
  await page.waitForURL(/\/courses\//);
  await page.goBack();
  await expect(summary).toContainText('精簡');
  await expect(first.locator('[data-offering]')).toBeFocused();
  await setCompact(page, false);
  await expect(summary).not.toContainText('精簡');
  await expect(first.locator('.dept')).toBeVisible();
});

test('malformed numeric filters keep the original input and explain corrections with and without JS', async ({ browser }) => {
  for (const javaScriptEnabled of [true, false]) {
    const page = await browser.newPage({ javaScriptEnabled, viewport: { width: 320, height: 740 } });
    try {
      await page.goto('/?q=線性&credits=3學分&day=8', { waitUntil: 'networkidle' });
      const form = page.getByRole('search');
      const credits = form.getByLabel('學分', { exact: true });
      const day = form.getByRole('combobox', { name: '星期' });
      await expect(page.locator('main')).not.toContainText('NaN');
      await expect(form.locator('.advanced summary')).not.toContainText('已套用');
      await expect(credits).toBeVisible();
      await expect(credits).toHaveValue('3學分');
      await expect(credits).toHaveAttribute('aria-invalid', 'true');
      await expect(credits).toHaveAccessibleDescription(/請輸入.*數字/);
      await expect(day).toHaveAttribute('aria-invalid', 'true');
      await expect(day).toHaveAccessibleDescription(/請選/);
      await expect(day).toHaveValue('8');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await day.selectOption('2');
      await credits.fill('-1');
      await form.getByRole('button', { name: '套用篩選' }).click();
      await page.waitForURL(/credits=-1/);
      await expect(credits).toHaveValue('-1');
      await expect(credits).toHaveAttribute('aria-invalid', 'true');
      await expect(day).not.toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByRole('group', { name: '已套用的篩選' })).not.toContainText('-1 學分');
      await credits.fill('3');
      await form.getByRole('button', { name: '套用篩選' }).click();
      await expect(page.getByRole('article').first()).toContainText('線性代數');
      await expect(page.getByRole('link', { name: '移除篩選：3 學分' })).toBeVisible();
    } finally {
      await page.close();
    }
  }
});

test('a suggested search can combine the school, weekday and alternate title spelling', async ({ page }) => {
  for (const query of ['清大 週二 線代', '週二 線性代數 清大', '線性代數 清大 週二']) {
    await page.goto('/?q=' + encodeURIComponent(query) + '&term=115-1&credits=3&exact=1');
    const link = page.getByRole('navigation', { name: '搜尋建議' }).getByRole('link');
    await expect(link).toHaveAccessibleName(/線性代數・國立清華大學・週二 1 班/);
    await expect(page.getByRole('searchbox')).toHaveValue(query);
    await link.click();
    await expect(page.locator('.results-list article')).toContainText('線性代數');
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      q: '線性代數', school: 'nthu', term: '115-1', day: '2', credits: '3'
    });
  }
  for (const suffix of ['&day=3', '&school=ntnu', '+週三', '&credits=5']) {
    await page.goto('/?term=115-1&q=清大+線代+週二' + suffix);
    await expect(page.getByRole('navigation', { name: '搜尋建議' }).locator('.found')).toHaveCount(0);
  }
});

test('title variants only propose a different spelling of the same course number', () => {
  for (const query of ['微積分(一)', '微積分一', '微積分 (一)']) {
    const titles = searchSuggestions(query, '', []).map((choice) => choice.query);
    expect(titles).toContain('微積分（一）');
    expect(titles).not.toContain(query);
    expect(titles).not.toContain('微積分');
  }
  expect(searchSuggestions('微積分（一）', '', []).map((choice) => choice.query)).toEqual(['微積分(一)', '微積分一']);
});

test('an unsupported shortlist can resume the search or try another school in this tab', async ({ page }) => {
  await page.goto('/?q=資料結構&school=ntnu&term=all&sort=title', { waitUntil: 'networkidle' });
  const original = page.url();
  const row = page.getByRole('article');
  await row.getByRole('button', { name: /^加入候選/ }).click();
  await expect(row.getByRole('button', { name: /^移出候選/ })).toBeVisible();
  await page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: /^候選清單/ }).click();
  await page.waitForURL('**/shortlist');
  await page.goto('/shortlist/plan', { waitUntil: 'networkidle' });
  await expect(page.getByText('目前只支援清大與陽明交大。', { exact: false })).toBeVisible();
  for (const [label, school] of [['清大', 'nthu'], ['陽明交大', 'nycu']]) {
    const href = await page.getByRole('link', { name: '查' + label + '課程' }).getAttribute('href');
    expect(Object.fromEntries(new URL(href!, page.url()).searchParams)).toEqual({ q: '資料結構', term: 'all', school });
  }
  const fresh = await page.context().newPage();
  try {
    await fresh.goto('/shortlist/plan', { waitUntil: 'networkidle' });
    await expect(fresh.getByRole('link', { name: /回到搜尋結果/ })).toHaveCount(0);
    await expect(fresh.getByRole('link', { name: '查清大課程' })).toHaveAttribute('href', '/?school=nthu');
  } finally {
    await fresh.close();
  }
  await page.getByRole('link', { name: /回到搜尋結果/ }).click();
  await expect(page).toHaveURL(original);
  await expect(row.getByRole('button', { name: /^移出候選/ })).toBeVisible();
});

test('editing an advanced condition keeps the manually opened desktop panel usable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?school=nthu&term=115-1&q=線性', { waitUntil: 'networkidle' });
  const form = page.getByRole('search');
  const panel = form.locator('.advanced');
  await panel.locator('summary').click();
  await form.getByLabel('學分', { exact: true }).fill('3');
  await expect(panel).toHaveJSProperty('open', true);
  await form.getByLabel('星期').selectOption('2');
  await form.getByRole('button', { name: '套用篩選' }).click();
  await expect(page).toHaveURL(/day=2.*credits=3/);
  await expect(page.getByRole('article')).toContainText('線性代數');
  await expect(form.getByRole('link', { name: '移除篩選：3 學分' })).toBeVisible();
});

test('suggestions combine weekday, credits and school while preserving explicit filters', async ({ page }) => {
  const query = '/?q=線代+週二+清大+3學分&term=115-1&exact=1';
  await page.goto(query);
  const preview = page.getByRole('region', { name: '建議班次' });
  await expect(preview.getByRole('article')).toContainText('10:10–11:00');
  await expect(preview.getByRole('button', { name: /加入候選/ })).toBeVisible();
  const apply = page.getByRole('navigation', { name: '搜尋建議' }).getByRole('link');
  await expect(apply).toHaveAccessibleDescription('套用建議，查看全部班次');
  await apply.click();
  await expect(page).toHaveURL(/day=2/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    q: '線性代數', school: 'nthu', term: '115-1', day: '2', credits: '3'
  });
  await page.goto(query + '&credits=4');
  await expect(preview).toHaveCount(0);
});

test('the exact instructor intersection remains a removable filter after sorting', async ({ page }) => {
  await page.goto('/?q=王示範+線性代數&term=115-1', { waitUntil: 'networkidle' });
  await page.getByRole('navigation', { name: '搜尋建議' }).getByRole('link').first().click();
  await openDisplay(page);
  await page.getByRole('combobox', { name: '排序' }).selectOption('title');
  await expect(page).toHaveURL(/sort=title/);
  expect(new URL(page.url()).searchParams.get('instructor')).toBe('王示範');
  await page.getByRole('link', { name: '移除篩選：教師 王示範' }).click();
  await expect(page).not.toHaveURL(/instructor=/);
});

test('switching ranking scope keeps the overall view and previous choices', async ({ page }) => {
  await page.goto('/?rank_view=overall&rank_limit=50&include_non_academic=true#ranking', { waitUntil: 'networkidle' });
  const school = page.getByLabel('排行範圍');
  await school.selectOption('nthu');
  await expect(page).toHaveURL(/rank_school=nthu/);
  await school.selectOption('');
  await expect(page.getByRole('link', { name: '整體排行' })).toHaveAttribute('aria-current', 'true');
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    rank_view: 'overall', rank_limit: '50', include_non_academic: 'true'
  });
});

test('submitting search moves focus to a result shortcut or the invalid credit input', async ({ page }) => {
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const form = page.getByRole('search');
  await form.getByRole('searchbox').fill('線性代數');
  await form.getByRole('button', { name: '搜尋', exact: true }).click();
  await expect(page.locator('.jump-results')).toBeFocused();
  const panel = form.locator('details.advanced');
  if (!await panel.locator('summary').isVisible()) await form.locator('.toggle-filters').click();
  if (!await panel.locator('[name=credits]').isVisible()) await panel.locator('summary').click();
  await panel.locator('[name=credits]').fill('三');
  await form.getByRole('button', { name: '套用篩選' }).click();
  await expect(panel.locator('[name=credits]')).toBeFocused();
  await expect(page.locator('#search-problem')).not.toContainText('星期請選');
});

test('course section navigation announces the destination at the actual scroll offset', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?term=115-1&q=DEMO201', { waitUntil: 'networkidle' });
  await page.locator('article.result [data-offering]').first().click();
  for (const id of ['ratings', 'external-reviews']) {
    const anchor = page.locator(`.section-links [data-section="${id}"]`);
    await anchor.click();
    await expect(anchor).toHaveAttribute('aria-current', 'location');
  }
});

test('return after using global navigation follows the last saved row across widths', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const row = page.locator('article.result').last();
  const link = row.locator('[data-offering]');
  const id = await link.getAttribute('data-offering');
  await row.getByRole('button', { name: /^加入候選/ }).click();
  await expect(row.getByText('已加入', { exact: true })).toBeVisible();
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: /^候選清單/ }).click();
  await expect(page).toHaveURL('/shortlist');
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('link', { name: /回到搜尋結果/ }).click();
  await expect(page.locator(`[data-offering="${id}"]`)).toBeFocused();
  await expect(link).toBeInViewport();
});

test('a native disclosure opened while scripts are loading stays open after hydration', async ({ page }) => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() === 'script') await waiting;
    await route.continue();
  });
  await page.goto('/?q=zzzz-no-such-course&term=all', { waitUntil: 'commit' });
  const panel = page.locator('details.advanced');
  try {
    await panel.locator('summary').click();
    await expect(panel.getByLabel('開課單位', { exact: true })).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('button', { name: '清除關鍵字' })).toBeVisible();
  await expect(panel.getByLabel('開課單位', { exact: true })).toBeVisible();
});

test('a suggested section regains focus after visiting a course or the shortlist across widths', async ({ page }) => {
  await page.goto('/?q=線代+清大&term=all&exact=1', { waitUntil: 'networkidle' });
  const row = page.locator('.preview article').last();
  const title = row.locator('[data-offering]');
  await title.click();
  await page.getByRole('link', { name: /回到搜尋結果/ }).first().click();
  await expect(title).toBeFocused();
  await row.getByRole('button', { name: /^加入候選/ }).click();
  await expect(row.getByText('已加入', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: /^候選清單/ }).click();
  await expect(page).toHaveURL('/shortlist');
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('link', { name: /回到搜尋結果/ }).click();
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport();
});

test('editing a suggested search takes the reader straight to their original words', async ({ page }) => {
  await page.goto('/?q=線代+清大&term=all&exact=1', { waitUntil: 'networkidle' });
  await expect(page.getByRole('searchbox')).toBeInViewport({ ratio: 1 });
  const preview = page.getByRole('region', { name: '建議班次' });
  const apply = page.getByRole('navigation', { name: '搜尋建議' }).getByRole('link');
  await expect(apply).toBeInViewport({ ratio: 1 });
  await expect(apply).toHaveAccessibleDescription('套用建議，查看全部班次');
  const edit = preview.getByRole('link', { name: '修改原搜尋' });
  await expect(edit).toBeInViewport();
  await edit.click();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await expect(page.getByRole('searchbox')).toHaveValue('線代 清大');
});

test('a list of period codes can be corrected without losing the other filters', async ({ page }) => {
  await page.goto('/?q=線性代數&school=nthu&term=115-1&period=3、A', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('無法使用這個搜尋條件');
  await expect(page.getByText('0 班次', { exact: true })).toHaveCount(0);
  for (const code of ['3', 'A']) {
    const link = page.getByRole('link', { name: `改查第 ${code} 節` });
    const url = new URL((await link.getAttribute('href'))!, page.url());
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ q: '線性代數', school: 'nthu', term: '115-1', period: code });
  }
  const period = page.getByLabel('節次代號');
  await expect(period).toHaveAccessibleDescription('一次查一個節次，例如 3 或 A。');
  await period.fill('3');
  await expect(page.getByRole('link', { name: '改查第 A 節' })).toHaveCount(0);
  await expect(period).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: '套用篩選' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('period') === '3');
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({ q: '線性代數', school: 'nthu', term: '115-1' });
});

test('only the newest saved result repeats the shortlist shortcut', async ({ page }) => {
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
  const rows = page.locator('.results-list article');
  for (const index of [1, 3]) {
    const row = rows.nth(index);
    await row.getByRole('button', { name: /^加入候選/ }).click();
    await expect(row.locator('.saved-actions')).toBeVisible();
  }
  await expect(rows.locator('.saved-actions')).toHaveCount(1);
  await rows.nth(3).getByRole('button', { name: /^移出候選/ }).click();
  await expect(rows.nth(1).locator('.saved-actions')).toBeVisible();
});

test('full-width codes resolve directly while weekday suggestions wait for confirmation', async ({ page }) => {
  expect(equivalentSpelling('微積分 （一）')).toBe('微積分（一）');
  expect(equivalentSpelling('微積分 (一)')).toBe('微積分（一）');
  expect(equivalentSpelling('微積分（二）')).toBe('微積分(二)');
  expect(equivalentSpelling('線代')).toBe('線性代數');
  for (const unchanged of ['DEMO201 01', '線代 清大', '微積分一', 'DEMO-201']) {
    expect(equivalentSpelling(unchanged)).toBe(unchanged);
  }
  for (const query of ['ＤＥＭＯ２０１', 'DEMO 201']) {
    await page.goto('/?term=115-1&school=nthu&sort=enrolled&q=' + encodeURIComponent(query));
    await expect(page.getByRole('searchbox')).toHaveValue(query);
    await expect(page.locator('.results-list article')).toContainText('線性代數');
    await expect(page.locator('.search-header')).toContainText('以下是「DEMO201」的結果');
    expect(new URL(page.url()).searchParams.get('q')).toEqual(query);
  }
  for (const [query, expected] of [['線代 星期二', '線性代數・週二'], ['禮拜二 線代', '線性代數・週二']]) {
    await page.goto('/?term=115-1&exact=1&q=' + encodeURIComponent(query));
    await expect(page.getByRole('searchbox')).toHaveValue(query);
    const link = page.getByRole('navigation', { name: '搜尋建議' }).getByRole('link');
    await expect(link).toHaveAccessibleName(expected + ' 1 班');
    await link.click();
    await expect(page.locator('.results-list article')).toContainText('線性代數');
    if (query.includes('二')) expect(new URL(page.url()).searchParams.get('day')).toBe('2');
  }
});

test('two schools offer distinct verified links and never override a selected school', async ({ page }) => {
  const query = '/?q=資料結構+師大+交大&term=115-1';
  await page.goto(query);
  const links = page.locator('nav.empty-examples .found');
  await expect(links).toHaveCount(2);
  for (const [index, slug] of ['ntnu', 'nycu'].entries()) {
    const target = new URL((await links.nth(index).getAttribute('href'))!, page.url());
    expect(Object.fromEntries(target.searchParams)).toEqual({ q: '資料結構', term: '115-1', school: slug });
  }
  await page.goto('/?q=資料結構+交大+師大&term=115-1');
  await expect(links.first()).toHaveAttribute('href', /school=nycu/);
  await page.goto(query + '&school=nthu');
  await expect(links).toHaveCount(0);
});

test('a section suffix limits previews but the full course link discloses its wider scope', async ({ page }) => {
  for (const suffix of ['01', '99']) {
    await page.goto('/?q=DEMO201+' + suffix + '&term=115-1&school=nthu');
    await expect(page.getByRole('searchbox')).toHaveValue('DEMO201 ' + suffix);
    const nav = page.getByRole('navigation', { name: '搜尋建議' });
    await expect(nav).toContainText('查詢未限定班次 ' + suffix);
    await expect(nav.getByRole('link')).toHaveAccessibleName('DEMO201 1 班');
    await expect(page.locator('.preview article')).toHaveCount(suffix === '01' ? 1 : 0);
  }
});

test('phone results keep grouping accessible and name the applied query while editing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/?q=線性代數&term=all', { waitUntil: 'networkidle' });
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveAccessibleName('搜尋「線性代數」');
  const group = page.locator('details[name=result-display] > summary');
  await expect(group).toBeVisible();
  expect((await group.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await group.click();
  await expect(page.getByRole('combobox', { name: '分組方式' })).toBeVisible();
  await group.click();
  await page.getByRole('searchbox').fill('微積分');
  await expect(heading).toHaveText('搜尋「線性代數」');
  await expect(page.getByRole('searchbox')).toHaveValue('微積分');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a long single-result query stays readable when the phone input clips it', async ({ page }) => {
  const query = 'Introduction to Programming (Demo)';
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/?q=' + encodeURIComponent(query) + '&term=115-1', { waitUntil: 'networkidle' });
  await expect(page.locator('.results-list article')).toHaveCount(1);
  const field = page.getByRole('searchbox');
  expect(await field.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading.locator('span')).toHaveCSS('position', 'static');
  await expect(heading).toHaveText('搜尋「' + query + '」');
  expect(await heading.evaluate((node) => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a misspelled course name offers the catalog name with its count and a preview', async ({ page }) => {
  await page.goto('/?q=線性袋數&term=115-1');
  const suggestion = page.getByRole('navigation', { name: '搜尋建議' });
  await expect(suggestion).toContainText('你是不是要找');
  await expect(suggestion.getByRole('link').first()).toHaveAccessibleName(/^線性代數 \d+ 班$/);
  await expect(page.getByRole('region', { name: '建議班次' }).getByRole('article').first()).toContainText('線性代數');
  // The input stays as typed until a link is chosen.
  await expect(page.getByRole('searchbox')).toHaveValue('線性袋數');
  // One wrong character in the middle of a three-character name, whose catalog titles carry a part number.
  await page.goto('/?q=微績分&term=all');
  await expect(suggestion.getByRole('link').first()).toHaveAccessibleName(/^微積分 [1-9]\d* 班$/);
  await suggestion.getByRole('link').first().click();
  await expect(page.locator('.results-list article').first()).toContainText('微積分');
  // Nothing close: no invented correction.
  await page.goto('/?q=量子烹飪學&term=all');
  await expect(page.getByText('你是不是要找')).toHaveCount(0);
});

test('a correctly spelled course taught in another term is never called a typo', async ({ page }) => {
  // One character apart, and only the count elsewhere tells a right name from a wrong one.
  expect(nearMisses('物理學', ['心理學', '物理化學'], [1, null, 1, null])).toEqual([]);
  expect(nearMisses('必理學', ['心理學', '普通化學'], [0, null, 0, null])).toEqual(['心理學']);
  expect(nearMisses('必理學', ['心理學'], [null, null, null, null])).toEqual(['心理學']);
  await page.goto('/?q=線性代數&term=115-1&school=nycu');
  await expect(page.getByText(/你是不是要找|相近的關鍵字/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: /改搜所有學校 \d+ 班/ })).toBeVisible();
});

test('closing advanced filters in landscape leaves separate filter and search buttons in portrait', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  const original = page.url();
  const form = page.getByRole('search');
  const toggle = form.getByRole('button', { name: '篩選', exact: true });
  await toggle.click();
  await form.getByLabel('學分', { exact: true }).fill('3');
  await page.setViewportSize({ width: 844, height: 390 });
  await form.locator('.advanced summary').click();
  await page.setViewportSize({ width: 390, height: 844 });
  const submit = form.getByRole('button', { name: '搜尋', exact: true });
  await expect(submit).toBeVisible();
  const filterBox = await toggle.boundingBox();
  const submitBox = await submit.boundingBox();
  expect(filterBox!.x + filterBox!.width).toBeLessThanOrEqual(submitBox!.x);
  await toggle.locator('span').click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page).toHaveURL(original);
  await submit.click();
  await expect(page).toHaveURL(/credits=3/);
});

test('the form keeps one visible submit button after a rotation, and Back drops an unapplied draft', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto('/?q=線性&term=all', { waitUntil: 'networkidle' });
  const form = page.getByRole('search');
  const buttons = form.locator('button[type=submit]').filter({ visible: true });
  await form.locator('.advanced summary').click();
  await expect(buttons).toHaveText(['套用篩選']);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(buttons).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?q=線性&school=nthu&term=all', { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: '移除篩選：國立清華大學' }).click();
  await expect(page).not.toHaveURL(/school=/);
  const school = form.getByLabel('學校', { exact: true });
  await school.selectOption('ntnu');
  await expect(form.getByRole('status')).toContainText('結果尚未更新');
  await page.goBack();
  await expect(page).toHaveURL(/school=nthu/);
  await expect(school).toHaveValue('nthu');
  await expect(form.getByRole('status')).toHaveCount(0);
});

test('words with one complete reading are applied as filters, and the original words are one step back', async ({ page }) => {
  await page.goto('/?q=' + encodeURIComponent('線代 清大 週二') + '&term=115-1&credits=3&sort=title', { waitUntil: 'networkidle' });
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('搜尋「線性代數」');
  await expect(page.locator('.results-list article')).toHaveCount(1);
  const applied = page.getByRole('group', { name: '已套用的篩選' });
  for (const chip of ['國立清華大學', '週二', '3 學分']) await expect(applied).toContainText(chip);
  await expect(page.locator('.search-header')).toContainText('已把「線代 清大 週二」拆成關鍵字與篩選條件');
  // Another change leaves the note behind; the filters it set stay ordinary filters.
  await page.getByRole('link', { name: '改回原搜尋' }).click();
  await expect(heading).toHaveText('搜尋建議「線代 清大 週二」');
  const original = new URL(page.url()).searchParams;
  expect([original.get('school'), original.get('day'), original.get('credits'), original.get('sort')]).toEqual([null, null, '3', 'title']);
  await page.getByRole('navigation', { name: '搜尋建議' }).getByRole('link').click();
  await expect(heading).toHaveText('搜尋「線性代數」');
  await expect(page.locator('.search-header')).not.toContainText('拆成');
});

test('a wider term, a dropped word or a second reading still waits for a choice', async ({ page }) => {
  // Only another term has it, a teacher and a course each match alone, and a made-up note changes nothing.
  for (const query of ['微積分 清大&term=115-1', '線性代數 王示範&term=115-1', '線性代數 量子&term=all']) {
    const [words, scope] = query.split('&term=');
    await page.goto(`/?q=${encodeURIComponent(words)}&term=${scope}`);
    await expect(page.getByRole('searchbox')).toHaveValue(words);
    await expect(page.locator('.results-list')).toHaveCount(0);
  }
  await page.goto('/?q=線性代數&term=115-1&asked=' + encodeURIComponent('隨便寫的字'));
  await expect(page.locator('.results-list article').first()).toBeVisible();
  await expect(page.locator('.search-header')).not.toContainText('隨便寫的字');
});

test('the way back keeps the filters the reader had set, even when the words name them too', async ({ page }) => {
  for (const [filters, kept] of [['&school=nthu', ['nthu', null, null]], ['&day=2&credits=3', [null, '2', '3']], ['', [null, null, null]]] as const) {
    await page.goto('/?q=' + encodeURIComponent('線代 清大 週二 3學分') + '&term=115-1' + filters, { waitUntil: 'networkidle' });
    await expect(page.locator('.results-list article')).toHaveCount(1);
    const back = new URL((await page.getByRole('link', { name: '改回原搜尋' }).getAttribute('href'))!, page.url()).searchParams;
    expect([back.get('school'), back.get('day'), back.get('credits')], filters).toEqual(kept);
    expect(back.get('q')).toBe('線代 清大 週二 3學分');
  }
  // Words that do not read as this search are never said to have made it.
  await page.goto('/?q=資料結構&term=all&added=school.day&asked=' + encodeURIComponent('線代 清大 週二'));
  await expect(page.getByRole('article').first()).toBeVisible();
  await expect(page.locator('.search-header')).not.toContainText('拆成');
});

test('an everyday word that also names a school only suggests it', () => {
  const schools = [{ slug: 'ncu', name: '國立中央大學' }, { slug: 'nthu', name: '國立清華大學' }] as Parameters<typeof searchSuggestions>[2];
  const complete = (query: string) => searchSuggestions(query, '', schools).map((choice) => choice.complete);
  expect(complete('中央 銀行')).toEqual([false]);
  for (const query of ['ncu 銀行', '國立中央大學 銀行', '中央大學 銀行', '清大 銀行', '銀行 週三']) expect(complete(query), query).toEqual([true]);
});

test('a weekday, credits, a term or a period in the words becomes a filter, and nothing is dropped in silence', async ({ page }) => {
  const read = async (words: string, extra = '&term=115-1') => {
    await page.goto('/?q=' + encodeURIComponent(words) + extra, { waitUntil: 'networkidle' });
    const params = new URL(page.url()).searchParams;
    return Object.fromEntries(['q', 'school', 'term', 'day', 'period', 'credits'].flatMap((name) => params.has(name) ? [[name, params.get(name)]] : []));
  };
  const back = page.getByRole('link', { name: '改回原搜尋' });
  // Conditions alone are a search.
  expect(await read('3學分 週二')).toEqual({ term: '115-1', day: '2', credits: '3' });
  await expect(page.locator('.search-header')).toContainText('已把「3學分 週二」當成篩選條件');
  expect(await read('線性代數 114-2')).toEqual({ q: '線性代數', term: '114-2' });
  await expect(page.locator('.results-list article').first()).toContainText('線性代數');
  expect(await back.getAttribute('href')).not.toContain('term=114-2');
  // A period is each school's own number: under a school it is a filter, across schools it asks which one.
  expect(await read('線代 清大 星期二第 3 節')).toEqual({ q: '線性代數', school: 'nthu', term: '115-1', day: '2', period: '3' });
  await expect(back).toBeVisible();
  expect(await read('線性代數 週二 第3節')).toEqual({ q: '線性代數 週二 第3節', term: '115-1' });
  const ways = page.getByRole('navigation', { name: '搜尋建議' });
  await expect(ways).toContainText('未套用：第 3 節（各校節次時間不同，請先選學校）');
  await ways.getByRole('link', { name: /^線性代數・國立清華大學・週二・第 3 節/ }).click();
  await expect(page.locator('.results-list article').first()).toBeVisible();
  expect(new URL(page.url()).searchParams.get('period')).toBe('3');
  // What no filter can take is named beside the suggestion that leaves it out.
  expect(await read('必修 線性代數')).toEqual({ q: '必修 線性代數', term: '115-1' });
  await expect(ways).toContainText('未套用：必修（目前不能篩選）');
});

test('words are read as filters only where the reading is certain', () => {
  const schools = [{ slug: 'nthu', name: '國立清華大學' }, { slug: 'ntnu', name: '國立臺灣師範大學' }] as Parameters<typeof searchSuggestions>[2];
  const terms = ['115-1', '114-2'];
  const read = (query: string, school = '', scope = {}) => searchSuggestions(query, school, schools, undefined, undefined, undefined, { terms, ...scope });
  expect(read('微積分 114-2')[0]).toMatchObject({ query: '微積分', term: '114-2', complete: true });
  // A term the reader had chosen stays until they pick the other one.
  expect(read('微積分 114-2', '', { term: '113-1' })[0]).toMatchObject({ term: '114-2', complete: false });
  expect(read('微積分 99-1')[0]).toMatchObject({ term: undefined, complete: false, unapplied: ['99-1 學期（沒有收錄）'] });
  expect(read('微積分 第N節', 'nthu')[0]).toMatchObject({ period: 'N', complete: true });
  expect(read('微積分 第3節', 'nthu', { period: '4' })).toEqual([]);
  expect(read('必修')).toEqual([]);
  expect(read('第3節')).toEqual([]);
  expect(read('微積分 週三 王示範')[0]).toMatchObject({ query: '微積分', instructor: '王示範', day: 3, complete: false });
  // Zero credits are a condition too.
  const filters = { query: '體育', school: 'nthu', term: '115-1', department: '', sort: 'relevance' as const };
  expect(askedHref('體育 清大 0學分', ['school', 'credits'], { ...filters, credits: 0 }, schools, terms)).toContain('exact=1');
  expect(askedHref('體育 清大 0學分', ['school', 'credits'], { ...filters, credits: 2 }, schools, terms)).toBeNull();
});

test('a term in the words that has no such course is named, never swapped for another in silence', async ({ page }) => {
  const ways = page.getByRole('navigation', { name: '搜尋建議' });
  // 計算機程式設計 is taught in 115-1 only.
  for (const scope of ['115-1', 'all']) {
    await page.goto('/?q=' + encodeURIComponent('計算機程式設計 114-2') + '&term=' + scope);
    await expect(ways.getByRole('link'), scope).toContainText('計算機程式設計・全部學期（114-2 沒有符合的班次）');
    await expect(page.locator('.results-list')).toHaveCount(0);
  }
  await page.goto('/?q=' + encodeURIComponent('資料結構 114-2 第3節') + '&term=115-1');
  await expect(ways.getByRole('link').first()).toContainText('全部學期（114-2 沒有符合的班次）');
  for (const href of await ways.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')!))) {
    expect(new URL(href, page.url()).searchParams.get('term')).toBe('all');
  }
});

test('two schools each say for themselves whether they have the term in the words', async ({ page }) => {
  // 線性代數 is at 清大 in both terms; 資料結構 is at 師大 and 交大 in 115-1 only. Both orders, both scopes.
  const { courses } = await (await page.request.get(`${API}/api/courses/search`, { params: { limit: '50' } })).json() as { courses: { title: string; school: string; term: string }[] };
  const has = (title: string, school: string, term?: string) => courses.some((course) => course.title === title && course.school === school && (!term || course.term === term));
  expect([has('資料結構', 'ntnu'), has('資料結構', 'nycu'), has('資料結構', 'ntnu', '114-2'), has('資料結構', 'nycu', '114-2')]).toEqual([true, true, false, false]);
  const links = page.locator('nav.empty-examples .found');
  for (const scope of ['115-1', 'all']) for (const pair of ['師大 交大', '交大 師大']) {
    await page.goto('/?q=' + encodeURIComponent(`資料結構 ${pair} 114-2`) + '&term=' + scope);
    await expect(links).toHaveCount(2);
    for (const link of await links.all()) await expect(link).toContainText('全部學期（114-2 沒有符合的班次）');
    await expect(page.locator('.left-out')).toHaveCount(0);
  }
  // Only 清大 has DEMO courses in 114-2: its link keeps the term, and the other one alone says what it could not apply.
  for (const scope of ['115-1', 'all']) for (const pair of ['清大 交大', '交大 清大']) {
    await page.goto('/?q=' + encodeURIComponent(`DEMO ${pair} 114-2`) + '&term=' + scope);
    await expect(links).toHaveCount(2);
    const [own, other] = [links.filter({ hasText: '清華' }), links.filter({ hasText: '陽明交通' })];
    await expect(own).toContainText('114-2 學期');
    await expect(own).toHaveAttribute('href', /term=114-2/);
    await expect(other).toContainText('全部學期（114-2 沒有符合的班次）');
    await expect(other).toHaveAttribute('href', /term=all/);
    await expect(page.locator('.left-out')).toHaveCount(0);
  }
});

test('a repeated name is one suggestion, and an unknown term list is not called a missing term', () => {
  const twice = searchSuggestions('劉示範 劉示範 週三', '', []);
  expect(new Set(twice.map((choice) => JSON.stringify([choice.query, choice.instructor]))).size).toBe(twice.length);
  expect(searchSuggestions('微積分 114-2', '', [])[0].unapplied).toEqual(['114-2 學期（目前無法確認有沒有收錄）']);
});
