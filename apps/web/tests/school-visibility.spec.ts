import { expect, test } from '@playwright/test';

const department = `/schools/nthu/departments/${encodeURIComponent('示範數學系')}?term=115-1`;

test('school and department plots distinguish missing semesters, unpublished counts and zero', async ({ page }) => {
  await page.goto('/schools/nthu', { waitUntil: 'networkidle' });
  // The seed has only two semesters. Mount the real chart through the Playwright Vite server
  // with enough terms to exercise both plots without importing another school snapshot.
  await page.evaluate(async ({ svelte, history }) => {
    const { mount } = await import(svelte);
    const { default: History } = await import(history);
    const rows = [1, 10, 20, 0, 40, 20, 30, 20, 25].map((offerings, index) => ({
      term: `${111 + Math.floor(index / 2)}-${index % 2 + 1}`, offerings,
      enrolled: index === 2 ? null : offerings * 10
    }));
    for (const schoolLabel of ['學校', undefined]) {
      const target = document.createElement('section');
      target.setAttribute('aria-label', schoolLabel ?? '系所');
      document.querySelector('.school-page')!.append(target);
      mount(History, { target, props: { rows, schoolLabel, term: '115-1', termHref: (term: string) => `?term=${term}` } });
    }
  }, { svelte: '/@id/svelte', history: '/src/lib/schools-term-history.svelte' });

  const school = page.getByRole('region', { name: '學校', exact: true });
  const unit = page.getByRole('region', { name: '系所', exact: true });
  await expect(school.getByText('115-2 無資料')).toBeVisible();
  await expect(unit.getByRole('list', { name: '歷年開課圖例' }).getByText('無資料')).toBeVisible();
  const plots = school.or(unit).locator('.plot');
  await expect(plots).toHaveCount(3);
  for (const plot of await plots.all()) {
    await expect(plot.getByTitle('115-2 學期 · 無資料')).toHaveText('—');
    await expect(plot.locator('[title^="112-2 學期"]')).toHaveText('0');
    const heights = await plot.locator('.column i').evaluateAll((bars) => bars.map((bar) => bar.getBoundingClientRect().height));
    expect(heights[0] / heights[1]).toBeCloseTo(1 / 10);
  }
  await expect(unit.getByTitle('112-1 學期 · 未公布')).toHaveText('—');
  await unit.getByText('查看各學期數值與課表').click();
  const table = unit.getByRole('table');
  await expect(table.getByRole('row', { name: /^112-1/ })).toContainText('未公布');
  await expect(table.getByRole('row', { name: /^112-2/ }).getByRole('cell').first()).toHaveText('0');
  await expect(table.getByRole('row', { name: /^115-2/ })).toHaveCount(0);

  await page.setViewportSize({ width: 320, height: 844 });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  const year = unit.getByText('115', { exact: true }).last();
  const lines = await year.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
});

test('counts that never change are one sentence that keeps its terms, its gaps and its table', async ({ page }) => {
  await page.goto('/schools/nthu', { waitUntil: 'networkidle' });
  await page.evaluate(async ({ svelte, history }) => {
    const { mount } = await import(svelte);
    const { default: History } = await import(history);
    // 112-2 was never collected.
    const rows = ['111-1', '111-2', '112-1', '113-1', '113-2', '114-1', '114-2'].map((term) => ({ term, offerings: 3, enrolled: null }));
    // The first terms publish no headcount, and the rest never change.
    const later = ['111-1', '111-2', '112-1', '112-2', '113-1', '113-2', '114-1', '114-2'].map((term, index) => ({ term, offerings: index, enrolled: index < 2 ? null : 60 }));
    for (const [label, data] of [['固定', rows], ['部分', later]] as const) {
    const target = document.createElement('section');
    target.setAttribute('aria-label', label);
    document.querySelector('.school-page')!.append(target);
    mount(History, { target, props: { rows: data, term: '114-2', termHref: (term: string) => `?term=${term}` } });
    }
  }, { svelte: '/@id/svelte', history: '/src/lib/schools-term-history.svelte' });
  await expect(page.getByRole('region', { name: '部分', exact: true }).locator('.steady')).toHaveText('已公布修課人次 已公布的 6 個學期（112-1 至 114-2）都是 60 人次');
  const unit = page.getByRole('region', { name: '固定', exact: true });
  await expect(unit.locator('.steady')).toHaveText('開課班次 收錄的 7 個學期（111-1 至 114-2）都是 3 班');
  await expect(unit.locator('.plot')).toHaveCount(0);
  await expect(unit.getByRole('list', { name: '歷年開課圖例' })).toContainText('112-2 無資料');
  await unit.getByText('查看各學期數值與課表').click();
  await expect(unit.getByRole('table').getByRole('row', { name: /^111-2/ })).toContainText('未公布');
});

