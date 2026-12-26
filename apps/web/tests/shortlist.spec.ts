import { expect, test, type Locator, type Page } from '@playwright/test';
import { clashTags, noteText } from '../src/lib/shortlist-format';
import { sharedTerms, trendSlots } from '../src/routes/shortlist/compare/trend';
import { API, WEB } from './servers';
const SEARCH = '/?q=線性&school=nthu&term=all';

test('identical clash labels keep separate offering keys, grouping multiple days per section', () => {
  const notes = ['22', '33'].flatMap((id) => [3, 5].map((day) => ({
    kind: 'schedule_overlap' as const, offeringIds: ['11', id], day, periods: ['3'], terms: []
  })));
  const tags = clashTags(notes, '11', () => '線性代數');
  expect(tags.map((tag) => tag.id)).toEqual(['22', '33']);
  expect(tags[0].text).toBe(tags[1].text);
  expect(tags[0].text).toContain('週三 第 3 節、週五 第 3 節');
});

test('a clash names a clock only where the timetable of that school and term is verified', () => {
  const note = (periods: string[]) => ({ kind: 'schedule_overlap' as const, offeringIds: ['11', '22'], day: 2, periods, terms: [] });
  const item = (id: string, school: string, term: string) => ({ offering: { id, school, term } }) as Parameters<typeof noteText>[2][number];
  for (const [school, term, periods, text] of [
    ['nthu', '114-2', ['n'], '週二 第 n 節'],
    ['nycu', '114-2', ['y', 'z', '1'], '週二 第 y、z、1 節'],
    ['nthu', '115-1', ['n'], '週二 12:10–13:00'],
    ['nycu', '115-2', ['n'], '週二 12:20–13:10'],
    ['nthu', '115-1', ['3', '4'], '週二 第 3、4 節']
  ] as const) {
    const [tag] = clashTags([note([...periods])], '11', () => '線性代數', { school, term });
    expect(tag.text, `${school} ${term}`).toBe(`與〈線性代數〉同時段：${text}`);
    expect(noteText(note([...periods]), (id) => id, [item('11', school, term), item('22', school, term)])).toContain(`都在${text}上課`);
  }
});

test('comparison charts share the union of terms and keep no record, unpublished and 0 apart', () => {
  const long = [
    { term: '99-2', enrolled: 40, capacity: 50 },
    { term: '113-1', enrolled: 0, capacity: null },
    { term: '114-1', enrolled: null, capacity: 60 }
  ];
  const short = [{ term: '114-1', enrolled: 30, capacity: null }, { term: '113-2', enrolled: 20, capacity: null }];
  const terms = sharedTerms([long, short]);
  expect(terms).toEqual(['99-2', '113-1', '113-2', '114-1']);
  expect(trendSlots(terms, long, 'enrolled').map((slot) => [slot.state, slot.value]))
    .toEqual([['value', 40], ['zero', 0], ['none', null], ['unpublished', null]]);
  expect(trendSlots(terms, short, 'enrolled').map((slot) => slot.state)).toEqual(['none', 'none', 'value', 'value']);
  expect(trendSlots(terms, long, 'capacity').map((slot) => slot.state)).toEqual(['value', 'unpublished', 'none', 'value']);
});

/**
 * Three 清大 courses with different histories: DEMO201 ran in 114-2 and 115-1, DEMO202 only in 115-1,
 * DEMO204 only in 114-2.
 */
async function unevenIds(page: Page) {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { school: 'nthu', limit: '50' } });
  const { courses } = (await response.json()) as { courses: { id: string; term: string; courseCode: string }[] };
  const ids = [['DEMO201', '115-1'], ['DEMO202', '115-1'], ['DEMO204', '114-2']]
    .map(([code, term]) => courses.find((course) => course.courseCode === code && course.term === term)?.id);
  expect(ids.every(Boolean)).toBe(true);
  return ids as string[];
}

/** The two 線性代數 sections in the fixtures: DEMO201 in 115-1 and in 114-2 (same course, two terms). */
async function linearIds(page: Page) {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { q: '線性', school: 'nthu' } });
  const { courses } = (await response.json()) as { courses: { id: string; term: string; courseCode: string }[] };
  const current = courses.find((course) => course.term === '115-1' && course.courseCode === 'DEMO201');
  const older = courses.find((course) => course.term === '114-2' && course.courseCode === 'DEMO201');
  expect(current && older).toBeTruthy();
  return { current: current!.id, older: older!.id };
}

/** The planner's sections, stated once per term beside that term's heading. */
const planLinks = (page: Page) => page.getByRole('link', { name: /^清交智慧排課/ });

async function register(page: Page) {
  const username = `sl_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const response = await page.request.post(`${API}/api/auth/register`, { data: { username, password: 'correct horse battery' } });
  expect(response.status()).toBe(201);
  const token = /uc_session=([^;]+)/.exec(response.headers()['set-cookie'] ?? '')?.[1];
  expect(token).toBeTruthy();
  return { username, token: token! };
}

test('saves sections from search, compares them and returns to the same search', async ({ page }) => {
  await page.goto(SEARCH, { waitUntil: 'networkidle' });
  const nav = page.getByRole('navigation', { name: '主要導覽' });
  await expect(nav.getByRole('link', { name: '候選清單 0 班（存在這個瀏覽器）' })).toBeVisible();

  // Both sections, from the phone cards; the page stays where it is and says what happened.
  for (const term of ['115-1', '114-2']) {
    const card = page.getByRole('article').filter({ hasText: term });
    await card.getByRole('button', { name: /^加入候選：線性代數/ }).click();
    await card.getByText('已加入', { exact: true }).click();
    await expect(card.getByRole('button', { name: /^移出候選/ })).toBeVisible();
  }
  await expect(page.getByText('已加入候選（共 2 班）')).toBeVisible();
  await expect(page).toHaveURL(/\/\?q=/);
  await expect(nav.getByRole('link', { name: '候選清單 2 班（存在這個瀏覽器）' })).toBeVisible();

  // Open one result, then come back through the course page's link: conditions and focus are kept.
  const searchUrl = page.url();
  await page.getByRole('article').filter({ hasText: '114-2' }).getByRole('link', { name: '線性代數' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '線性代數' })).toBeVisible();
  // The course page states the saved status beside a plain 「移出候選」 button.
  await expect(page.getByText('已在候選清單')).toBeVisible();
  await expect(page.getByRole('button', { name: /^移出候選：線性代數/ })).toBeVisible();
  await page.getByRole('link', { name: /回到搜尋結果\s*：「線性」/ }).click();
  await expect(page).toHaveURL(searchUrl);
  await expect(page.locator(':focus')).toHaveAttribute('href', /^\/courses\/\d+$/);
  await expect(page.locator('article.returned')).toContainText('114-2');

  // Both sections are saved in this browser; only the latest term is preselected.
  await nav.getByRole('link', { name: /^候選清單/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: '候選清單' })).toBeVisible();
  await expect(page.getByText('存在這個瀏覽器（未登入）')).toBeVisible();
  await expect(page.getByRole('link', { name: '登入並存到帳號' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /^比較 線性代數/ })).toHaveCount(2);
  await expect(page.getByText('這門課在 115-1 也有開課')).toBeVisible();

  // Tick the older one too (only the newest term is pre-ticked) and compare.
  await expect(page.locator('#compare-hint')).toContainText('再選 1 班');
  await page.getByRole('checkbox', { name: /114-2/ }).check();
  await page.locator('.compare-end').getByRole('button', { name: '比較所選 2 班' }).click();
  await expect(page).toHaveURL(/\/shortlist\/compare\?ids=\d+\.\d+$/);
  await expect(page.getByRole('heading', { level: 1, name: '並排比較 2 個班次' })).toBeVisible();
  const notes = page.getByRole('region', { name: /資料口徑不同的地方/ });
  await expect(notes).toContainText('班次來自不同學期（115-1、114-2）');
  await expect(notes).toContainText(/B（[^）]+） 是較舊學期的班次/);
  // Short facts are side by side at the top and are not repeated in the details below.
  const glance = page.getByRole('table', { name: '重點對照' });
  await expect(glance.getByRole('row', { name: /教師/ }).getByRole('link', { name: '王示範' })).toHaveCount(2);
  const offering = page.getByRole('region', { name: /學期的班次|各自學期的班次/ });
  await expect(offering.getByRole('heading', { name: /^上課時間地點/ })).toBeVisible();
  await expect(offering).not.toContainText(/王示範|必選修/);
  const history = page.getByRole('region', { name: /這門課的歷年資料/ });
  await expect(glance.getByRole('row', { name: /^歷年人次/ }).getByRole('cell')).toHaveText(['113', '113']);
  await expect(history.getByRole('img')).toHaveCount(0);
  await history.locator('.p-fold > summary').click();
  await expect(page.locator('#p-trend').getByText('累計 113 人次・2/2 期有公布')).toBeVisible();
  // A is current, B is older. Their history is shared, but only B has a newer section.
  await expect(history.getByRole('link', { name: /看最新班次/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /用候選清單排課/ })).toHaveAttribute('href', /^\/shortlist\/plan\?compare=\d+\.\d+&at=\d+$/);
  await expect(page.getByRole('img', { name: /114-2 至 115-1 共 2 期/ }).first()).toBeVisible();
  await page.getByRole('link', { name: /回到搜尋結果/ }).first().click();
  await expect(page).toHaveURL(searchUrl);
});

test('a single newest section can opt into a cross-term comparison of that course only', async ({ page }) => {
  const { current, older } = await linearIds(page);
  const otherCourse = (await unevenIds(page))[2];
  const saved = [current, otherCourse, older].join('.');
  await page.context().addCookies([{ name: 'uc_shortlist', value: saved, domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await expect(planLinks(page)).toHaveText(['清交智慧排課 · 帶入 115-1 的 1 班 →', '清交智慧排課 · 帶入 114-2 的 2 班 →']);
  const checked = page.locator('.pick input:checked');
  await expect(checked).toHaveCount(1);
  await expect(checked).toHaveValue(current);
  await expect(page.locator('.compare-top').getByRole('link', { name: '跨學期比較全部 3 班' })).toHaveAttribute('href', `/shortlist/compare?ids=${saved}`);
  expect((await checked.boundingBox())?.y).toBeLessThan(400);
  expect((await page.locator('.item h3 a').first().boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('button', { name: '跨學期補選同課 1 班（114-2）' }).click();
  await expect(page.locator('#compare-hint')).toContainText('跨學期');
  await expect(checked).toHaveCount(2);
  await expect(checked.last()).toHaveValue(older);
  // The shortcut is gone once used, so focus moves on to the action it enabled.
  const action = page.locator('.compare-top').getByRole('button', { name: '比較所選 2 班' });
  await expect(action).toBeFocused();
  await action.click();
  await expect(page).toHaveURL(`/shortlist/compare?ids=${current}.${older}`);
  const details = page.locator('.notes details:visible');
  await expect(details).not.toHaveAttribute('open');
  await details.locator('summary').click();
  await page.getByRole('button', { name: '只看差異' }).click();
  await expect(details).not.toHaveAttribute('open');
  await expect(page.locator('.notes .warn:visible').filter({ hasText: '不同學期' })).toBeVisible();
  await expect(page.locator('.phone .cands')).toBeHidden();
  await page.locator('.p-fold > summary').filter({ hasText: '班次資訊與操作' }).click();
  await expect(page.locator('.phone .cands')).toBeVisible();
  await expect(page.locator('.phone .p-same')).toHaveCount(0);
  await expect(page.locator('#p-seats')).toBeVisible();
  await expect(page.locator('#p-latest')).toContainText('看最新班次');
  await expect(page.locator('#p-latest a')).toBeVisible();
  // Only what differs is left of the history, so it is not folded.
  await expect(page.locator('.p-fold > summary').filter({ hasText: '歷年資料' })).toHaveCount(0);
  await page.getByRole('button', { name: '顯示全部' }).click();
  await expect(page.getByRole('table', { name: '重點對照' }).getByRole('row', { name: /教師/ })).toContainText('王示範');
  await page.locator('.p-fold > summary').filter({ hasText: '歷年資料' }).click();
  await expect(page.locator('#p-trend .bars')).toBeVisible();
  await expect(page.locator('#p-seats')).toContainText('非即時名額');
});

test('removes with undo, and explains an empty or single comparison', async ({ page }) => {
  const { current, older } = await linearIds(page);
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${current}.${older}`, domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const items = page.getByRole('listitem').filter({ has: page.getByRole('checkbox') });
  await expect(items).toHaveCount(2);
  await items.filter({ hasText: '114-2' }).getByRole('button', { name: /^移出候選：/ }).click();
  await expect(page.getByText('已移出候選（共 1 班）')).toBeVisible();
  await expect(items).toHaveCount(1);
  await page.getByRole('button', { name: '復原' }).click();
  await expect(page.getByText('已放回候選（共 2 班）')).toBeVisible();
  await expect(items).toHaveCount(2);

  await page.goto(`/shortlist/compare?ids=${current}`);
  await expect(page.getByRole('heading', { name: '再選一班才能比較' })).toBeVisible();
  await page.goto('/shortlist/compare?ids=999999999.888888888');
  await expect(page.getByText('有 2 個班次已找不到。', { exact: false })).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/shortlist');
  await expect(page.getByRole('heading', { name: '還沒有候選班次' })).toBeVisible();
  await expect(page.getByRole('link', { name: '去查課' })).toHaveAttribute('href', '/#course-search');
});

