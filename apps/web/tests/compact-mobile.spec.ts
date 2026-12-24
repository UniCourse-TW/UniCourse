import { expect, test, type Page } from '@playwright/test';
import { displayMenu, setCompact } from './display-menu';

/** 精簡顯示 on phones: more sections per screen, with the same facts, order and touch targets as the full view. */
const heights = (page: Page) => page.locator('.result').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

async function search(page: Page, width: number, scale = 1) {
  await page.setViewportSize({ width, height: 844 });
  if (scale !== 1) {
    await page.addInitScript((size) => {
      const apply = () => { document.documentElement.style.fontSize = size; };
      if (document.documentElement) apply();
      document.addEventListener('DOMContentLoaded', apply);
    }, `${16 * scale}px`);
  }
  await page.goto('/?term=all', { waitUntil: 'networkidle' });
}

async function compactOn(page: Page) {
  await setCompact(page, true);
  await expect(displayMenu(page).locator('summary')).toHaveText('排序與顯示 學期新到舊・精簡');
  await expect(page.locator('.section-summary.compact').first()).toBeVisible();
}

/** Every link, button and disclosure keeps 44px, inside its own result and clear of the others. */
async function targetProblems(page: Page) {
  return page.locator('.result').evaluateAll((rows) => {
    const problems: string[] = [];
    for (const row of rows) {
      row.scrollIntoView({ block: 'center', behavior: 'instant' });
      const frame = row.getBoundingClientRect();
      const targets = [...row.querySelectorAll<HTMLElement>('a, button, summary')].filter((el) => el.checkVisibility())
        .map((el) => ({ el, name: el.getAttribute('aria-label') ?? el.textContent?.trim(), box: el.getBoundingClientRect() }));
      targets.forEach(({ el, name, box }, index) => {
        if (box.height < 43.9 || box.width < 43.9) problems.push(`${name}: ${box.width}×${box.height}`);
        if (box.top < frame.top - .5 || box.bottom > frame.bottom + .5 || box.left < frame.left || box.right > frame.right) problems.push(`${name}: outside its result`);
        // With six expanded meetings at 200%, the row can be taller than the viewport.
        // Keep the original boxes for overlap checks, but hit-test each control on screen.
        if (frame.height > innerHeight) el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const hitBox = el.getBoundingClientRect();
        // The middle of each edge: the button's rounded corners are not part of it.
        const middle = [hitBox.left + hitBox.width / 2, hitBox.top + hitBox.height / 2];
        for (const [x, y] of [[hitBox.left + 3, middle[1]], [hitBox.right - 3, middle[1]], [middle[0], hitBox.top + 3], [middle[0], hitBox.bottom - 3]]) {
          const hit = document.elementFromPoint(x, y);
          if (!hit || !(el === hit || el.contains(hit))) problems.push(`${name}: covered by ${hit?.className}`);
        }
        for (const other of targets.slice(index + 1)) {
          const across = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
          const down = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
          if (across > .5 && down > .5) problems.push(`${name} overlaps ${other.name}`);
        }
      });
    }
    return problems;
  });
}

/** Text that leaves its result or sits on other text, and values shown out of reading order. */
async function layoutProblems(page: Page, facts = ['.title', '.meta', '.teachers', '.credits', '.when', '.seats']) {
  return page.locator('.result').evaluateAll((rows, facts) => {
    const problems: string[] = [];
    for (const row of rows) {
      const frame = row.getBoundingClientRect();
      const blocks = facts.map((selector) => {
        const rects: DOMRect[] = [];
        const walker = document.createTreeWalker(row.querySelector(selector)!, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const parent = walker.currentNode.parentElement!;
          if (!walker.currentNode.textContent!.trim() || !parent.checkVisibility() || getComputedStyle(parent.closest('dt') ?? parent).clipPath !== 'none') continue;
          const range = document.createRange();
          range.selectNodeContents(walker.currentNode);
          // Lines cut by the title's two-line limit are not on screen.
          const clip = parent.closest('.course-title')?.getBoundingClientRect().bottom ?? Infinity;
          rects.push(...[...range.getClientRects()].filter(({ top, height }) => top + height / 2 < clip));
        }
        return { selector, rects };
      });
      for (const { selector, rects } of blocks) {
        if (!rects.length) problems.push(`${selector}: nothing visible`);
        if (rects.some(({ left, right, bottom }) => left < frame.left || right > frame.right + .5 || bottom > frame.bottom)) problems.push(`${selector}: leaves its result`);
      }
      blocks.slice(1).forEach(({ selector, rects }, index) => {
        const last = blocks[index].rects.at(-1)!, first = rects[0];
        if (!last || !first) return;
        const below = first.top + first.height / 2 > last.bottom;
        if (!below && first.left < last.right) problems.push(`${selector}: before or over ${blocks[index].selector}`);
      });
      for (const meter of row.querySelectorAll('.meter')) {
        if (meter.getBoundingClientRect().right > frame.right) problems.push('meter: leaves its result');
      }
    }
    if (document.documentElement.scrollWidth > innerWidth) problems.push('page scrolls sideways');
    return problems;
  }, facts);
}