test('sections that all leave credits unpublished say so once in their heading, and past terms stay short', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/schools/nthu', { waitUntil: 'networkidle' });
  await page.evaluate(async ({ svelte, table }) => {
    const { mount } = await import(svelte);
    const { default: Table } = await import(table);
    const offerings = ['115-1', '114-2', '114-1'].map((term, index) => ({
      id: String(index + 1), sourceId: 'X', school: 'nthu', schoolName: '國立清華大學', term, title: '測試課程', courseCode: 'X101', classCode: '01',
      instructors: ['王示範'], department: '示範系', credits: null, requirement: 'required', requirementText: '必修', enrolled: 10, capacity: 20,
      schedule: [{ day: 2, periods: ['3', '4'], location: '示範館' }, { day: 4, periods: ['3'], location: '示範館' }], scheduleText: null, active: true, isDemo: true
    }));
    const target = document.createElement('section');
    target.setAttribute('aria-label', '清單');
    document.querySelector('.school-page')!.append(target);
    mount(Table, { target, props: { offerings, mode: 'instructor', caption: '班次', ratings: new Map(), showTerm: true, selfName: '王示範',
      groupTerms: new Map([['X101', offerings.map(({ term }) => [term, 1])]]) } });
  }, { svelte: '/@id/svelte', table: '/src/lib/schools-offering-table.svelte' });
  const list = page.getByRole('region', { name: '清單', exact: true });
  await expect(list.locator('.group-meta')).toContainText('學分未公布・必修');
  await expect(list.getByText('以下皆為示範資料')).toHaveCount(1);
  const rows = list.locator('.sections > li');
  await expect(rows.first()).toContainText('10:10–11:00');
  await expect(rows.nth(1).locator('.when .line').first()).toHaveText(/週二 第 3、4 節，週四 第 3 節/);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the timetable identifies the snapshot and the school link at both widths', async ({ page }) => {
    await page.goto(department);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.getByText('修課／名額為匯入時資料，非即時')).toBeVisible();
      const link = page.getByRole('link', { name: /^查校方名額：線性代數/ });
      await expect(link).toContainText('查校方名額');
      await expect(link).toHaveAttribute('rel', 'external');
      await expect(link).toHaveAttribute('href', 'https://www.nthu.edu.tw/');
      await link.click({ trial: true });
      if (width === 390) {
        const card = page.getByRole('list', { name: '115-1 學期開課班次' }).getByRole('listitem').first();
        const course = card.getByRole('link', { name: '線性代數', exact: true });
        await expect(course).toHaveText('線性代數');
        await expect(course).toHaveAccessibleDescription(/DEMO201.*01 班/);
        await expect(card).toContainText('匯入時餘 2 名');
        await expect(card.locator('.meeting .slot')).toHaveText(['週二 第 3、4 節（10:10–11:00、11:10–12:00）', '週四 第 3 節（10:10–11:00）']);
        await expect(card.getByText('示範館 101', { exact: true })).toHaveCount(1);
        await page.getByText('顯示選課代碼').click();
        await expect(card.getByText(/選課代碼 demo-11510-001/)).toBeVisible();
      } else {
        await expect(page.getByRole('columnheader', { name: '修課／名額' })).toBeVisible();
      }
    }
  });

  test('the website directory separates the school code and coverage status', async ({ page }) => {
    await page.goto('/landscape');
    const school = page.getByRole('heading', { name: /國立政治大學.*0001.*待收錄/ });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const code = await school.getByText('0001').boundingBox();
      const status = await school.getByText('待收錄').boundingBox();
      expect(status!.x - code!.x - code!.width).toBeGreaterThanOrEqual(4);
    }
  });
});