test('a signed-in list follows the account to another browser, and a browser list is merged on request', async ({ page, browser }) => {
  const { current, older } = await linearIds(page);
  const { username, token } = await register(page);
  await page.context().addCookies([
    { name: 'uc_session', value: token, domain: '127.0.0.1', path: '/' },
    { name: 'uc_shortlist', value: older, domain: '127.0.0.1', path: '/' }
  ]);

  await page.goto(`/courses/${current}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /^加入候選：線性代數/ }).click();
  await expect(page.getByText('已加入候選（共 1 班）')).toBeVisible();

  // The browser list (from before signing in) is not merged silently.
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await expect(page.getByText(`已存到帳號 @${username}`, { exact: false })).toBeVisible();
  await expect(page.getByText('這個瀏覽器還有 1 班', { exact: false })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ has: page.getByRole('checkbox') })).toHaveCount(1);
  await page.getByRole('button', { name: '把 1 班存到帳號' }).click();
  await expect(page.getByText('已把 1 班存到帳號')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ has: page.getByRole('checkbox') })).toHaveCount(2);
  await expect(page.getByText('這個瀏覽器還有', { exact: false })).toHaveCount(0);

  // Another device: same account, empty browser.
  const other = await browser.newContext({ ...test.info().project.use });
  await other.addCookies([{ name: 'uc_session', value: token, domain: '127.0.0.1', path: '/' }]);
  const phone = await other.newPage();
  await phone.goto(`${WEB}/shortlist`);
  await expect(phone.getByRole('listitem').filter({ has: phone.getByRole('checkbox') })).toHaveCount(2);
  await other.close();
});

for (const action of ['discard', 'import'] as const) {
  test(`browser list ${action} locks both actions until refresh, and unlocks after an error`, async ({ page }) => {
    const { current } = await linearIds(page);
    const { token } = await register(page);
    await page.context().addCookies([
      { name: 'uc_session', value: token, domain: '127.0.0.1', path: '/' },
      { name: 'uc_shortlist', value: current, domain: '127.0.0.1', path: '/' }
    ]);
    await page.goto('/shortlist', { waitUntil: 'networkidle' });
    const panel = page.getByRole('region', { name: '尚未存到帳號的候選' });
    if (action === 'discard') await panel.getByText('不用了，清除這個瀏覽器的清單').click();
    const submit = panel.getByRole('button', { name: action === 'import' ? /存到帳號|存入中/ : /^確定清除|清除中/ });
    const other = panel.locator(`form:not([action="?/${action}"])`);
    const posts: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST') posts.push(new URL(request.url()).search);
    });

    await page.route((url) => url.search === `?/${action}`, (route) => route.abort(), { times: 1 });
    await submit.click();
    await expect(page.getByText(/無法確認處理結果/)).toBeVisible();
    await expect(submit).toBeEnabled();
    await expect(submit).toBeFocused();
    const otherSubmit = other.locator('button:not([type="button"])');
    await expect(otherSubmit).toBeEnabled();

    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/shortlist/__data.json*', async (route) => { await hold; await route.continue(); });
    const refreshing = page.waitForRequest('**/shortlist/__data.json*');
    await submit.click();
    await refreshing;
    try {
      await expect(submit).toHaveAttribute('aria-busy', 'true');
      await expect(submit).toBeDisabled();
      await expect(otherSubmit).toBeDisabled();
      // requestSubmit bypasses disabled buttons. The shared submit guard must also reject it.
      await other.evaluate((form: HTMLFormElement) => form.requestSubmit());
    } finally {
      release();
    }
    await expect(panel).toHaveCount(0);
    expect(posts).toEqual([`?/${action}`, `?/${action}`]);
    await expect(page.getByRole('heading', { level: 1, name: '候選清單' })).toBeFocused();
    await expect(page.locator('.item')).toHaveCount(action === 'import' ? 1 : 0);
  });
}

/** The first `count` 115-1 sections in the fixtures (which have six), as the search lists them. */
async function currentIds(page: Page, count: number) {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '20' } });
  const ids = ((await response.json()) as { courses: { id: string }[] }).courses.map(({ id }) => id).slice(0, count);
  expect(ids).toHaveLength(count);
  return ids;
}

const localList = async (page: Page) => (await page.context().cookies()).find(({ name }) => name === 'uc_shortlist')?.value;

/** Signed in to a new account while the browser still holds `ids`. */
async function signedInWith(page: Page, ids: string[]) {
  const account = await register(page);
  await page.context().addCookies([
    { name: 'uc_session', value: account.token, domain: '127.0.0.1', path: '/' },
    { name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }
  ]);
  return account;
}

test('clearing the browser list names its sections and needs a second step that can be cancelled', async ({ page }) => {
  const ids = await currentIds(page, 5);
  const { username } = await signedInWith(page, [...ids, '999999999']);
  const posts: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.setViewportSize({ width: 320, height: 850 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });

  await expect(page.locator('.head')).toContainText('目前使用帳號清單');
  await expect(page.locator('.head')).not.toContainText('已存到帳號');
  const panel = page.getByRole('region', { name: '尚未存到帳號的候選' });
  // What is waiting, without saying whose account it would go to.
  await expect(panel).toContainText('這個瀏覽器還有 6 班');
  await expect(panel).not.toContainText(username);
  await expect(panel.getByRole('listitem')).toHaveCount(3);
  await expect(panel.getByRole('listitem').first()).toContainText('115-1');
  await panel.getByText('其餘 2 班').click();
  await expect(panel.getByRole('listitem')).toHaveCount(5);
  await expect(panel).toContainText('另有 1 班找不到資料，無法存到帳號');

  const opener = panel.locator('summary', { hasText: '不用了，清除這個瀏覽器的清單' });
  const confirm = panel.getByRole('button', { name: '確定清除 6 班' });
  await expect(confirm).toBeHidden();
  await opener.press('Enter');
  await expect(confirm).toBeVisible();
  await expect(panel).toContainText('確定清除這 6 班？清除後無法復原，帳號清單不會變更。');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // The first stop after opening is the way out, not the destructive button.
  await page.keyboard.press('Tab');
  await expect(panel.getByRole('button', { name: '取消' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirm).toBeHidden();
  await expect(opener).toBeFocused();
  await opener.press('Enter');
  await confirm.focus();
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(opener).toBeFocused();
  expect(posts).toEqual([]);
  expect(await localList(page)).toBe([...ids, '999999999'].join('.'));

  await opener.click();
  await confirm.click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByText('已清除確認的班次，帳號清單未變更')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: '候選清單' })).toBeFocused();
  expect(posts).toHaveLength(1);
  expect(await localList(page)).toBeUndefined();
});

test('the server clears only confirmed sections, and never a signed-out visitor’s only list', async ({ page }) => {
  const [first, second, third] = await currentIds(page, 3);
  await signedInWith(page, [first, second, third]);
  const discard = async (form: Record<string, string>) => (await (await page.request.post('/shortlist?/discard', {
    form, headers: { origin: WEB, accept: 'application/json', 'x-sveltekit-action': 'true' }
  })).json()) as { type: string; status: number };
  expect(await discard({})).toMatchObject({ type: 'failure', status: 400 });
  expect(await localList(page)).toBe([first, second, third].join('.'));
  // `third` was added in another tab after the confirmation was shown.
  expect(await discard({ ids: `${first}.${second}` })).toMatchObject({ type: 'success' });
  expect(await localList(page)).toBe(third);
  await page.context().clearCookies({ name: 'uc_session' });
  expect(await discard({ ids: third })).toMatchObject({ type: 'failure', status: 401 });
  expect(await localList(page)).toBe(third);
});

test('import saves only the named sections and keeps missing and later additions in the browser', async ({ page }) => {
  const [first, later] = await currentIds(page, 2);
  await signedInWith(page, [first, '999999999']);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const panel = page.getByRole('region', { name: '尚未存到帳號的候選' });
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${later}.${first}.999999999`, domain: '127.0.0.1', path: '/' }]);
  await panel.getByRole('button', { name: /班存到帳號/ }).click();
  await expect.poll(() => localList(page), { timeout: 3000 }).toBe(`${later}.999999999`);
  await expect(panel.getByRole('button', { name: '把 1 班存到帳號' })).toBeVisible();
  await expect(page.locator('#item-' + first)).toBeVisible();
  await expect(page.locator('#item-' + later)).toHaveCount(0);
  await panel.getByRole('button', { name: '把 1 班存到帳號' }).click();
  await expect(page.locator('#item-' + later)).toBeVisible();
  await expect(panel.getByRole('button', { name: /班存到帳號/ })).toHaveCount(0);
  await expect(panel).toContainText('找不到資料');
  expect(await localList(page)).toBe('999999999');
});