for (const [width, share, limit] of [[390, .64, 129], [320, .7, 200]] as const) {
  test(`compact results take far less height at ${width}px and lose no fact`, async ({ page }) => {
    await search(page, width);
    const rows = page.locator('.result');
    const facts = () => rows.evaluateAll((items) => items.map((row) => ({
      links: [...row.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.getAttribute('aria-label') ?? a.textContent]),
      button: row.querySelector('button')!.getAttribute('aria-label'),
      title: row.querySelector('.title')!.textContent,
      teachers: row.querySelector('.teachers')!.textContent,
      credits: row.querySelector('.credits')!.textContent,
      seats: row.querySelector('.seats')!.textContent,
      labels: row.querySelectorAll('dt').length
    })));
    const full = await heights(page);
    const before = await facts();
    await compactOn(page);
    const compact = await heights(page);
    expect(await facts()).toEqual(before);
    expect(average(compact)).toBeLessThan(average(full) * share);
    // Untimed rows keep their budget, plus the 7px of 14px labels and of giving every fact the same place on every card,
    // and 2px because bold digits from another system font sit a fraction lower on their line. The timetable now includes
    // the actual clock intervals (including breaks) or an explicit verification notice.
    const timing = await rows.locator('.when').evaluateAll((cells) => cells.map((cell) =>
      cell.querySelector('.clock') || cell.textContent?.includes('鐘點未確認') ? cell.querySelectorAll('.line').length : 0));
    expect(timing).toHaveLength(compact.length);
    compact.forEach((height, i) => expect(height).toBeLessThanOrEqual(limit + (timing[i] ? 20 * (1 + timing[i]) : 0)));
    const math = rows.filter({ hasText: '線性代數' }).filter({ hasText: '115-1' });
    await expect(math.locator('.when')).toContainText('週二 第 3、4 節（10:10–11:00、11:10–12:00）');
    await expect(math.locator('.when')).toContainText('週四 第 3 節（10:10–11:00）');
    await expect(rows.filter({ hasText: '鐘點未確認' }).first()).toBeVisible();
    await setCompact(page, false);
    await expect(displayMenu(page).locator('summary')).toHaveText('排序與顯示 學期新到舊');
    expect(await heights(page)).toEqual(full);
  });
}

test('a value without its own unit keeps a visible label; every label stays available to screen readers', async ({ page }) => {
  await search(page, 390);
  await compactOn(page);
  const row = (name: string) => page.getByRole('article').filter({ has: page.getByRole('heading', { name }) }).first();
  const shown = (name: string) => row(name).locator('dt').evaluateAll((labels) => labels
    .filter((label) => getComputedStyle(label).clipPath === 'none').map((label) => label.textContent));
  expect(await shown('線性代數')).toEqual(['修課／名額']);
  // 「未公布」 and 「未定」 say nothing about which fact they belong to.
  expect(await shown('教育心理學')).toEqual(['教師', '上課時間', '學分', '修課／名額']);
  expect(await shown('藝術與人文導論')).toEqual(['教師', '上課時間', '學分', '修課／名額']);
  await expect(row('線性代數').getByRole('term')).toHaveText(['教師', '上課時間', '學分', '修課／名額']);
});

for (const [width, scale] of [[390, 1], [320, 1], [768, 1], [390, 2], [320, 2]] as const) {
  test(`compact results keep 44px targets, reading order and bar scale at ${width}px, text ×${scale}`, async ({ page }) => {
    await search(page, width, scale);
    await compactOn(page);
    expect(await targetProblems(page)).toEqual([]);
    expect(await layoutProblems(page)).toEqual([]);
    const tracks = await page.locator('.result .seat-figure').evaluateAll((bars) => bars.map((bar) => {
      const { left, width } = bar.getBoundingClientRect();
      return [Math.round(left), Math.round(width)].join('/');
    }));
    expect(tracks.length).toBeGreaterThan(1);
    expect(new Set(tracks).size).toBe(1);
  });
}

