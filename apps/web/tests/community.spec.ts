import { expect, test, type Locator, type Page } from '@playwright/test';
import { API } from './servers';

/** The rating count shown in the course's 課程評價 summary. */
async function ratingCount(page: Page) {
  const ratings = page.locator('#ratings');
  if (await ratings.getByText('尚無評價', { exact: true }).count()) return 0;
  const text = await ratings.getByText(/\d+ 則評價/).textContent();
  return Number(text?.match(/(\d+) 則評價/)?.[1]);
}

/**
 * Opens the nav's account menu. It closes after each navigation, and a click that lands before
 * hydration can be undone by it, so retry until the menu's links are visible.
 */
async function openMenu(page: Page) {
  const nav = page.getByRole('navigation', { name: '主要導覽' });
  const account = nav.getByLabel('帳號選單');
  await expect(async () => {
    // The summary's parent is the menu's <details>.
    if (!(await account.locator('xpath=..').evaluate((details) => (details as HTMLDetailsElement).open))) {
      await account.click();
    }
    await expect(nav.getByRole('link', { name: '個人頁面' })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

/** Open the author tools disclosure when the current page uses one. */
async function openAuthorTools(item: Locator) {
  const more = item.locator('details.more > summary').first();
  if (await more.isVisible()) await more.click();
}

test('registers, rates a course, posts a linked question, replies, votes and logs out', async ({ page, request, browser }) => {
  // The fixture's 115-1 線性代數 offering at nthu (DEMO201), looked up through the API.
  const search = await request.get(`${API}/api/courses`, { params: { q: '線性', school: 'nthu', term: '115-1' } });
  const [course] = (await search.json()) as { id: string; courseCode: string }[];
  expect(course?.courseCode).toBe('DEMO201');

  const username = `e2e_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const title = `請問 ${username} 期中考範圍`;

  // Anonymous visitors get a sign-in link that comes back to the course.
  await page.goto(`/courses/${course.id}`);
  const ratings = page.locator('#ratings');
  // 「站內評價與討論」 while the course has neither ratings nor posts,「課程評價」 otherwise.
  await expect(ratings.getByRole('heading', { name: /^(課程評價|站內評價與討論)$/ })).toBeVisible();
  // Exactly one sign-in link whatever the count: 「登入後成為第一個評分」 with none,「登入後加上你的評分」
  // with one or two, 「登入」 under the list from three on.
  await expect(ratings.getByRole('link', { name: /^登入/ })).toHaveCount(1);
  await ratings.getByRole('link', { name: /^登入/ }).click();
  await expect(page).toHaveURL(/\/auth\?next=/);

  await page.getByRole('link', { name: '建立帳號', exact: true }).click();
  await expect(page.getByRole('heading', { name: '建立 UniCourse 帳號' })).toBeVisible();
  // Wait for hydration (the password toggle is rendered by JavaScript): hydrating resets the 顯示名稱
  // disclosure, so opening it earlier (likely on a loaded CI runner) leaves its field hidden.
  await expect(page.getByRole('button', { name: '顯示密碼' })).toBeVisible();
  await page.getByLabel('帳號').fill(username);
  await page.getByLabel('密碼').fill('correct horse battery');
  await page.getByText('顯示名稱（選填）', { exact: false }).click();
  await page.getByLabel('顯示名稱').fill('測試同學');
  await page.getByRole('button', { name: '建立帳號' }).click();

  await expect(page).toHaveURL(new RegExp(`/courses/${course.id}`));
  const nav = page.getByRole('navigation', { name: '主要導覽' });
  const account = nav.getByLabel('帳號選單');
  await expect(account).toContainText(`@${username}`);
  await expect(account).toHaveAccessibleName(`帳號選單 @${username}`);

  // Rate it; the stats count goes up by one and the review is listed.
  const before = await ratingCount(page);
  await ratings.getByRole('radio', { name: '4 分', exact: true }).check();
  await ratings.getByLabel('評論（選填）').fill(`老師講解清楚。\n作業偏多 ${username}`);
  await ratings.getByRole('button', { name: '送出評價' }).click();
  await expect(ratings.getByText('已儲存你的評價。')).toBeVisible();
  await expect(ratings.getByText(`${before + 1} 則評價`)).toBeVisible();
  await expect(ratings.getByRole('listitem').filter({ hasText: `作業偏多 ${username}` })).toContainText('測試同學');
  await expect(ratings.getByRole('button', { name: '更新評價' })).toBeVisible();
  await expect(ratings.getByRole('radio', { name: '4 分', exact: true })).toBeChecked();

  // Post a question linked to the course from its 站內討論 section.
  await page.getByRole('region', { name: /站內討論/ }).getByRole('link', { name: '在論壇查看' }).click();
  await expect(page).toHaveURL(/\/forum\?school=nthu&courseCode=DEMO201/);
  await expect(page.getByRole('group', { name: '已套用的篩選' })).toContainText('DEMO201');
  // The compose drawer opens from the page head and is prefilled with the course.
  const compose = page.getByRole('region', { name: '發表文章' });
  // A cold dev server can reload the page right after navigation, which closes the drawer, so open it
  // and wait for the course lookup as one retried step.
  await expect(async () => {
    const drawer = page.locator('summary', { hasText: '發表文章' });
    if (!(await compose.getByLabel('標題').isVisible())) await drawer.click();
    await expect(compose.getByLabel('相關課號')).toHaveValue('DEMO201', { timeout: 1000 });
    await expect(compose.getByText('✓ 線性代數')).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.locator('dialog:modal')).toBeVisible();
  await compose.getByLabel('標題').fill('尚未發出的問題');
  await page.keyboard.press('Escape');
  await expect(page.locator('summary', { hasText: '發表文章' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(compose.getByLabel('標題')).toHaveValue('尚未發出的問題');
  await compose.getByRole('radio', { name: '提問' }).check();
  await compose.getByLabel('標題').fill(title);
  await compose.getByLabel('內容', { exact: true }).fill('第一行\n<b>不是粗體</b>');
  // The tag field takes text like its neighbours, so it must not look read-only.
  const fill = (selector: string) => compose.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await fill('.tag-input')).toBe(await fill('input[name=title]'));
  await compose.getByLabel('標籤').fill('期中考, 線代');
  await compose.getByRole('button', { name: '發表', exact: true }).click();

  await expect(page).toHaveURL(/\/forum\/\d+$/);
  const thread = page.getByRole('article', { name: title });
  await expect(thread.getByRole('heading', { name: title })).toBeVisible();
  // Plain text: the markup is shown literally and the line break is kept.
  const content = thread.locator('.content');
  await expect(content).toBeVisible();
  expect(await content.innerText()).toBe('第一行\n<b>不是粗體</b>');
  await expect(thread.locator('b')).toHaveCount(0);
  await expect(thread.getByRole('link', { name: '#期中考' })).toBeVisible();
  // The side card links back to the course.
  const card = page.getByRole('complementary', { name: '這門課' });
  // On phones the course link stays visible and the historical figures expand on demand.
  await expect(card.getByRole('link', { name: '線性代數', exact: true }).first()).toHaveAttribute('href', `/courses/${course.id}`);

  // The first-reply link jumps to the box, which names the signed-in identity.
  await thread.getByRole('link', { name: '寫第一則回覆' }).click();
  await expect(page.getByLabel('寫第一則回覆')).toBeFocused();
  await expect(page.locator('#reply-form')).toContainText('以 測試同學 的身分');
  const send = page.getByRole('button', { name: '送出回覆' });
  await expect(send).toBeDisabled();
  await expect(send).toHaveAccessibleDescription('輸入內容後才能送出');
  // A thread with no replies asks for the first one; afterwards the box is the plain 寫回覆.
  await page.getByLabel('寫第一則回覆').fill(`同問 ${username}`);
  await expect(send).toBeEnabled();
  await page.route('**/forum/*?/reply', (route) => route.abort(), { times: 1 });
  await send.click();
  await expect(page.locator('#reply-status')).toContainText('已保留輸入內容');
  const opened = page.waitForEvent('popup');
  await page.getByRole('link', { name: /查看最新回覆/ }).click();
  const copy = await opened;
  await expect(copy).toHaveURL(/sort=newest#replies-title$/);
  await expect(copy.locator('#replies-title')).toHaveText('回覆（0）');
  await copy.close();
  await expect(page.getByLabel('寫第一則回覆')).toHaveValue(`同問 ${username}`);
  await send.click();
  await expect(page.getByRole('heading', { name: '回覆（1）' })).toBeVisible();
  await expect(page.getByRole('article', { name: '測試同學 的回覆' }).locator('.content')).toHaveText(`同問 ${username}`);
  await expect(page.getByLabel('寫回覆', { exact: true })).toHaveValue('');

  // The author can edit their reply.
  const reply = page.getByRole('article', { name: '測試同學 的回覆' });
  await openAuthorTools(reply);
  await reply.locator('details.panel > summary', { hasText: '編輯' }).click();
  await reply.getByLabel('內容').fill('不送出');
  await expect(reply.locator('.content')).toBeHidden();
  await reply.getByRole('button', { name: '取消編輯' }).click();
  await expect(reply.locator('.content')).toBeVisible();
  const edit = reply.locator('details.panel > summary', { hasText: '編輯' });
  await expect(edit).toBeFocused();
  await edit.click();
  await expect(reply.getByLabel('內容')).toHaveValue(`同問 ${username}`);
  await reply.getByLabel('內容').fill(`同問，補充 ${username}`);
  await reply.getByRole('button', { name: '儲存修改' }).click();
  await expect(reply.locator('.content')).toHaveText(`同問，補充 ${username}`);
  const replyUpvote = reply.getByRole('button', { name: '推這則回覆' });
  await expect(replyUpvote).toHaveText('▲推');
  await replyUpvote.click();
  await expect(replyUpvote).toHaveAttribute('aria-pressed', 'true');
  await expect(reply.getByLabel('回覆分數')).toHaveText('+1');

  const upvote = thread.getByRole('button', { name: '推這篇文章', exact: true });
  await expect(upvote).toHaveAttribute('aria-pressed', 'false');
  await upvote.click();
  await expect(upvote).toHaveAttribute('aria-pressed', 'true');
  await expect(thread.getByLabel('文章分數')).toHaveText('+1');

  const threadPath = new URL(page.url()).pathname;
  const guest = await browser.newPage();
  try {
    await guest.goto(new URL(threadPath, page.url()).href);
    const entry = guest.getByRole('group', { name: '參與討論' });
    await expect(entry).toHaveAccessibleDescription('登入後可推噓與回覆，完成後返回本文。');
    await entry.getByRole('link', { name: '建立帳號' }).click();
    await expect(guest.getByRole('heading', { name: '建立 UniCourse 帳號' })).toBeVisible();
    await expect(guest.locator('input[name="next"]')).toHaveValue(`${threadPath}#reply-form`);
  } finally {
    await guest.close();
  }

  // The forum list for the course shows the thread with its reply and score.
  await page.goto('/forum?school=nthu&courseCode=DEMO201');
  await expect(page.getByRole('link', { name: title })).toBeVisible();

  // Both show up on the public profile, linked from the account menu.
  // The menu closes on every navigation (including late hydration), so open and click as one retried step.
  await expect(async () => {
    await openMenu(page);
    await nav.getByRole('link', { name: '個人頁面' }).click({ timeout: 1000 });
    await expect(page).toHaveURL(/\/u\//, { timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: '測試同學' })).toBeVisible();
  const activity = page.getByRole('group', { name: '活動統計' });
  // The rating tile links to the list and explains the sample threshold.
  const ratingTile = activity.getByRole('link', { name: /課程評價.*1\s*則/ });
  const sampleNote = '未滿 3 則，暫無平均與分布';
  await expect(ratingTile).toHaveAttribute('href', '#ratings');
  await expect(ratingTile).toContainText(sampleNote);
  await expect(page.getByText(sampleNote, { exact: true })).toHaveCount(1);
  // A small sample shows the individual numeric score.
  await expect(page.getByRole('table', { name: /的課程評價/ }).getByText('4 / 5', { exact: true })).toBeVisible();
  // Exact: the post rows also name the course (「國立清華大學 線性代數 DEMO201」) in their forum link.
  await expect(page.getByRole('link', { name: '線性代數', exact: true })).toHaveAttribute('href', `/courses/${course.id}`);
  await expect(page.getByText(`作業偏多 ${username}`)).toBeVisible();
  await expect(page.getByRole('link', { name: title })).toBeVisible();

  // Deleting the thread takes a confirm step; afterwards it is a 404.
  await page.getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(/\/forum\/\d+$/);
  const threadUrl = page.url();
  // The URL changes before the client-side render swaps the profile for the thread, and
  // openAuthorTools only checks visibility once: wait for the thread so its menu is really opened.
  await expect(thread.getByRole('heading', { name: title })).toBeVisible();
  // Hydration can close an already-open author menu. The empty reply button is disabled on mount.
  await expect(send).toBeDisabled();
  await openAuthorTools(thread);
  await thread.locator('details.panel > summary', { hasText: '刪除' }).click();
  await thread.getByRole('button', { name: '確定刪除' }).click();
  await expect(page).toHaveURL(/\/forum$/);
  expect((await page.goto(threadUrl))?.status()).toBe(404);

  // Logging out is a POST; afterwards the nav offers sign-in again and rating needs a login.
  // The 404 page above was a full load: if it hydrates after the menu opened, the menu closes again,
  // so open and click as one retried step (as for 個人頁面).
  await expect(async () => {
    if (await nav.getByRole('link', { name: '登入／註冊' }).isVisible()) return;
    await openMenu(page);
    await nav.getByRole('button', { name: '登出' }).click({ timeout: 1000 });
    await expect(nav.getByRole('link', { name: '登入／註冊' })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  await page.goto(`/courses/${course.id}`);
  await expect(ratings.getByRole('link', { name: /^登入/ })).toHaveCount(1);
  await expect(ratings.getByRole('button', { name: '送出評價' })).toHaveCount(0);
});

test('rejects a wrong password inline and keeps next on the same origin', async ({ page }) => {
  await page.goto('/auth?next=//evil.example/');
  // Wait for hydration (the password toggle is rendered by JavaScript), so the sign-in is the enhanced one.
  await expect(page.getByRole('button', { name: '顯示密碼' })).toBeVisible();
  await page.getByLabel('帳號').fill('nobody_here');
  await page.getByLabel('密碼').fill('wrong password');
  await page.getByRole('button', { name: '登入' }).click();
  await expect(page.getByRole('alert')).toContainText('帳號或密碼錯誤');
  // Focus lands on the error summary, which offers both fields to fix (which half was wrong is unknown).
  const summary = page.locator('#auth-error');
  await expect(summary).toBeFocused();
  await expect(summary).toContainText('GitHub 私密回報，通常七天內回覆');
  await summary.getByRole('link', { name: '修改帳號' }).click();
  await expect(page.getByLabel('帳號')).toBeFocused();
  await expect(page.locator('input[name="next"]')).toHaveValue('/');
  // Password help is folded under the form; 「忘記密碼？」 beside the field opens it in place (no e-mail
  // reset, what to send, no GitHub alternative).
  const reset = page.locator('#reset-help');
  await expect(reset).not.toHaveAttribute('open', '');
  await page.getByRole('link', { name: '忘記密碼？', exact: true }).click();
  await expect(reset).toHaveAttribute('open', '');
  await expect(reset).toContainText('不要寫密碼');
  await expect(reset.getByRole('link', { name: /開啟私密回報表單/ })).toHaveAttribute('href', /github\.com/);
});

test('registration moves focus to the summary when both credentials need correction', async ({ page }) => {
  await page.goto('/auth?mode=register');
  await expect(page.getByRole('button', { name: '顯示密碼' })).toBeVisible();
  await page.getByLabel('帳號', { exact: true }).fill('bad!');
  const password = page.getByLabel('密碼', { exact: true });
  await password.fill('short');
  await page.getByRole('button', { name: '建立帳號' }).click();

  const summary = page.getByRole('alert').filter({ hasText: '有多個欄位需要修正' });
  await expect(summary).toBeFocused();
  await password.fill('a-valid-test-password');
  await expect(summary).toBeHidden();
});

test('saves a profile while the phone preview is open', async ({ page }) => {
  const username = `preview_${Date.now().toString(36)}`;
  await page.goto('/auth?mode=register&next=/settings');
  await expect(page.getByRole('button', { name: '顯示密碼' })).toBeVisible();
  await page.getByLabel('帳號', { exact: true }).fill(username);
  await page.getByLabel('密碼', { exact: true }).fill('a-valid-test-password');
  await page.getByRole('button', { name: '建立帳號' }).click();
  await expect(page).toHaveURL(/\/settings$/);

  const save = page.getByRole('button', { name: '儲存', exact: true });
  await expect(save).toBeDisabled();
  const bio = page.getByLabel('自我介紹', { exact: true });
  await bio.fill('這是草稿。');
  const preview = page.locator('.preview-fold summary');
  await expect(preview).toContainText('預覽公開個人頁');
  await expect(preview).toContainText('編輯中，尚未公開');
  await preview.click();
  await expect(page.locator('.preview-fold .bio')).toHaveText('這是草稿。');
  await save.click();

  await expect(page.getByRole('status')).toContainText('已儲存，個人頁已更新');
  await expect(preview).toContainText('公開版本');
  await bio.fill('這次還沒儲存。');
  await expect(page.getByRole('status')).toContainText('有 1 項變更尚未儲存');
  await page.getByRole('button', { name: '切換為深色主題' }).click();
  await expect(page.getByRole('button', { name: '切換為淺色主題' })).toBeVisible();
  await expect(bio).toHaveValue('這次還沒儲存。');
  await page.route('**/settings', (route) => route.abort());
  await save.click();
  await expect(page.getByRole('alert')).toContainText('變更仍在表單中');
  await expect(bio).toHaveValue('這次還沒儲存。');
  await page.getByRole('button', { name: '還原變更' }).click();
  await expect(bio).toHaveValue('這是草稿。');
  await expect(save).toBeDisabled();
  await openMenu(page);
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('帳號選單')).toBeFocused();
  await expect(page.locator('details.account')).not.toHaveAttribute('open', '');
});

test('a missing thread is a 404 page', async ({ page }) => {
  const response = await page.goto('/forum/999999999');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: '找不到這篇文章' })).toBeVisible();
  await expect(page.getByRole('link', { name: '回論壇' })).toHaveAttribute('href', '/forum');
});

test('the forum lists posts with category counts and an empty state', async ({ page }) => {
  await page.goto('/forum');
  const types = page.getByRole('navigation', { name: '文章分類' });
  await expect(types.getByRole('link', { name: /^全部/ })).toHaveAttribute('aria-current', 'true');
  // With no public questions the 提問 chip is shown disabled (not a link), so open the category directly.
  await expect(types.getByText(/^提問/)).toBeVisible();
  await page.goto('/forum?type=question');
  await expect(page).toHaveURL(/type=question/);
  await page.goto('/forum?q=zzzz-no-such-post');
  await expect(page.getByText('沒有符合的文章')).toBeVisible();
  await expect(page.getByRole('link', { name: '清除篩選' })).toHaveAttribute('href', '/forum');
  // Signed out, 發表文章 leads to sign-in and back to the compose drawer.
  const compose = page.getByRole('link', { name: '發表文章' }).first();
  await expect(compose).toHaveAttribute('href', '/auth?next=%2Fforum%3Fq%3Dzzzz-no-such-post%26compose%3D1');
  await page.goto('/forum?school=nthu&courseCode=DEMO201&sort=oldest');
  await compose.click();
  await expect(page.locator('input[name="next"]')).toHaveValue('/forum?school=nthu&courseCode=DEMO201&sort=oldest&compose=1');
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('plain form posts sign in, keep the session and sign out', async ({ page }) => {
    const username = `nojs_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    await page.goto('/auth?mode=register&next=/settings');
    await page.getByLabel('帳號').fill(username);
    await page.getByLabel('密碼').fill('correct horse battery');
    await page.getByRole('button', { name: '建立帳號' }).click();

    await expect(page).toHaveURL(/\/settings$/);
    await page.getByLabel('自我介紹').fill('第一行\n第二行');
    // The school is a plain select, so it works here too.
    await page.getByLabel('所屬學校').selectOption({ index: 1 });
    await page.getByRole('button', { name: '儲存' }).click();
    await expect(page.getByRole('status').getByText('已儲存')).toBeVisible();
    await page.goto(`/u/${username}`);
    expect(await page.locator('.bio').innerText()).toBe('第一行\n第二行');

    await page.goto('/forum?compose=1');
    const title = page.getByLabel('標題', { exact: true });
    await title.click();
    await expect(title).toBeFocused();
    await page.getByRole('link', { name: '關閉發文表單' }).click();
    const nav = page.getByRole('navigation', { name: '主要導覽' });
    await nav.getByLabel('帳號選單').click();
    await nav.getByRole('button', { name: '登出' }).click();
    await expect(nav.getByRole('link', { name: '登入／註冊' })).toBeVisible();
    await page.goto('/settings');
    await expect(page).toHaveURL(/\/auth\?next=%2Fsettings$/);
  });
});

test('forum course prefill is rechecked after navigation and failed posts reveal the alert', async ({ page }) => {
  const username = `draft_${Date.now().toString(36)}`;
  const registered = await page.request.post(`${API}/api/auth/register`, {
    data: { username, password: 'example passphrase' }
  });
  expect(registered.ok()).toBe(true);
  await page.goto('/forum?school=nthu&courseCode=DEMO201&compose=1');
  const drawer = page.locator('.compose');
  await expect(drawer.locator('.course-check')).toContainText('線性代數');
  await page.keyboard.press('Escape');
  await page.locator('.scope summary').click();
  await page.locator('.scope input[name=courseCode]').fill('NOT-A-COURSE');
  await page.locator('.toolbar .submit').click();
  await expect(page).toHaveURL(/courseCode=NOT-A-COURSE/);
  await drawer.locator('summary').click();
  await expect(drawer.getByLabel('相關課號')).toHaveValue('NOT-A-COURSE');
  await expect(drawer.locator('.course-check')).toContainText('查不到');
  await drawer.getByLabel('標題').fill('測試送出失敗');
  await drawer.getByLabel('內容', { exact: true }).fill('保留文字');
  await page.route('**/forum?/create', (route) => route.abort(), { times: 1 });
  await drawer.getByRole('button', { name: '發表', exact: true }).click();
  const check = drawer.getByRole('link', { name: /查看我的文章/ });
  await expect(check).toHaveAttribute('href', `/u/${username}#posts`);
  await expect(check).toHaveAttribute('target', '_blank');
  await expect(drawer.getByLabel('內容', { exact: true })).toHaveValue('保留文字');
  await drawer.locator('.drawer').evaluate((el) => el.scrollTop = 0);
  await drawer.getByRole('button', { name: '發表', exact: true }).click();
  await expect(drawer.getByLabel('相關課號')).toHaveAttribute('aria-invalid', 'true');
  await expect(drawer.getByLabel('相關課號')).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => drawer.locator('.pair').evaluate((pair) => {
    const school = pair.querySelector('select')!.getBoundingClientRect();
    const code = pair.querySelector('input')!.getBoundingClientRect();
    return Math.abs(school.top - code.top);
  })).toBeLessThan(1);
  await expect(drawer.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(drawer.getByLabel('內容', { exact: true })).toHaveValue('保留文字');
});