test('a pending import cannot save the browser list to a different signed-in account', async ({ page }) => {
  const [first] = await currentIds(page, 1);
  await signedInWith(page, [first]);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const other = await register(page);
  await page.context().addCookies([{ name: 'uc_session', value: other.token, domain: '127.0.0.1', path: '/' }]);
  await page.getByRole('button', { name: '把 1 班存到帳號' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '登入帳號已變更' }).first()).toBeVisible({ timeout: 3000 });
  expect(await localList(page)).toBe(first);
  expect((await (await page.request.get(`${API}/api/me/saved`)).json()).items).toEqual([]);
});

test('two tabs changing the browser list at once both keep their change', async ({ page }) => {
  const { current, older } = await linearIds(page);
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${current}.${older}`, domain: '127.0.0.1', path: '/' }]);
  const response = await page.request.get(`${API}/api/courses/search`, { params: { q: '微積分', school: 'nthu', term: '114-2' } });
  const calculus = ((await response.json()) as { courses: { id: string }[] }).courses[0]?.id;
  expect(calculus).toBeTruthy();
  const other = await page.context().newPage();
  await page.goto(`/courses/${calculus}`, { waitUntil: 'networkidle' });
  await other.goto('/shortlist', { waitUntil: 'networkidle' });
  // Both requests start from the same cookie; the second waits for the first (shared Web Lock), so it
  // carries the cookie the first one set instead of overwriting it.
  await Promise.all([
    page.getByRole('button', { name: /^加入候選：微積分/ }).click(),
    other.getByRole('listitem').filter({ hasText: '114-2' }).getByRole('button', { name: /^移出候選：/ }).click()
  ]);
  await expect(page.getByRole('button', { name: /^移出候選：微積分/ })).toBeVisible();
  await expect(other.getByText(/^已移出候選/)).toBeVisible();
  await expect.poll(async () => {
    const cookie = (await page.context().cookies()).find((entry) => entry.name === 'uc_shortlist')?.value ?? '';
    return cookie.split('.').sort();
  }).toEqual([calculus!, current].sort());
  await other.close();
});

test('sections of two schools with no published teacher are not 「相同」', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '20' } });
  const courses = ((await response.json()) as { courses: { id: string; school: string; instructors: string[] }[] }).courses;
  const bare = courses.filter((course) => !course.instructors.length);
  const pair = [bare.find((course) => course.school === 'nthu'), bare.find((course) => course.school !== 'nthu')];
  expect(pair[0] && pair[1]).toBeTruthy();
  await page.goto(`/shortlist/compare?ids=${pair.map((course) => course!.id).join('.')}`);
  const teacher = page.locator('#p-teacher');
  await expect(teacher).toBeVisible();
  await expect(page.locator('.notes .warn:visible').filter({ hasText: '跨校比較' })).toBeVisible();
  await expect(teacher.getByText('全部相同')).toHaveCount(0);
});

test('two sections with no published seats are not folded into 「全部相同」', async ({ page }) => {
  // 資料結構 DEMO101 at NTNU and NYCU: neither publishes 修課人數 or 名額.
  const response = await page.request.get(`${API}/api/courses/search`, { params: { q: '資料結構', term: '115-1' } });
  const courses = ((await response.json()) as { courses: { id: string; enrolled: number | null; capacity: number | null }[] }).courses;
  const bare = courses.filter((course) => course.enrolled == null && !course.capacity);
  expect(bare.length).toBeGreaterThanOrEqual(2);
  await page.goto(`/shortlist/compare?ids=${bare.slice(0, 2).map((course) => course.id).join('.')}`);
  const seats = page.locator('#p-seats');
  await expect(seats).toBeVisible();
  await expect(seats.getByText(/相同/)).toHaveCount(0);
  // Each column keeps its own cell (no shared 「A B」 cell for missing data).
  await expect(seats.locator('.p-cell')).toHaveCount(2);
  // The lack of reviews is one coverage note, never an equal rating. Keep each school's link.
  const reviews = page.getByRole('region', { name: /評價來源/ });
  await expect(reviews).toContainText('各班皆無站內評價・尚未收錄各校看板');
  await expect(reviews.getByText(/相同|★/)).toHaveCount(0);
  await expect(reviews.getByRole('link', { name: /校方課程頁/ })).toHaveCount(0);
  await reviews.locator('.p-fold > summary').click();
  await expect(reviews.getByRole('link', { name: /校方課程頁/ })).toHaveCount(2);
});

test('an instructor opened from a course leads back to that section', async ({ page }) => {
  const { current } = await linearIds(page);
  await page.goto(`/courses/${current}`);
  await page.locator('.key-facts').getByRole('link', { name: '王示範' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '王示範' })).toBeVisible();
  const back = page.getByRole('link', { name: /^回到 線性代數\s*（115-1 班次 01）/ });
  await expect(back).toHaveAttribute('href', `/courses/${current}`);
  // The page keeps one place in the site, however it was reached.
  await expect(page.getByRole('navigation', { name: '主要導覽' }).locator('.tabs [aria-current]:visible')).toHaveText('學校');
  // Rendered by the server from `from`, so it survives a reload.
  await page.reload();
  await back.click();
  await expect(page).toHaveURL(new RegExp(`/courses/${current}$`));
});

test('dropping a column from the comparison can be undone', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '3' } });
  const ids = ((await response.json()) as { courses: { id: string }[] }).courses.map((course) => course.id).slice(0, 3);
  expect(ids).toHaveLength(3);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.goto(`/shortlist/compare?ids=${ids.join('.')}`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { level: 1, name: '並排比較 3 個班次' })).toBeVisible();
  await page.locator('.p-fold > summary').filter({ hasText: '班次資訊與操作' }).click();
  await page.getByRole('link', { name: /^不比這班：A（/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: '並排比較 2 個班次' })).toBeVisible();
  await expect(page.getByText('已從這次比較拿掉 A，它仍在候選清單')).toBeVisible();
  await page.getByRole('button', { name: '復原', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: '並排比較 3 個班次' })).toBeVisible();
});

test('returning to swap sections keeps the remaining comparison, without changing saved sections', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '4' } });
  const ids = ((await response.json()) as { courses: { id: string }[] }).courses.map(({ id }) => id);
  const saved = ids.slice(0, 3).join('.');
  await page.context().addCookies([{ name: 'uc_shortlist', value: saved, domain: '127.0.0.1', path: '/' }]);
  await page.goto(`/shortlist/compare?ids=${saved}`, { waitUntil: 'networkidle' });
  await page.locator('.p-fold > summary').filter({ hasText: '班次資訊與操作' }).click();
  await page.getByRole('link', { name: /^不比這班：B/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('並排比較 2 個班次');
  await page.getByRole('link', { name: /回候選清單換班/ }).click();
  const checked = page.locator('.pick input:checked');
  await expect(checked).toHaveCount(2);
  await expect(page.locator(`.pick input[value="${ids[1]}"]`)).not.toBeChecked();
  await page.reload({ waitUntil: 'networkidle' });
  await expect(checked).toHaveCount(2);
  await page.getByRole('button', { name: '恢復預選' }).click();
  await expect(checked).toHaveCount(3);
  // A shared link can include a section outside the list. Only the intersection should be checked.
  await page.goto(`/shortlist/compare?ids=${ids[1]}.${ids[3]}`, { waitUntil: 'networkidle' });
  await page.getByRole('navigation', { name: '返回' }).getByRole('link', { name: /候選清單/ }).click();
  await expect(checked).toHaveCount(1);
  await expect(checked).toHaveValue(ids[1]);
  expect((await page.context().cookies()).find(({ name }) => name === 'uc_shortlist')?.value).toBe(saved);
});

test('four columns fit the document and table frame with pinned headers at tablet widths', async ({ page }) => {
  const ids = [...await unevenIds(page), (await linearIds(page)).older];
  await page.goto(`/shortlist/compare?ids=${ids.join('.')}`, { waitUntil: 'networkidle' });
  for (const width of [844, 900]) {
    await page.setViewportSize({ width, height: 600 });
    const frame = page.getByRole('region', { name: '班次比較表' });
    await expect(frame).toBeVisible();
    await expect(frame.locator('thead .cand')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await frame.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const header = frame.locator('thead .cand').first();
    await expect(header).toHaveCSS('position', 'sticky');
    await frame.evaluate((node) => window.scrollBy(0, node.getBoundingClientRect().top + 100));
    expect((await header.boundingBox())?.y).toBeGreaterThanOrEqual(0);
  }
});

test('seat figures get equal space and each bar shows the share of its own quota', async ({ page }) => {
  const ids = await unevenIds(page);
  await page.goto(`/shortlist/compare?ids=${ids.join('.')}`, { waitUntil: 'networkidle' });
  for (const [width, largeText] of [[320, false], [390, true], [390, false]] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate((large) => document.documentElement.toggleAttribute('data-large-text', large), largeText);
    const seats = page.locator('#p-seats');
    // Only DEMO201 publishes a quota. Labels without a bar must still get the same space.
    const figures = await seats.locator('.seat-figure').evaluateAll((nodes) => nodes.map((node) => {
      const { x, width } = node.getBoundingClientRect();
      return [x, width];
    }));
    expect(figures).toHaveLength(3);
    expect(figures[1]).toEqual(figures[0]);
    expect(figures[2]).toEqual(figures[0]);
    // A headcount without a quota (or with the zero supplied beside a real headcount) has no share to draw.
    await expect(seats.locator('.meter')).toHaveCount(1);
    const share = await seats.locator('.meter').evaluate((node) =>
      node.querySelector('.fill')!.getBoundingClientRect().width / node.getBoundingClientRect().width);
    expect(share).toBeCloseTo(58 / 60);
  }
});

test('headcounts without a published quota show their numbers and no bar on either page', async ({ page }) => {
  const [, second, third] = await unevenIds(page);
  const saved = [second, third].join('.');
  await page.context().addCookies([{ name: 'uc_shortlist', value: saved, domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist');
  await expect(page.locator('.item .seat-figure .nums')).toHaveText([/^\d+ \/ 未公布$/, /^\d+ \/ 未公布$/]);
  await expect(page.locator('.item .meter')).toHaveCount(0);
  await page.goto(`/shortlist/compare?ids=${saved}`);
  await expect(page.locator('#p-seats .nums')).toHaveCount(2);
  await expect(page.locator('#p-seats .meter')).toHaveCount(0);
  await expect(page.locator('#p-seats .row-hint')).toHaveText('匯入時資料，非即時名額');
});

test('adjacent sections share a desktop history plot but retain distinct latest-term actions', async ({ page }) => {
  const [current, second, third] = await unevenIds(page);
  const { older } = await linearIds(page);
  await page.goto(`/shortlist/compare?ids=${current}.${older}.${second}.${third}`, { waitUntil: 'networkidle' });
  for (const width of [844, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    const table = page.getByRole('region', { name: '班次比較表' });
    const trend = table.getByRole('row').filter({ hasText: '歷年修課人數' });
    await expect(trend.locator('td')).toHaveCount(3);
    await expect(trend.locator('td').first()).toHaveAttribute('colspan', '2');
    await expect(trend.locator('.bar-top')).toHaveText(Array(3).fill('共同最高 80 人'));
    await expect(trend.locator('.bar-axis')).toHaveText(Array(3).fill('114-2115-1'));
    const widths = await trend.locator('.trend').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width));
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1);
    const latest = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '最新學期' }) });
    await expect(latest.locator('td').first()).not.toContainText('看最新班次');
    await expect(latest.locator('td').nth(1)).toContainText('看最新班次');
  }
});

test('an empty shortlist can keep chosen sections from a shared comparison before swapping', async ({ page }) => {
  const ids = [...await unevenIds(page), (await linearIds(page)).older];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/shortlist/compare?ids=${ids.join('.')}`, { waitUntil: 'networkidle' });
  const saved = async () => (await page.context().cookies()).find(({ name }) => name === 'uc_shortlist')?.value;
  const footer = page.getByRole('navigation', { name: '比較完之後' });
  await expect(footer.getByRole('link', { name: /回候選清單換班/ })).toHaveCount(0);
  const candidates = page.locator('#compare-candidates');
  await footer.getByRole('link', { name: /先加入要保留的班次再換班/ }).click();
  await expect(page.locator('#compare-save')).toBeFocused();
  await expect(candidates).toBeInViewport();
  expect(await saved()).toBeUndefined();
  for (const letter of ['A', 'C']) {
    await candidates.getByRole('button', { name: new RegExp(`^加入候選：${letter}（`) }).click();
    await expect(candidates.getByRole('button', { name: new RegExp(`^移出候選：${letter}（`) })).toBeVisible();
  }
  await footer.getByRole('link', { name: /回候選清單換班/ }).click();
  await expect(page.locator('.pick input:checked')).toHaveCount(2);
  for (const id of [ids[0], ids[2]]) await expect(page.locator(`.pick input[value="${id}"]`)).toBeChecked();
  expect(await saved()).toBe(`${ids[2]}.${ids[0]}`);
});

