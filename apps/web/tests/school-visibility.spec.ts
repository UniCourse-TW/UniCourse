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