for (const [width, scale] of [[390, 1], [320, 1], [390, 2]] as const) {
  test(`long titles, many teachers and folded meetings stay usable at ${width}px, text ×${scale}`, async ({ page }) => {
    await search(page, width, scale);
    await compactOn(page);
    // Lengthen two synthetic sections in the data the browser receives; the server catalog stays as seeded.
    await page.route('**/__data.json*', async (route) => {
      const response = await route.fetch();
      const lines = (await response.text()).split('\n').map((line) => {
        if (!line.trim()) return line;
        const message = JSON.parse(line);
        for (const flat of [message.data, ...(message.nodes ?? []).map((node: { data?: unknown[] } | null) => node?.data)]) {
          if (!Array.isArray(flat)) continue;
          const put = (value: unknown) => flat.push(value) - 1;
          for (const item of [...flat]) {
            if (!item || typeof item !== 'object' || !('scheduleText' in item) || !('instructors' in item)) continue;
            if (flat[item.title] === '計算機程式設計') {
              item.title = put('跨領域計算機程式設計與資料科學應用專題實作研討進階課程');
              item.instructors = put(['林範例', '陳樣本', '王示範', '歐陽示範', 'Alexandra Example-Montgomery'].map(put));
            } else if (flat[item.title] === '線性代數') {
              item.schedule = put([1, 2, 3, 4, 5, 6].map((day) => put({ day: put(day), periods: put(['3', '4'].map(put)) })));
            }
          }
        }
        return JSON.stringify(message);
      });
      await route.fulfill({ response, body: lines.join('\n') });
    });
    await page.evaluate(() => {
      const link = Object.assign(document.createElement('a'), { href: '/?term=115-1', textContent: '測試換頁' });
      document.querySelector('main')!.prepend(link);
      link.click();
    });
    const long = page.getByRole('article').filter({ hasText: '跨領域計算機' });
    await expect(long.locator('.teachers a')).toHaveCount(5);
    const folded = page.getByRole('article').filter({ hasText: '其餘 3 時段' });
    await expect(folded).toHaveCount(1);
    await expect(folded.locator('.section-summary')).toHaveClass(/compact/);
    expect(await targetProblems(page)).toEqual([]);
    expect(await layoutProblems(page)).toEqual([]);
    await folded.locator('summary').click();
    await expect(folded.locator('details')).toContainText('週六 第 3、4 節');
    expect(await targetProblems(page)).toEqual([]);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`keyboard focus follows the compact reading order with a visible ring (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await search(page, 390);
    await compactOn(page);
    const row = page.getByRole('article').first();
    await displayMenu(page).locator('summary').focus();
    const title = row.locator('[data-offering]');
    for (let presses = 0; presses < 12 && !(await title.evaluate((el) => el === document.activeElement)); presses++) await page.keyboard.press('Tab');
    const ring = () => page.evaluate(() => {
      const el = document.activeElement!;
      const style = getComputedStyle(el.querySelector('.link-text') ?? el);
      return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
    });
    await expect(title).toBeFocused();
    expect(await ring()).toEqual({ style: 'solid', width: 2 });
    await page.keyboard.press('Tab');
    await expect(row.getByRole('button')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(row.locator('.teachers a').first()).toBeFocused();
    expect(await ring()).toEqual({ style: 'solid', width: 2 });
    await page.screenshot({ path: test.info().outputPath(`focus-${colorScheme}.png`) });
  });
}

test('adding a candidate from a compact result still works and keeps its targets', async ({ page }) => {
  await search(page, 390);
  await compactOn(page);
  const row = page.getByRole('article').first();
  await row.getByRole('button', { name: /加入候選/ }).click();
  await expect(row.getByRole('button', { name: /移出候選/ })).toBeVisible();
  await expect(row.getByText('已加入')).toBeVisible();
  expect(await targetProblems(page)).toEqual([]);
  expect(await layoutProblems(page)).toEqual([]);
  await row.getByRole('button', { name: /移出候選/ }).click();
  await expect(row.getByRole('button', { name: /加入候選/ })).toBeVisible();
});

for (const [width, scale] of [[390, 1], [320, 1], [390, 2], [320, 2]] as const) {
  test(`sections under a course heading keep their targets apart at ${width}px, text ×${scale}`, async ({ page }) => {
    await search(page, width, scale);
    await page.goto('/?term=all&group=title', { waitUntil: 'networkidle' });
    await setCompact(page, true);
    await expect(page.locator('.section-only').first()).toBeVisible();
    expect(await targetProblems(page)).toEqual([]);
    // The heading above holds the course, the term and the credits.
    expect(await layoutProblems(page, ['.title', '.teachers', '.when', '.seats'])).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('the site header keeps its two rows at 360px where the system font is wide', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 844 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  // Stand in for a system font with wide Latin letters, such as DejaVu Sans on Linux.
  await page.addStyleTag({ content: '.wordmark span { letter-spacing: .02em !important; }' });
  const top = (selector: string) => page.locator(`.site-header ${selector}`).evaluate((node) => node.getBoundingClientRect().top);
  expect(await top('.tools')).toBeLessThan(await top('.wordmark') + 20);
});