test('the empty-list shortcut reveals candidate actions in differences mode', async ({ page }) => {
  const { current, older } = await linearIds(page);
  await page.goto(`/shortlist/compare?ids=${current}.${older}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '只看差異' }).click();
  const candidates = page.locator('#compare-candidates');
  await expect(candidates).toBeHidden();
  await page.getByRole('link', { name: /先加入要保留的班次再換班/ }).click();
  await expect(candidates.getByRole('button', { name: /^加入候選：A/ })).toBeInViewport();
  await expect(page.getByRole('button', { name: '顯示全部' })).toBeVisible();
});

test('a shared comparison does not claim unsaved sections are in the shortlist', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '3' } });
  const ids = ((await response.json()) as { courses: { id: string }[] }).courses.slice(0, 3).map((o) => o.id);
  await page.goto(`/shortlist/compare?ids=${ids.join('.')}`, { waitUntil: 'networkidle' });
  await expect(page.getByText(/其中 3 班未加入候選/)).toBeVisible();
  await expect(page.getByRole('link', { name: /用候選清單排課/ })).toHaveCount(0);
  await page.getByRole('link', { name: /^不比這班：A/ }).click();
  await expect(page.getByText('已從這次比較拿掉 A', { exact: true })).toBeVisible();
  await expect(page.getByText(/其中 2 班未加入候選/)).toBeVisible();
});

test('history charts line up by term and state their shared maximum', async ({ page }) => {
  const ids = await unevenIds(page);
  await page.goto(`/shortlist/compare?ids=${ids.join('.')}`, { waitUntil: 'networkidle' });
  for (const [width, scope] of [[390, '.phone #p-trend'], [1280, '.desktop tr:has(> th:text("歷年修課人數"))']] as const) {
    await page.setViewportSize({ width, height: 850 });
    if (width === 390) {
      const history = page.getByRole('region', { name: /這門課的歷年資料/ });
      await expect(page.getByRole('table', { name: '重點對照' }).getByRole('row', { name: /^歷年人次/ }).getByRole('cell')).toHaveText(['113', '72', '80']);
      const expand = history.locator('.p-fold > summary');
      expect((await expand.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await expect(history.locator('.trend').first()).toBeHidden();
      await expand.click();
    }
    const charts = page.locator(`${scope} .trend`);
    await expect(charts).toHaveCount(3);
    for (const chart of await charts.all()) {
      await expect(chart).toBeVisible();
      await expect(chart.locator('.bar-top')).toHaveText('共同最高 80 人');
      await expect(chart.locator('.bar-axis')).toHaveText('114-2115-1');
      await expect(chart.locator('.slot')).toHaveCount(2);
    }
    // DEMO202 has no 114-2 record: its one bar sits under 115-1, not at the start of the chart.
    await expect(charts.nth(1).locator('.slot').first()).toHaveAttribute('title', '114-2：沒有紀錄');
    await expect(charts.nth(1).locator('.slot').first().locator('.bar')).toHaveCount(0);
    await expect(charts.nth(1).locator('.slot').last()).toHaveAttribute('title', '115-1：72 人');
    // DEMO204 is the reverse: 114-2 only, and its 80 is the shared maximum, so it fills the height.
    await expect(charts.nth(2).locator('.slot').first()).toHaveAttribute('title', '114-2：80 人');
    await expect(charts.nth(2).locator('.slot').last()).toHaveAttribute('title', '115-1：沒有紀錄');
    await expect(charts.nth(2).locator('.bar')).toHaveAttribute('style', /100%/);
    await expect(charts.nth(1).getByRole('img')).toHaveAttribute('aria-label', /共用學期軸另有 1 期沒有紀錄；圖頂為共同最高 80 人/);
    const offsets = await charts.evaluateAll((nodes) => nodes.map((node) => {
      const slot = node.querySelector('.slot:last-child')!.getBoundingClientRect();
      return [slot.x - node.getBoundingClientRect().x, slot.width].map(Math.round);
    }));
    expect(offsets[1]).toEqual(offsets[0]);
    expect(offsets[2]).toEqual(offsets[0]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('sections of a shared comparison can be added one by one without leaving it', async ({ page }) => {
  const ids = await unevenIds(page);
  const other = (await linearIds(page)).older;
  await page.context().addCookies([{ name: 'uc_shortlist', value: other, domain: '127.0.0.1', path: '/' }]);
  await page.goto(`/shortlist/compare?ids=${ids.join('.')}`, { waitUntil: 'networkidle' });
  const url = page.url();
  const saved = async () => (await page.context().cookies()).find((entry) => entry.name === 'uc_shortlist')?.value;
  // Opening the link saves nothing.
  await expect(page.getByText(/其中 3 班未加入候選（A、B、C）/)).toBeVisible();
  expect(await saved()).toBe(other);

  const candidates = page.getByRole('list', { name: '比較的班次' });
  await expect(candidates.getByRole('link', { name: /^清華\s*（國立清華大學）$/ })).toHaveCount(3);
  await candidates.getByRole('button', { name: /^加入候選：B（/ }).click();
  const added = candidates.getByRole('button', { name: /^移出候選：B（/ });
  await expect(added).toBeFocused();
  await expect(page.getByText(/其中 2 班未加入候選（A、C）/)).toBeVisible();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { level: 1, name: '並排比較 3 個班次' })).toBeVisible();
  expect(await saved()).toBe(`${ids[1]}.${other}`);

  // Taking it back can itself be undone, and the letters never move.
  await added.click();
  await expect(page.getByText(/其中 3 班未加入候選（A、B、C）/)).toBeVisible();
  await page.getByRole('button', { name: '復原', exact: true }).click();
  await expect(added).toBeVisible();
  for (const letter of ['A', 'C']) {
    await candidates.getByRole('button', { name: new RegExp(`^加入候選：${letter}（`) }).click();
    await expect(candidates.getByRole('button', { name: new RegExp(`^移出候選：${letter}（`) })).toBeVisible();
  }
  await expect(page.getByText('這次比較的 3 班都已在候選清單。')).toBeVisible();
  await expect(page).toHaveURL(url);
});

test('unresolved IDs stay distinct from an empty shortlist and can be removed', async ({ page }) => {
  await page.context().addCookies([{ name: 'uc_shortlist', value: '999999999', domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: '有 1 班找不到資料' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '還沒有候選班次' })).toHaveCount(0);
  // Without any section to follow, the header says where the list is kept, and the way back keeps its width.
  await expect(page.locator('.head')).toContainText('存在這個瀏覽器（未登入）');
  await expect(page.locator('.head').getByRole('link', { name: '登入並存到帳號' })).toBeVisible();
  const search = (await page.getByRole('link', { name: '去查課' }).boundingBox())!;
  expect(search.width).toBeGreaterThan(search.height);
  await page.getByText('查看班次 ID 與移出選項').click();
  await page.getByRole('button', { name: '移出班次 ID 999999999' }).click();
  await expect(page.getByRole('heading', { name: '還沒有候選班次' })).toBeVisible();
});

test('at the comparison limit a phone can jump to the first checked row and swap it', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '5' } });
  const ids = ((await response.json()) as { courses: { id: string }[] }).courses.slice(0, 5).map((o) => o.id);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 320, height: 850 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const selected = page.locator('.pick input:checked');
  await expect(selected).toHaveCount(4);
  const first = await selected.first().inputValue();
  const next = await page.locator('.pick input:not(:checked)').inputValue();
  await page.locator('.picked > summary').click();
  await page.getByRole('list', { name: '已選班次' }).getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`#item-${first}$`));
  await expect(page.locator(`#item-${first} h3 a`)).toBeInViewport({ ratio: 1 });
  await selected.first().uncheck();
  await page.locator(`.pick input[value="${next}"]`).check();
  await expect(selected).toHaveCount(4);
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('.compare-top').getByRole('button', { name: '比較所選 4 班' }).click();
  await expect(page.getByRole('heading', { name: '並排比較 4 個班次' })).toBeVisible();
  await expect(page.locator('.phone .cell-name').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('at the comparison limit another section can replace a checked one from its own row', async ({ page }) => {
  const ids = await currentIds(page, 6);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const url = page.url();
  const checked = page.locator('.pick input:checked');
  const values = () => checked.evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).value));
  await expect(checked).toHaveCount(4);
  const before = await values();
  const [fifth, sixth] = ids.filter((id) => !before.includes(id));
  const box = (id: string) => page.locator(`.pick input[value="${id}"]`);
  const choices = page.getByRole('group', { name: /換掉哪一班/ });
  const swapWith = (id: string) => page.locator(`#item-${id}`).getByRole('group', { name: /換掉哪一班/ });

  // Touch: the choice opens in the tapped row, fully on screen; nothing is swapped yet.
  await box(fifth).click();
  await expect(swapWith(fifth)).toBeFocused();
  await expect(swapWith(fifth).getByRole('button', { name: /^換掉/ })).toHaveCount(4);
  await expect(page.locator('#compare-hint')).toContainText('請選要換掉的班次');
  expect(await values()).toEqual(before);
  const panel = (await swapWith(fifth).boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual(0);
  expect(panel.y + panel.height).toBeLessThanOrEqual(700);
  await swapWith(fifth).getByRole('button', { name: /^取消/ }).click();
  await expect(choices).toHaveCount(0);
  await expect(box(fifth)).toBeFocused();
  await expect(box(fifth)).not.toBeChecked();

  // Only one row asks at a time, and the replaced section is the one that was named.
  await box(fifth).click();
  await box(sixth).click();
  await expect(choices).toHaveCount(1);
  const out = before[1];
  const title = (await page.locator(`#item-${out} h3 a`).getAttribute('aria-label'))!;
  await swapWith(sixth).getByRole('button', { name: `換掉 ${title}` }).click();
  await expect(choices).toHaveCount(0);
  await expect(box(sixth)).toBeFocused();
  expect(new Set(await values())).toEqual(new Set([...before.filter((id) => id !== out), sixth]));
  // The reader is still at the row they tapped, not back at the replaced one.
  await expect(box(sixth)).toBeInViewport({ ratio: 1 });
  await expect(page.locator(`#item-${sixth} h3 a`)).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/已換掉〈.+〉，仍留在候選清單/)).toBeVisible();

  // Keyboard: a repeated Space does not swap, Escape backs out, Enter on a choice swaps.
  await box(fifth).focus();
  await page.keyboard.press('Space');
  await expect(swapWith(fifth)).toBeFocused();
  await expect(page.getByText(/已換掉〈.+〉/)).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(swapWith(fifth)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(choices).toHaveCount(0);
  await expect(box(fifth)).toBeFocused();
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await expect(swapWith(fifth).getByRole('button', { name: /^換掉/ }).first()).toBeFocused();
  const dropped = (await values())[0];
  await page.keyboard.press('Enter');
  await expect(box(fifth)).toBeFocused();
  await expect(box(fifth)).toBeChecked();
  await expect(box(dropped)).not.toBeChecked();

  // The saved list and the address never change; the new set survives a reload and is what gets compared.
  expect(await localList(page)).toBe(ids.join('.'));
  expect(page.url()).toBe(url);
  const final = await values();
  expect(final).toHaveLength(4);
  await page.reload({ waitUntil: 'networkidle' });
  await expect(checked).toHaveCount(4);
  expect(await values()).toEqual(final);
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.locator('.pick input:not(:checked)').first().click();
  await expect(choices).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('.compare-top').getByRole('button', { name: '比較所選 4 班' }).click();
  await expect(page).toHaveURL(`/shortlist/compare?ids=${final.join('.')}`);
});

test('comparison shortcuts jump directly to differences at large text and desktop titles meet target size', async ({ page }) => {
  const { current, older } = await linearIds(page);
  await page.setViewportSize({ width: 320, height: 850 });
  await page.goto(`/shortlist/compare?ids=${current}.${older}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
  const menu = page.getByRole('table', { name: '重點對照' });
  const seats = page.locator('#p-seats');
  await expect(seats.locator('.cell-name').first()).toContainText('115-1');
  await expect(seats.locator('.cell-name').last()).toContainText('114-2');
  await expect(seats.locator('.cell-name').last()).toBeVisible();
  await menu.getByRole('link', { name: /^歷年人次/ }).click();
  await expect(page.locator('#p-course')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 850 });
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  const titles = page.locator('.desktop .cand-title');
  await expect(titles).toHaveCount(2);
  for (const title of await titles.all()) {
    expect((await title.boundingBox())?.height).toBeGreaterThanOrEqual(24);
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the add button posts and returns to the search', async ({ page }) => {
    await page.goto(SEARCH);
    const card = page.getByRole('article').filter({ hasText: '115-1' });
    await card.getByRole('button', { name: /^加入候選：線性代數/ }).click();
    await expect(page).toHaveURL(/\/\?q=%E7%B7%9A%E6%80%A7&school=nthu&term=all$|\/\?q=線性&school=nthu&term=all$/);
    await expect(page.getByRole('article').filter({ hasText: '115-1' }).getByRole('button', { name: /^移出候選/ })).toBeVisible();
    await page.goto('/shortlist');
    await expect(page.getByRole('listitem').filter({ has: page.getByRole('checkbox') })).toHaveCount(1);
  });

  test('a shared comparison adds a section and returns to the same comparison', async ({ page }) => {
    const ids = await unevenIds(page);
    await page.goto(`/shortlist/compare?ids=${ids.join('.')}`);
    const url = page.url();
    await page.getByRole('link', { name: /先加入要保留的班次再換班/ }).click();
    await expect(page.locator('#compare-save')).toBeInViewport();
    const candidates = page.getByRole('list', { name: '比較的班次' });
    await candidates.getByRole('button', { name: /^加入候選：C（/ }).click();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole('heading', { level: 1, name: '並排比較 3 個班次' })).toBeVisible();
    await expect(page.getByText(/其中 2 班未加入候選（A、B）/)).toBeVisible();
    await expect(candidates.getByRole('button', { name: /^加入候選：/ })).toHaveCount(2);
    await expect(page.getByRole('link', { name: /回候選清單換班/ })).toBeVisible();
    await expect(page.locator('#p-trend')).toBeHidden();
    await page.locator('.p-fold > summary').filter({ hasText: '歷年資料' }).press('Enter');
    await expect(page.locator('#p-trend .bar-top').first()).toBeVisible();
    await expect(page.locator('#p-trend .bar-top').first()).toHaveText('共同最高 80 人');
    const series = page.locator('#p-trend .series-data').first();
    await series.getByText('逐期數值').click();
    await expect(series.getByText('114-2 55 人')).toBeVisible();
    await expect(series.getByText('115-1 58 人')).toBeVisible();
    const reviews = page.getByRole('region', { name: /評價來源/ });
    await expect(page.getByRole('table', { name: '重點對照' }).getByRole('row', { name: /^外站討論/ }).getByRole('cell').first()).toHaveText('1 篇');
    await expect(reviews.getByRole('link', { name: /看文章/ })).toHaveCount(0);
    await reviews.locator('.p-fold > summary').click();
    await expect(reviews.getByRole('link', { name: /看文章/ }).first()).toHaveAttribute('href', `/courses/${ids[0]}?compare=${ids.join('.')}&at=${ids[0]}#external-reviews`);
    await expect(reviews.getByRole('link', { name: /校方課程頁/ })).toHaveCount(3);
  });

  test('a return link with no saved matches checks nothing until defaults are restored', async ({ page }) => {
    const [current, other, older] = await unevenIds(page);
    await page.context().addCookies([{ name: 'uc_shortlist', value: current, domain: '127.0.0.1', path: '/' }]);
    await page.goto(`/shortlist/compare?ids=${other}.${older}`);
    await page.getByRole('link', { name: /回候選清單換班/ }).click();
    await expect(planLinks(page)).toHaveText('清交智慧排課 · 帶入 115-1 的 1 班 →');
    await expect(page.getByRole('checkbox')).not.toBeChecked();
    await page.getByRole('link', { name: '恢復預選' }).click();
    await expect(page.getByRole('checkbox')).toBeChecked();
  });

  test('the browser list can be reviewed, kept, cleared after a second step, or saved to the account', async ({ page }) => {
    const [first, second, third] = await currentIds(page, 3);
    const { token } = await signedInWith(page, [second, third]);
    const saved = await page.request.put(`${API}/api/me/saved/${first}`, { headers: { cookie: `uc_session=${token}` } });
    expect(saved.ok()).toBe(true);
    await page.goto(`/shortlist?pick=`);
    const panel = page.getByRole('region', { name: '尚未存到帳號的候選' });
    await expect(panel.getByRole('listitem')).toHaveCount(2);
    const confirm = panel.getByRole('button', { name: '確定清除 2 班' });
    await expect(confirm).toBeHidden();
    await panel.getByText('不用了，清除這個瀏覽器的清單').click();
    await panel.getByRole('link', { name: '取消' }).click();
    // Cancelling keeps the list and the ticks this page was opened with (none).
    await expect(page).toHaveURL('/shortlist?pick=');
    await expect(confirm).toBeHidden();
    await expect(page.getByRole('checkbox')).not.toBeChecked();
    expect(await localList(page)).toBe(`${second}.${third}`);

    await panel.getByText('不用了，清除這個瀏覽器的清單').click();
    await confirm.click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('checkbox')).toHaveCount(1);
    await expect(page.getByRole('checkbox')).not.toBeChecked();
    expect(await localList(page)).toBeUndefined();

    await page.context().addCookies([{ name: 'uc_shortlist', value: second, domain: '127.0.0.1', path: '/' }]);
    await page.goto('/shortlist');
    await panel.getByRole('button', { name: '把 1 班存到帳號' }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('checkbox')).toHaveCount(2);
    expect(await localList(page)).toBeUndefined();
  });

  test('any saved section can be picked for comparison, not only the pre-ticked four', async ({ page }) => {
    const response = await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '5' } });
    const ids = ((await response.json()) as { courses: { id: string }[] }).courses.map((course) => course.id).slice(0, 5);
    expect(ids).toHaveLength(5);
    await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
    await page.goto('/shortlist');
    const boxes = page.getByRole('checkbox');
    await expect(boxes).toHaveCount(5);
    // Five sections of one term: four are pre-ticked, and the 4-班 cap needs JavaScript, so a plain form
    // keeps the fifth box usable.
    await expect(page.locator('input[type=checkbox]:checked')).toHaveCount(4);
    for (const box of await boxes.all()) await expect(box).toBeEnabled();
    // Tick every box: five go out, and the compare page keeps four and says so.
    for (const id of ids) await page.locator(`input[type=checkbox][value="${id}"]`).check();
    await expect(page.locator('input[type=checkbox]:checked')).toHaveCount(5);
    // The copy after the list belongs to the same form.
    await page.getByRole('group', { name: '清單末端的比較' }).getByRole('button', { name: '比較所選' }).click();
    await expect(page).toHaveURL(/\/shortlist\/compare\?(id=\d+&){4}id=\d+$/);
    await expect(page.getByRole('heading', { name: '並排比較 4 個班次' })).toBeVisible();
    await expect(page.getByText('一次最多比較 4 班，只顯示前 4 班。')).toBeVisible();
  });

  test('the list of preselected sections leads to their boxes, and nothing is pinned over the shortlist', async ({ page }) => {
    const ids = await currentIds(page, 5);
    await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/shortlist');
    await expect(page.locator('.compare-top')).toHaveCSS('position', 'static');
    await expect(page.locator('.compare-end')).toBeVisible();
    // It cannot follow the boxes, so it says which moment it describes and offers no untick button.
    const summary = page.locator('.picked > summary');
    await expect(summary).toHaveText('開啟時勾選的班次・預選最新學期');
    await summary.click();
    const list = page.getByRole('list', { name: '開啟時勾選的班次' });
    await expect(list.getByRole('link')).toHaveCount(4);
    await expect(list.getByRole('button')).toHaveCount(0);
    const id = (await list.getByRole('link').first().getAttribute('href'))!.replace('#item-', '');
    await list.getByRole('link').first().click();
    await expect(page).toHaveURL(new RegExp(`#item-${id}$`));
    await page.locator(`.pick input[value="${id}"]`).uncheck();
    await page.locator('.compare-top').getByRole('button', { name: '比較所選' }).click();
    await expect(page).toHaveURL(/\/shortlist\/compare\?(id=\d+&){2}id=\d+$/);
    expect(new URL(page.url()).searchParams.getAll('id')).not.toContain(id);
  });
});

async function navigateDuringAction(page: Page, action: string, submit: Locator, link: Locator, destination: string) {
  // Deliver the action response while the destination's data is still in flight.
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route((url) => url.search === `?/${action}`, async (route) => {
    await started.promise;
    await route.continue();
  });
  await page.route(destination, async (route) => {
    started.resolve();
    await release.promise;
    await route.continue();
  });
  const posted = page.waitForResponse((response) => response.request().method() === 'POST');
  await submit.click();
  await expect(submit).toHaveAttribute('aria-busy', 'true');
  try {
    await link.click();
    await (await posted).finished();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  } finally {
    started.resolve();
    release.resolve();
  }
}

for (const action of ['discard', 'import'] as const) {
  test(`${action} keeps browser copies omitted from the confirmation`, async ({ page }) => {
    const [saved, pending] = await currentIds(page, 2);
    await signedInWith(page, [saved, pending]);
    expect((await page.request.put(`${API}/api/me/saved/${saved}`)).ok()).toBe(true);
    await page.goto('/shortlist', { waitUntil: 'networkidle' });
    const panel = page.getByRole('region', { name: '尚未存到帳號的候選' });
    if (action === 'discard') await panel.getByText('不用了，清除這個瀏覽器的清單').click();
    await panel.getByRole('button', { name: action === 'discard' ? '確定清除 1 班' : '把 1 班存到帳號' }).click();
    await expect(panel).toHaveCount(0);
    await page.context().clearCookies({ name: 'uc_session' });
    expect(await localList(page)).toBe(saved);
  });

  test(`finishing ${action} while opening the schools directory keeps the destination`, async ({ page }) => {
    await signedInWith(page, await currentIds(page, 1));
    await page.goto('/shortlist', { waitUntil: 'networkidle' });
    await page.evaluate(() => document.body.setAttribute('data-sveltekit-preload-data', 'off'));
    const panel = page.getByRole('region', { name: '尚未存到帳號的候選' });
    if (action === 'discard') await panel.getByText('不用了，清除這個瀏覽器的清單').click();
    const submit = panel.locator(`form[action="?/${action}"] button:not([type="button"])`);
    const link = page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '學校', exact: true });
    await navigateDuringAction(page, action, submit, link, '**/schools/__data.json*');
    await expect(page).toHaveURL('/schools');
    await expect(page.getByRole('link', { name: `候選清單 ${action === 'import' ? 1 : 0} 班`, exact: true })).toBeVisible();
  });
}

test('saving while a course opens refreshes the destination without cancelling navigation', async ({ page }) => {
  await page.goto(SEARCH, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.body.setAttribute('data-sveltekit-preload-data', 'off'));
  const card = page.getByRole('article').first();
  const link = card.locator('[data-offering]');
  const path = await link.getAttribute('href');
  await navigateDuringAction(page, 'add', card.locator('.shortlist-toggle button'), link, '**/courses/*/__data.json*');
  await expect(page).toHaveURL(path!);
  await expect(page.getByRole('button', { name: /^移出候選/ }).first()).toBeVisible();
});

test('when all remaining sections fit, earlier terms can be included in one action', async ({ page }) => {
  const ids = await unevenIds(page);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const checks = page.locator('.pick input:checked');
  await expect(checks).toHaveCount(2);
  await expect(page.locator('#compare-hint')).toContainText('1 班未選');
  await page.locator('.tools').getByRole('button', { name: /補選其餘 1 班.*114-2/ }).click();
  await expect(checks).toHaveCount(3);
  await expect(page.locator('#compare-hint')).toContainText('跨學期');
});

test('a two-section list from different terms compares directly while keeping explicit choices', async ({ page }) => {
  const { current, older } = await linearIds(page);
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${older}.${current}`, domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await page.locator('.compare-end').getByRole('link', { name: '跨學期比較全部 2 班' }).click();
  await expect(page).toHaveURL(`/shortlist/compare?ids=${current}.${older}`);
  await page.getByRole('link', { name: /回候選清單換班/ }).click();
  await expect(page.locator('.pick input:checked')).toHaveCount(2);
  await page.getByRole('checkbox', { name: /114-2/ }).uncheck();
  await expect(page.getByRole('link', { name: /跨學期比較全部/ })).toHaveCount(0);
  await expect(page.locator('.compare-top').getByRole('button', { name: '比較所選 1 班' })).toBeDisabled();
  await expect(page.locator('.compare-end').getByRole('button', { name: '比較所選 1 班' })).toBeDisabled();
});

test('compact shortlist keeps choices, times and seat counts and can restore all details', async ({ page }) => {
  const ids = await currentIds(page, 5);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const toggle = page.getByRole('button', { name: '精簡顯示' });
  // A longer list starts compact on phones; the other view is one tap away and stays.
  await expect(toggle).toHaveAttribute('aria-pressed', String(page.viewportSize()!.width < 600));
  await page.getByRole('button', { name: '完整顯示' }).click();
  const rows = page.locator('.term-group ul').first();
  const before = (await rows.boundingBox())!.height;
  const seats = await rows.locator('.seats').allTextContents();
  const picked = () => rows.locator('.pick input:checked').evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).value));
  const chosen = await picked();
  const full = await rows.locator('.when dd').allTextContents();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect((await rows.boundingBox())!.height).toBeLessThan(before);
  expect(await picked()).toEqual(chosen);
  expect(await rows.locator('.seats').allTextContents()).toEqual(seats);
  await expect(rows.locator('.when').first()).toContainText('上課時間');
  await page.getByRole('button', { name: '完整顯示' }).click();
  expect(await rows.locator('.when dd').allTextContents()).toEqual(full);
});

/** Whether the control itself, not something pinned over it, takes a tap near its top and bottom edges. */
const uncovered = (target: Locator) => target.evaluate((node) => {
  const box = node.getBoundingClientRect();
  return [box.top + 3, box.bottom - 3].every((y) => node.contains(document.elementFromPoint(box.x + box.width / 2, y)));
});

test('on a phone the compare action opens the page and never covers a remove button', async ({ page }) => {
  const { current, older } = await linearIds(page);
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${current}.${older}`, domain: '127.0.0.1', path: '/' }]);
  for (const [width, largeText] of [[390, false], [320, false], [320, true]] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/shortlist', { waitUntil: 'networkidle' });
    if (largeText) await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
    const bar = page.locator('.compare-top');
    await expect(bar).toHaveCSS('position', 'static');
    await expect(bar.getByRole('link', { name: '跨學期比較全部 2 班' })).toBeInViewport({ ratio: 1 });
    // What is ticked and what the planner would use are both stated before the list.
    await expect(page.locator('.picked > summary')).toHaveText('已選班次・預選最新學期');
    await expect(page.locator('.picked li')).toContainText(['115-1']);
    await expect(planLinks(page)).toHaveText(['清交智慧排課 · 帶入 115-1 的 1 班 →', '清交智慧排課 · 帶入 114-2 的 1 班 →']);
    if (!largeText) await expect(page.locator('.pick input').first()).toBeInViewport({ ratio: 1 });
    const removals = page.locator('.item').getByRole('button', { name: /^移出候選/ });
    await expect(removals).toHaveCount(2);
    for (const button of await removals.all()) {
      // The bottom edge of the screen is where the pinned bar used to sit.
      await button.evaluate((node) => node.scrollIntoView({ block: 'end' }));
      expect(await uncovered(button)).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole('checkbox', { name: /114-2/ }).check();
  await expect(page.locator('.picked > summary')).toHaveText('已選班次');
  await expect(page.locator('.picked .title')).toHaveText(['線性代數', '線性代數']);
  await expect(page.locator('.picked .where')).toContainText(['115-1', '114-2']);
});

test('ticked sections that share a title and class number are told apart by course code, term and school', async ({ page }) => {
  // The seed has no such sections. Mount the real list of ticked sections with them.
  const base = { id: '11', title: '微積分（一）', schoolName: '國立清華大學', term: '115-1', courseCode: 'M101', classCode: '01' };
  const picked = [
    base, { ...base, id: '12', courseCode: 'M102' }, { ...base, id: '13', term: '114-2' }, { ...base, id: '14', schoolName: '國立陽明交通大學' }
  ];
  // Saved but not ticked, and published exactly like the last one.
  const saved = [...picked, { ...picked[3], id: '15' }];
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await page.evaluate(async ({ svelte, list, picked, saved }) => {
    const { mount } = await import(svelte);
    const { default: PickedList } = await import(list);
    mount(PickedList, { target: document.querySelector('main'), props: { picked, saved, preset: false, enhanced: true, onremove: () => {} } });
  }, { svelte: '/@id/svelte', list: '/src/routes/shortlist/picked-list.svelte', picked, saved });
  await page.locator('.picked > summary').click();
  await expect(page.locator('.picked .where')).toHaveText([
    '國立清華大學 · 115-1 · M101 · 班次 01', '國立清華大學 · 115-1 · M102 · 班次 01',
    '國立清華大學 · 114-2 · M101 · 班次 01', '國立陽明交通大學 · 115-1 · M101 · 班次 01 · ID 14'
  ]);
  for (const where of ['國立清華大學 115-1 M101 班次 01', '國立清華大學 115-1 M102 班次 01', '國立清華大學 114-2 M101 班次 01', '國立陽明交通大學 115-1 M101 班次 01 ID 14']) {
    await expect(page.getByRole('button', { name: `取消勾選 微積分（一）（${where}）`, exact: true })).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a direct comparison return hydrates, consumes pick once and keeps later edits', async ({ page }) => {
  const ids = await currentIds(page, 5);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist?pick=' + ids.slice(1, 3).join('.') + '#item-' + ids[1], { waitUntil: 'networkidle' });
  expect(errors).toEqual([]);
  await expect(page).toHaveURL('/shortlist#item-' + ids[1]);
  const picked = page.locator('.pick input:checked');
  await expect(picked).toHaveCount(2);
  await page.locator('.picked > summary').click();
  await page.locator('.picked li button').first().click();
  await expect(picked).toHaveCount(1);
  await page.reload({ waitUntil: 'networkidle' });
  await expect(picked).toHaveCount(1);
  await expect(picked).toHaveValue(ids[2]);
  expect(errors).toEqual([]);
});

test('ticked sections open as a list that unticks them and keeps them saved', async ({ page }) => {
  const ids = await currentIds(page, 5);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  const bar = page.locator('.compare-top');
  const summary = page.locator('.picked > summary');
  const rows = page.locator('.picked li');
  const checked = page.locator('.pick input:checked');
  const values = () => checked.evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).value));
  for (const [width, height] of [[390, 844], [1280, 800]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/shortlist', { waitUntil: 'networkidle' });
    // The first screen says how many are ticked and offers the comparison, without spelling out four sections.
    await expect(page.locator('#compare-hint')).toContainText('已選 4／4');
    await expect(bar.getByRole('button', { name: '比較所選 4 班' })).toBeInViewport({ ratio: 1 });
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toBeHidden();
    expect((await bar.boundingBox())!.height).toBeLessThan(80);

    const top = (await summary.boundingBox())!.y;
    const term = page.locator('.term-group').first();
    const termTop = (await term.boundingBox())!.y;
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(rows.last()).toBeVisible();
    expect((await summary.boundingBox())!.y).toBe(top);
    // It pushes the list down by its own height: the term and the first box stay clear of it and usable.
    const panel = (await page.locator('.picked .panel').boundingBox())!;
    expect((await term.boundingBox())!.y).toBeGreaterThanOrEqual(termTop + panel.height);
    expect((await term.boundingBox())!.y).toBeGreaterThanOrEqual(panel.y + panel.height);
    const firstBox = page.locator('.pick input').first();
    await firstBox.scrollIntoViewIfNeeded();
    expect(await uncovered(firstBox)).toBe(true);
    expect(await uncovered(term.getByRole('heading', { level: 2 }))).toBe(true);
    for (const button of await rows.getByRole('button').all()) {
      await button.focus();
      expect(await uncovered(button)).toBe(true);
    }

    // Keyboard: the next section takes the row's place and the focus; the shortlist itself does not change.
    const before = await values();
    await rows.nth(1).getByRole('button', { name: /^取消勾選/ }).focus();
    await page.keyboard.press('Enter');
    await expect(rows).toHaveCount(3);
    expect(await values()).toEqual(before.filter((_, index) => index !== 1));
    await expect(rows.nth(1).getByRole('button')).toBeFocused();
    await expect(page.locator('#compare-hint')).toContainText('已選 3／4');
    await expect(bar.getByRole('button', { name: '比較所選 3 班' })).toBeEnabled();
    await expect(page.locator('.item')).toHaveCount(5);
    expect(await localList(page)).toBe(ids.join('.'));

    await page.keyboard.press('Escape');
    await expect(rows.first()).toBeHidden();
    await expect(summary).toBeFocused();

    // Pressing its own text or anything else keeps it open: closing would move the list under the reader's finger.
    await summary.click();
    await page.getByText('取消勾選的班次仍留在候選清單。').click();
    await expect(rows.first()).toBeVisible();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(rows.first()).toBeVisible();

    // The list goes with its last row, and focus stays in the compare row.
    for (const left of [2, 1, 0]) {
      await rows.first().getByRole('button').click();
      await expect(rows).toHaveCount(left);
    }
    await expect(page.locator('.picked')).toHaveCount(0);
    await expect(bar).toBeFocused();
    await expect(page.locator('#compare-hint')).toContainText('至少選 2 班');
    await page.getByRole('button', { name: '恢復預選' }).click();
    await expect(checked).toHaveCount(4);
  }
});

test('a long phone list ends with the count and the comparison, without repeating the sections', async ({ page }) => {
  const ids = await currentIds(page, 5);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const end = page.getByRole('group', { name: '清單末端的比較' });
  const checked = page.locator('.pick input:checked');
  await checked.last().uncheck();
  await expect(end).toContainText('已選 3／4');
  await expect(end.locator('ul, details')).toHaveCount(0);
  for (const title of await page.locator('.picked .title').allTextContents()) await expect(end).not.toContainText(title);
  const kept = await checked.evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).value));
  const [last, action] = [await page.locator('.item').last().boundingBox(), await end.boundingBox()];
  expect(action!.y).toBeGreaterThanOrEqual(last!.y + last!.height);
  await end.getByRole('button', { name: '比較所選 3 班' }).click();
  await expect(page).toHaveURL(`/shortlist/compare?ids=${kept.join('.')}`);
});

test('long selected titles leave the desktop shortlist and all four swap choices within reach', async ({ page }) => {
  const ids = await currentIds(page, 6);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  // Stress the list of ticked sections independently of the short course names in the seed.
  const summary = page.locator('.picked > summary');
  await summary.click();
  await page.locator('.picked .title').evaluateAll((titles) => {
    for (const title of titles) title.textContent = '跨領域專題研討與實作'.repeat(16);
  });
  const last = page.locator('.picked li').last();
  for (const [width, fontSize] of [[1280, ''], [390, ''], [320, '150%']] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, fontSize);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await last.getByRole('button').focus();
    await expect(last.getByRole('button')).toBeInViewport({ ratio: 1 });
    expect(await uncovered(last.getByRole('button'))).toBe(true);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.keyboard.press('Escape');
  await expect(last).toBeHidden();
  await page.locator('.pick input:not(:checked)').first().click();
  const choices = page.getByRole('group', { name: /換掉哪一班/ }).getByRole('button', { name: /^換掉/ });
  await expect(choices).toHaveCount(4);
  const tops = await Promise.all((await choices.all()).map(async (button) => (await button.boundingBox())!.y));
  expect(new Set(tops).size).toBe(1);
  for (const choice of await choices.all()) {
    await choice.focus();
    expect(await uncovered(choice)).toBe(true);
  }
});

test('a two-section desktop list keeps term links clear of the comparison controls', async ({ page }) => {
  const { current, older } = await linearIds(page);
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${current}.${older}`, domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const bar = page.locator('.compare-top');
  const toEnd = () => page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  // The end of the page always has one complete comparison action: the one above the list where it stays in
  // full view, otherwise the copy after it.
  const compareAll = bar.getByRole('link', { name: '跨學期比較全部 2 班' });
  const end = page.locator('.compare-end');
  for (const [height, spare] of [[1000, true], [640, false]] as const) {
    await page.setViewportSize({ width: 1280, height });
    await expect(end).toBeVisible({ visible: !spare });
    await toEnd();
    const action = spare ? compareAll : end.getByRole('link', { name: '跨學期比較全部 2 班' });
    await expect(action).toBeInViewport({ ratio: 1 });
    expect(await uncovered(action)).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const link of await planLinks(page).all()) {
    await link.scrollIntoViewIfNeeded();
    await link.focus();
    expect(await uncovered(link)).toBe(true);
    const controls = (await bar.boundingBox())!;
    expect((await link.boundingBox())!.y).toBeGreaterThanOrEqual(controls.y + controls.height);
  }
});

test('on a desktop the pinned compare row leaves focused controls visible, and large text unpins it', async ({ page }) => {
  const ids = await currentIds(page, 6);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const bar = page.locator('.compare-top');
  const end = page.locator('.compare-end');
  await expect(bar).toHaveCSS('position', 'sticky');
  await expect(end).toBeHidden();
  for (const control of [planLinks(page).first(), page.locator('.pick input').nth(1)]) {
    // Put the control right behind the pinned row, then reach it as the keyboard would.
    await control.evaluate((node) => window.scrollBy(0, node.getBoundingClientRect().top - document.querySelector('.compare-top')!.getBoundingClientRect().height));
    await control.focus();
    expect(await uncovered(control)).toBe(true);
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  // Mid-list, both actions are still in reach.
  await page.locator('.item').last().scrollIntoViewIfNeeded();
  for (const action of [bar.getByRole('button', { name: '比較所選 4 班' })]) {
    await expect(action).toBeInViewport({ ratio: 1 });
    expect(await uncovered(action)).toBe(true);
  }
  await page.evaluate(() => document.documentElement.toggleAttribute('data-large-text', true));
  await expect(bar).toHaveCSS('position', 'static');
  await expect(end).toBeVisible();
});

test('sections of any school can be compared while the planner scope counts only supported schools', async ({ page }) => {
  const response = await page.request.get(`${API}/api/courses/search`, { params: { term: '115-1', limit: '20' } });
  const { courses } = (await response.json()) as { courses: { id: string; school: string; title: string }[] };
  const supported = courses.find(({ school }) => school === 'nthu')!;
  const other = courses.find(({ school }) => school !== 'nthu' && school !== 'nycu')!;
  expect(supported && other).toBeTruthy();
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${supported.id}.${other.id}`, domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { level: 2, name: /115-1 學期/ })).toContainText('2 班');
  await expect(planLinks(page)).toHaveText('清交智慧排課 · 帶入 115-1 的 1 班 →');
  await expect(planLinks(page)).toHaveAttribute('href', '/shortlist/plan?term=115-1');
  await expect(page.locator('.item').filter({ hasText: '排課僅支援清大與陽明交大' })).toHaveCount(1);
  await expect(page.locator('.picked li')).toHaveCount(2);
  for (const { title } of [supported, other]) await expect(page.locator('.picked li').filter({ hasText: title })).not.toHaveCount(0);
  await expect(page.locator('.compare-top').getByRole('button', { name: '比較所選 2 班' })).toBeEnabled();
});

test('replacement choices distinguish identical sections without published class codes', async ({ page }) => {
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  await page.evaluate(async ({ svelte, swap }) => {
    const { mount } = await import(svelte);
    const { default: SwapPick } = await import(swap);
    const base = { title: '微積分', schoolName: '國立陽明交通大學', term: '115-1', courseCode: 'MA100', classCode: null };
    const picked = ['11', '12', '13', '14'].map((id, index) =>
      ({ ...base, id, courseCode: index < 2 ? base.courseCode : 'MA' + id }));
    mount(SwapPick, { target: document.querySelector('main'), props: {
      offering: { ...base, title: '線性代數', id: '15' }, picked,
      onswap: (id: string) => document.body.dataset.replaced = id, oncancel: () => {}
    } });
  }, { svelte: '/@id/svelte', swap: '/src/routes/shortlist/swap-pick.svelte' });
  const choices = page.locator('.swap li button');
  await expect(choices).toHaveCount(4);
  await expect(choices.nth(0)).toHaveAccessibleName(/MA100.*ID 11/);
  await expect(choices.nth(1)).toHaveAccessibleName(/MA100.*ID 12/);
  await expect(choices.nth(2)).not.toContainText('ID');
  await choices.nth(1).click();
  await expect(page.locator('body')).toHaveAttribute('data-replaced', '12');
});

test('a phone shows the first section early, with hours, unknowns and both actions on the first screen', async ({ page }) => {
  const { current, older } = await linearIds(page);
  const ids = await currentIds(page, 6);
  const saved = [current, ...ids.filter((id) => id !== current).slice(0, 4), older];
  await page.context().addCookies([{ name: 'uc_shortlist', value: saved.join('.'), domain: '127.0.0.1', path: '/' }]);
  for (const [width, before] of [[390, 360], [360, 360], [320, 410]] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/shortlist', { waitUntil: 'networkidle' });
    const first = page.locator(`#item-${current}`);
    expect((await first.boundingBox())!.y).toBeLessThan(before);
    const search = (await page.locator('.top .return').boundingBox())!;
    expect(Math.min(search.width, search.height)).toBeGreaterThanOrEqual(44);
    const title = (await page.locator('.top .head').boundingBox())!;
    expect(search.x).toBeGreaterThanOrEqual(title.x + title.width);
    await expect(first).toBeInViewport({ ratio: 1 });
    // One action for the ticks, before the list. Planning takes a whole term, so its link names the term and its sections.
    const compare = page.locator('.compare-top').getByRole('button', { name: '比較所選 4 班' });
    expect((await compare.boundingBox())!.y).toBeLessThan((await planLinks(page).first().boundingBox())!.y);
    await expect(page.locator('.compare-top a, .compare-top button')).toHaveCount(1);
    // Periods and published hours stay, and unconfirmed hours and missing facts say so.
    await expect(first.locator('.when')).toContainText('週二 第 3、4 節（10:10–11:00、11:10–12:00）');
    await expect(page.locator(`#item-${older} .when`)).toContainText('鐘點未確認');
    const unknown = page.locator('.item').filter({ has: page.locator('.teachers .missing') }).first();
    await expect(unknown.locator('.teachers')).toHaveText(/教師\s*未公布/);
    expect((await unknown.locator('.teachers dt').boundingBox())!.width).toBeGreaterThan(20);
    // A hidden label is still read out.
    await expect(first.locator('.when dt')).toHaveText('上課時間');
    for (const control of [first.getByRole('button', { name: /^移出候選/ }), first.locator('h3 a'), first.locator('.teachers a'), first.locator('.pick')]) {
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(42);
      expect(await control.evaluate((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      })).toBe(true);
    }
    // Where the list is kept follows the sections it is about.
    const stored = page.locator('.stored');
    await expect(stored).toContainText('存在這個瀏覽器（未登入）');
    expect((await stored.boundingBox())!.y).toBeGreaterThan((await page.locator('.item').last().boundingBox())!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('on a phone the way back shares the title line, and a long teacher name never covers the hours', async ({ page }) => {
  const { current, older } = await linearIds(page);
  await page.context().addCookies([{ name: 'uc_shortlist', value: `${current}.${older}`, domain: '127.0.0.1', path: '/' }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(SEARCH, { waitUntil: 'networkidle' });
  const searchUrl = page.url();
  await page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: /^候選清單/ }).click();
  const back = page.getByRole('link', { name: /回到搜尋結果\s*：「線性」/ });
  const [link, title] = [(await back.boundingBox())!, (await page.getByRole('heading', { level: 1 }).boundingBox())!];
  expect(link.y).toBeLessThan(title.y + title.height);
  expect(link.x).toBeGreaterThan(title.x + title.width);
  expect(link.height).toBeGreaterThanOrEqual(44);
  const row = page.locator(`#item-${current}`);
  const [name, hours] = await row.evaluate((node) => {
    const teacher = node.querySelector('.teachers a')!;
    teacher.textContent = 'Alexandria Montgomery-Featherstonehaugh-Cholmondeley';
    const text = document.createRange();
    text.selectNodeContents(teacher);
    return [text.getBoundingClientRect(), node.querySelector('.when dd')!.getBoundingClientRect()].map(({ top, bottom }) => ({ top, bottom }));
  });
  expect(name.bottom).toBeLessThanOrEqual(hours.top + 2);
  await back.click();
  await expect(page).toHaveURL(searchUrl);
});

test('the chosen density stays on the way back, and removing a section does not unfold the rest', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const ids = await currentIds(page, 4);
  await page.context().addCookies([{ name: 'uc_shortlist', value: ids.join('.'), domain: '127.0.0.1', path: '/' }]);
  await page.goto('/shortlist', { waitUntil: 'networkidle' });
  const rows = page.locator('.item .section-summary.compact');
  await expect(rows).toHaveCount(4);
  await page.locator('.item').last().getByRole('button', { name: /^移出候選/ }).click();
  await expect(rows).toHaveCount(3);
  await page.getByRole('button', { name: '復原', exact: true }).click();
  await expect(rows).toHaveCount(4);
  await page.getByRole('button', { name: '完整顯示' }).click();
  await expect(rows).toHaveCount(0);
  await page.locator('.item h3 a').first().click();
  await page.waitForURL(/\/courses\//);
  await page.goBack();
  await expect(page.getByRole('button', { name: '完整顯示' })).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(0);
});
