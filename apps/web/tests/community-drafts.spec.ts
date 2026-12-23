import { expect, test, type Locator, type Page } from '@playwright/test';
import { API } from './servers';

// Synthetic accounts and posts only; every test removes the posts and ratings it made.
const threads: number[] = [];

async function signUp(page: Page) {
  const username = `leave_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const registered = await page.request.post(`${API}/api/auth/register`, { data: { username, password: 'example passphrase' } });
  expect(registered.ok()).toBe(true);
  return username;
}

async function newThread(page: Page, title: string) {
  const data = { type: 'question', title, content: '合成內文', school: 'nthu', courseCode: 'DEMO202', tags: [] };
  const { id } = (await (await page.request.post(`${API}/api/posts`, { data })).json()) as { id: number };
  threads.push(id);
  return id;
}

async function offering(page: Page, school: string, courseCode: string) {
  const found = await page.request.get(`${API}/api/courses`, { params: { school, q: courseCode } });
  return ((await found.json()) as { id: string; courseCode: string }[]).find((course) => course.courseCode === courseCode)!.id;
}

/** Records each prompt as `type message` and answers it with `answer.accept` (staying by default). */
function prompts(page: Page) {
  const seen: string[] = [];
  const answer = { accept: false };
  page.on('dialog', async (dialog) => {
    seen.push(`${dialog.type()} ${dialog.message()}`.trim());
    await (answer.accept ? dialog.accept() : dialog.dismiss());
  });
  return { seen, answer };
}

/** The browser's own prompt appears on reload and on closing the tab; staying keeps the page. */
async function expectUnloadPrompts(page: Page, seen: string[]) {
  seen.length = 0;
  await page.evaluate(() => location.reload());
  await expect.poll(() => seen.length).toBe(1);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => seen.length).toBe(2);
  expect(seen.every((prompt) => prompt.startsWith('beforeunload'))).toBe(true);
  seen.length = 0;
}

test.afterEach(async ({ page }) => {
  for (const id of threads.splice(0)) await page.request.delete(`${API}/api/posts/${id}`);
});

test('an unsent reply asks before leaving and never follows to another thread', async ({ page }) => {
  const username = await signUp(page);
  const first = await newThread(page, `${username} 甲`);
  const second = await newThread(page, `${username} 乙`);
  const { seen, answer } = prompts(page);
  const box = page.locator('#reply-content');
  const send = page.getByRole('button', { name: '送出回覆' });
  const other = page.getByRole('link', { name: `${username} 乙` });

  await page.goto(`/forum/${first}`);
  await expect(send).toBeDisabled(); // hydrated
  await box.click();
  await box.fill('還沒送出的回覆');
  // Voting on the same page neither asks nor touches the reply.
  await page.getByRole('button', { name: '推這篇文章' }).click();
  await expect(page.getByRole('button', { name: '推這篇文章' })).toHaveAttribute('aria-pressed', 'true');
  await expect(send).toBeEnabled();
  expect(seen).toEqual([]);

  await page.getByText('課程資料與其他討論').click();
  await other.click();
  await expect.poll(() => seen).toEqual(['confirm 還有未儲存的修改或回覆。確定要離開並捨棄內容嗎？']);
  await expect(page).toHaveURL(new RegExp(`/forum/${first}$`));
  await expect(box).toHaveValue('還沒送出的回覆');
  await expectUnloadPrompts(page, seen);
  await expect(box).toHaveValue('還沒送出的回覆');

  answer.accept = true;
  await other.click();
  await expect(page).toHaveURL(new RegExp(`/forum/${second}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${username} 乙`);
  await expect(box).toHaveValue('');
  await expect(send).toBeDisabled();

  // Sent text no longer asks, and neither does deleting the thread under an unsent reply.
  seen.length = 0;
  await box.fill('已送出的回覆');
  await send.click();
  await expect(page.locator('#reply-status')).toContainText('已送出回覆');
  await page.reload();
  await expect(send).toBeDisabled();
  await box.fill('文章刪除後無處可送');
  const thread = page.getByRole('article', { name: `${username} 乙` });
  await thread.locator('details.more > summary').first().click();
  await thread.locator('details.panel > summary', { hasText: '刪除' }).click();
  await thread.getByRole('button', { name: '確定刪除' }).click();
  await expect(page).toHaveURL(/\/forum$/);
  expect(seen).toEqual([]);
});

test('an unsent post survives filtering, asks before leaving and publishes without asking', async ({ page }) => {
  const username = await signUp(page);
  await newThread(page, `${username} 舊文`);
  const { seen, answer } = prompts(page);
  const compose = page.locator('.compose');
  const title = compose.getByLabel('標題', { exact: true });
  const tags = compose.locator('input[name=tags]');
  const oldPost = page.getByRole('link', { name: `${username} 舊文` });

  await page.goto('/forum?school=nthu&courseCode=DEMO202&compose=1');
  await expect(page.locator('dialog:modal')).toBeVisible();
  // The prefilled course alone is not a draft.
  await page.keyboard.press('Escape');
  await oldPost.click();
  await expect(page).toHaveURL(/\/forum\/\d+$/);
  expect(seen).toEqual([]);

  await page.goto('/forum?school=nthu&courseCode=DEMO202&compose=1');
  await expect(page.locator('dialog:modal')).toBeVisible();
  await title.fill(`${username} 新文`);
  await compose.getByLabel('內容', { exact: true }).fill('草稿內容');
  await compose.getByLabel('標籤').fill('作業');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  // Changing the category stays on the forum: nothing is lost, so nothing asks.
  await page.getByRole('navigation', { name: '文章分類' }).getByRole('link', { name: /^提問/ }).click();
  await expect(page).toHaveURL(/type=question/);
  await expect(title).toHaveValue(`${username} 新文`);
  await expect(tags).toHaveValue('作業');
  await expect(compose.locator('.cm-count').first()).toHaveText('4 / 20,000');
  expect(seen).toEqual([]);

  await oldPost.click();
  await expect.poll(() => seen).toEqual(['confirm 文章尚未發表。確定要離開並捨棄草稿嗎？']);
  await expect(page).toHaveURL(/type=question/);
  await expectUnloadPrompts(page, seen);

  // An expired session redirects to sign-in, which would lose the draft as well.
  const cookies = await page.context().cookies();
  await page.context().clearCookies({ name: 'uc_session' });
  await compose.locator('summary').click();
  const publish = compose.getByRole('button', { name: '發表', exact: true });
  await publish.click();
  await expect.poll(() => seen.length).toBe(1);
  await expect(title).toHaveValue(`${username} 新文`);
  await page.context().addCookies(cookies);

  seen.length = 0;
  answer.accept = true;
  await publish.click();
  await expect(page).toHaveURL(/\/forum\/\d+$/);
  threads.push(Number(page.url().split('/').pop()));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${username} 新文`);
  expect(seen).toEqual([]);
});

/** Everything that decides where a post is published and how it is labelled. */
async function expectFiledUnder(compose: Locator, [type, school, courseCode, tags]: [string, string, string, string]) {
  await expect(compose.locator('input[name=type]:checked')).toHaveValue(type);
  await expect(compose.getByLabel('相關學校')).toHaveValue(school);
  await expect(compose.getByLabel('相關課號')).toHaveValue(courseCode);
  await expect(compose.locator('input[name=tags]')).toHaveValue(tags);
}

/** Applies a school and course with the forum's own filter form, as a reader moving to another course. */
async function filterCourse(page: Page, school: string, courseCode: string) {
  const scope = page.locator('.toolbar .scope');
  if ((await scope.getAttribute('open')) === null) await scope.locator('summary').first().click();
  await scope.locator('select[name=school]').selectOption(school);
  await scope.locator('input[name=courseCode]').fill(courseCode);
  await page.locator('.toolbar .submit').click();
  await expect(page).toHaveURL(new RegExp(`school=${school}&courseCode=${courseCode}`));
}

test('an unsent post keeps its course, type and tags when the filters are cleared or changed', async ({ page }) => {
  const username = await signUp(page);
  const { seen } = prompts(page);
  const compose = page.locator('.compose');
  const title = compose.getByLabel('標題', { exact: true });
  const content = compose.getByLabel('內容', { exact: true });
  const mine: [string, string, string, string] = ['article', 'nthu', 'DEMO202', '期中, 作業'];

  await page.goto('/forum?type=question&school=nthu&courseCode=DEMO202&tag=期中&compose=1');
  await expect(page.locator('dialog:modal')).toBeVisible();
  await title.fill(`${username} 歸屬`);
  await content.fill('只談 DEMO202');
  await compose.getByText('心得', { exact: true }).click();
  await compose.getByRole('textbox', { name: '標籤' }).fill('作業');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name: '清除篩選' }).click();
  await expect(page).toHaveURL(/\/forum$/);
  await expectFiledUnder(compose, mine);
  await filterCourse(page, 'nycu', 'DEMO101');
  await expectFiledUnder(compose, mine);
  await page.goBack();
  await expect(page).toHaveURL(/\/forum$/);
  // Popstate changes the URL before the forum has rendered the restored filters.
  await expect(page.locator('.toolbar select[name=school]')).toHaveValue('');
  await expect(page.locator('.toolbar input[name=courseCode]')).toHaveValue('');
  await expectFiledUnder(compose, mine);
  await filterCourse(page, 'nthu', 'DEMO201');

  // A rejected attempt keeps them too, also once its message is gone.
  await compose.locator('summary').click();
  await expect(compose.locator('.course-check')).toContainText('計算機程式設計');
  await page.route('**/forum?/create', (route) => route.fulfill({
    status: 503,
    json: {
      type: 'failure', status: 503,
      data: JSON.stringify([
        { type: 1, title: 2, content: 3, school: 4, courseCode: 5, tags: 6, message: 7 },
        'article', `${username} 歸屬`, '只談 DEMO202', 'nthu', 'DEMO202', '期中, 作業', '目前無法送出'
      ])
    }
  }), { times: 1 });
  const publish = compose.getByRole('button', { name: '發表', exact: true });
  await publish.click();
  await expect(compose.getByText('目前無法送出')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: /^移除篩選：學校/ }).click();
  await expect(page).toHaveURL(/\/forum$/);
  await expectFiledUnder(compose, mine);
  await expect(title).toHaveValue(`${username} 歸屬`);
  await expect(content).toHaveValue('只談 DEMO202');
  await expect(compose.locator('.cm-count').first()).toHaveText('10 / 20,000');

  await compose.locator('summary').click();
  await publish.click();
  await expect(page).toHaveURL(/\/forum\/\d+$/);
  const id = Number(page.url().split('/').pop());
  threads.push(id);
  const response = await page.request.get(`${API}/api/posts/${id}`);
  const post = (await response.json()) as { tags: string[] };
  expect(post).toMatchObject({ type: 'article', title: `${username} 歸屬`, content: '只談 DEMO202', school: 'nthu', courseCode: 'DEMO202' });
  expect(new Set(post.tags)).toEqual(new Set(['期中', '作業']));
  expect(seen).toEqual([]);
});

test('a course picked by hand stays with the post, and an emptied form follows the filters again', async ({ page }) => {
  const username = await signUp(page);
  const compose = page.locator('.compose');
  const title = compose.getByLabel('標題', { exact: true });
  const check = compose.locator('.course-check');

  await page.goto('/forum?school=nthu&courseCode=DEMO202&compose=1');
  await expect(page.locator('dialog:modal')).toBeVisible();
  // The type alone is already a choice the filters must not undo.
  await compose.getByText('心得', { exact: true }).click();
  await page.keyboard.press('Escape');
  await filterCourse(page, 'nthu', 'DEMO201');
  await expectFiledUnder(compose, ['article', 'nthu', 'DEMO202', '']);

  await compose.locator('summary').click();
  await title.fill('改到一半');
  // Erasing the text to rephrase it must not swap the course under the writer.
  await title.fill('');
  await compose.getByText('提問', { exact: true }).click();
  await expectFiledUnder(compose, ['question', 'nthu', 'DEMO202', '']);
  // Closed with nothing in it, the form belongs to the page's course again and that course is checked.
  await page.keyboard.press('Escape');
  await compose.locator('summary').click();
  await expectFiledUnder(compose, ['question', 'nthu', 'DEMO201', '']);
  await expect(check).toContainText('線性代數');

  // Text typed while the next list is still loading counts as well.
  await page.keyboard.press('Escape');
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/forum/__data.json*', async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('link', { name: /^移除篩選：學校/ }).click();
  await compose.locator('summary').click();
  await title.fill('載入中輸入');
  await expect(page).toHaveURL(/courseCode=DEMO201/);
  release();
  await expect(page).toHaveURL(/\/forum$/);
  await expectFiledUnder(compose, ['question', 'nthu', 'DEMO201', '']);

  await compose.getByLabel('相關學校').selectOption('nycu');
  await compose.getByLabel('相關課號').fill('DEMO101');
  await expect(check).toContainText('資料結構');
  await title.fill(`${username} 自選`);
  await compose.getByLabel('內容', { exact: true }).fill('自選課程');
  await page.keyboard.press('Escape');
  await filterCourse(page, 'nthu', 'DEMO202');
  await expectFiledUnder(compose, ['question', 'nycu', 'DEMO101', '']);
  await compose.locator('summary').click();
  await expect(check).toContainText('資料結構');
  await compose.getByRole('button', { name: '發表', exact: true }).click();
  await expect(page).toHaveURL(/\/forum\/\d+$/);
  const id = Number(page.url().split('/').pop());
  threads.push(id);
  const response = await page.request.get(`${API}/api/posts/${id}`);
  expect(await response.json()).toMatchObject({ type: 'question', school: 'nycu', courseCode: 'DEMO101', tags: [] });
});

test('writing about another course asks whether to resume or discard the unsent post', async ({ page }) => {
  const username = await signUp(page);
  const { seen } = prompts(page);
  const compose = page.locator('.compose');
  const title = compose.getByLabel('標題', { exact: true });
  const content = compose.getByLabel('內容', { exact: true });
  const publish = compose.getByRole('button', { name: '發表', exact: true });
  const choice = compose.getByRole('group', { name: '你有一篇未發表的草稿' });
  const resume = choice.getByRole('button', { name: '續寫原稿' });
  const mine: [string, string, string, string] = ['question', 'nthu', 'DEMO202', '作業'];

  /** 寫心得 is only listed while the forum has few posts, so follow a link with the same address. */
  const write = (school: string, courseCode: string) => page.evaluate((href) => {
    const link = document.createElement('a');
    link.href = href;
    document.querySelector('main')!.append(link);
    link.click();
    link.remove();
  }, `/forum?${new URLSearchParams({ type: 'article', compose: '1', school, courseCode })}`);

  await page.goto('/forum?school=nthu&courseCode=DEMO202&compose=1');
  await expect(page.locator('dialog:modal')).toBeVisible();
  await title.fill(`${username} 甲課`);
  await content.fill('只談甲課');
  await compose.getByRole('textbox', { name: '標籤' }).fill('作業');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: /^移除篩選：學校/ }).click();
  await expect(page).toHaveURL(/\/forum$/);

  await write('nycu', 'DEMO101');
  await expect(page.locator('dialog:modal')).toBeVisible();
  await expect(choice).toBeVisible();
  await expect(choice).toContainText(`${username} 甲課`);
  await expect(choice).toContainText('國立清華大學 DEMO202');
  await expect(choice).toContainText('國立陽明交通大學 DEMO101');
  await expect(resume).toBeFocused();
  await expect(publish).toBeHidden();
  // Closing decides nothing.
  await page.keyboard.press('Escape');
  await expect(compose.locator('summary')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(resume).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(choice).toBeHidden();
  await expect(title).toBeFocused();
  await expect(title).toHaveValue(`${username} 甲課`);
  await expect(content).toHaveValue('只談甲課');
  await expectFiledUnder(compose, mine);
  // Once answered, the button goes straight back to the draft; following a link asks again,
  // also when the address already has `compose=1` or does not change at all.
  await page.keyboard.press('Escape');
  await compose.locator('summary').click();
  await expect(title).toBeFocused();
  await page.keyboard.press('Escape');
  await write('nthu', 'DEMO201');
  await expect(choice).toContainText('國立清華大學 DEMO201');
  await page.keyboard.press('Escape');
  await write('nycu', 'DEMO101');
  await expect(choice).toContainText('國立陽明交通大學 DEMO101');
  await resume.click();
  await page.keyboard.press('Escape');
  await write('nycu', 'DEMO101');
  await expect(resume).toBeFocused();
  await expectFiledUnder(compose, mine);

  await choice.getByRole('button', { name: '捨棄原稿，改寫 DEMO101' }).click();
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('');
  await expect(content).toHaveValue('');
  await expect(compose.locator('.cm-count').first()).toHaveText('0 / 20,000');
  await expectFiledUnder(compose, ['article', 'nycu', 'DEMO101', '']);
  await title.fill(`${username} 乙課`);
  await content.fill('只談乙課');
  await publish.click();
  await expect(page).toHaveURL(/\/forum\/\d+$/);
  const id = Number(page.url().split('/').pop());
  threads.push(id);
  const response = await page.request.get(`${API}/api/posts/${id}`);
  expect(await response.json()).toMatchObject({ type: 'article', title: `${username} 乙課`, content: '只談乙課', school: 'nycu', courseCode: 'DEMO101', tags: [] });
  expect(seen).toEqual([]);
});

test('an unsent rating asks before leaving the course, not between its terms or once saved', async ({ page }) => {
  await signUp(page);
  const { seen, answer } = prompts(page);
  const form = page.locator('#rate-form');
  const review = form.getByLabel('評論（選填）');
  const crumb = page.getByRole('link', { name: '國立清華大學' }).first();

  await page.goto(`/courses/${await offering(page, 'nthu', 'DEMO201')}`);
  await page.waitForLoadState('networkidle');
  await form.getByRole('radio', { name: '4 分', exact: true }).check();
  await review.fill('第一行\n第二行');
  // The course's other term keeps the same form and its text.
  const before = page.url();
  await page.getByRole('link', { name: /^看這班/ }).first().click();
  await expect(page).not.toHaveURL(before);
  await expect(review).toHaveValue('第一行\n第二行');
  expect(seen).toEqual([]);

  await crumb.click();
  await expect.poll(() => seen).toEqual(['confirm 課程評價尚未送出。確定要離開並捨棄內容嗎？']);
  await expect(review).toHaveValue('第一行\n第二行');
  await expectUnloadPrompts(page, seen);
  answer.accept = true;
  await crumb.click();
  await expect(page).toHaveURL(/\/schools\/nthu/);

  // Avoid changing ratings counted by the concurrent community and shortlist tests.
  await page.goto(`/courses/${await offering(page, 'nthu', 'DEMO203')}`);
  await page.waitForLoadState('networkidle');
  try {
    seen.length = 0;
    await form.getByRole('radio', { name: '5 分', exact: true }).check();
    await review.fill('第一行\n第二行 ');
    await form.getByRole('button', { name: '送出評價' }).click();
    await expect(form.getByText('已儲存你的評價。')).toBeVisible();
    await page.reload();
    await page.waitForLoadState('networkidle');
    expect(seen).toEqual([]);

    // A changed score alone is unsent input; deleting the rating settles it.
    await form.locator('summary').click();
    await form.getByRole('radio', { name: '2 分', exact: true }).check();
    answer.accept = false;
    await expectUnloadPrompts(page, seen);
    answer.accept = true;
    await form.getByRole('button', { name: '刪除我的評價' }).click();
    await expect(form.getByText('已刪除你的評價。')).toBeVisible();
    expect(seen).toEqual(['confirm 確定要刪除你對這門課的評價嗎？刪除後無法復原。']);
    // Rated and deleted within one visit, the old text stays in the box; it is not a new draft either.
    await review.fill('重新評價');
    await form.getByRole('button', { name: '送出評價' }).click();
    await expect(form.getByText('已儲存你的評價。')).toBeVisible();
    await form.getByRole('button', { name: '刪除我的評價' }).click();
    await expect(form.getByText('已刪除你的評價。')).toBeVisible();
    await expect(review).toHaveValue('重新評價');
    await page.getByRole('link', { name: 'UniCourse 首頁' }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(seen).toHaveLength(2);
  } finally {
    await page.request.delete(`${API}/api/courses/nthu/DEMO203/ratings/me`);
  }
});

test('an unsent rating never follows to another course or school', async ({ page }) => {
  await signUp(page);
  const { seen, answer } = prompts(page);
  const review = page.locator('#rate-form textarea');
  const checked = page.locator('#rate-form input:checked');
  const heading = page.getByRole('heading', { level: 1 });
  const question = 'confirm 課程評價尚未送出。確定要離開並捨棄內容嗎？';
  const start = await offering(page, 'nthu', 'DEMO201');
  await page.goto(`/courses/${start}`);
  await page.waitForLoadState('networkidle');

  /** Course pages rarely link to each other directly, so follow a link added to the page. */
  const follow = (id: string) => page.evaluate((href) => {
    const link = document.createElement('a');
    link.href = href;
    document.querySelector('main')!.append(link);
    link.click();
    link.remove();
  }, `/courses/${id}`);
  const draft = async () => {
    await page.locator('#rate-form .score').nth(3).click();
    await review.fill('只屬於這門課的評論');
    seen.length = 0;
  };

  for (const [school, courseCode, title] of [['nthu', 'DEMO202', '計算機程式設計'], ['nycu', 'DEMO101', '資料結構']]) {
    const target = await offering(page, school, courseCode);
    const from = page.url();
    await draft();
    answer.accept = false;
    await follow(target);
    await expect.poll(() => seen).toEqual([question]);
    await expect(page).toHaveURL(from);
    await expect(review).toHaveValue('只屬於這門課的評論');

    answer.accept = true;
    await follow(target);
    await expect(heading).toContainText(title);
    await expect(review).toHaveValue('');
    await expect(checked).toHaveCount(0);
  }

  // Browser history moves between courses on the same route too.
  await draft();
  await page.goBack();
  await expect(heading).toContainText('計算機程式設計');
  expect(seen).toEqual([question]);
  await expect(review).toHaveValue('');
  await expect(checked).toHaveCount(0);
});

test('after a failed reply, voting leaves the same text ready to send', async ({ page }) => {
  await signUp(page);
  const id = await newThread(page, '回覆失敗後投票');
  await page.goto(`/forum/${id}`);
  const send = page.getByRole('button', { name: '送出回覆' });
  await expect(send).toBeDisabled();
  await page.locator('#reply-content').fill('再試一次');
  await page.route('**/forum/*?/reply', (route) => route.fulfill({
    status: 503,
    json: { type: 'failure', status: 503, data: JSON.stringify([{ action: 1, content: 2, message: 3 }, 'reply', '再試一次', '目前無法送出']) }
  }), { times: 1 });
  await send.click();
  await expect(page.getByText('目前無法送出')).toBeVisible();
  const vote = page.getByRole('button', { name: '推這篇文章' });
  await vote.click();
  await expect(vote).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#reply-content')).toHaveValue('再試一次');
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.locator('#reply-status')).toContainText('已送出回覆');
});

test('editing an article or reply asks once before leaving, until cancelled or saved', async ({ page }) => {
  await signUp(page);
  const id = await newThread(page, '編輯中的文章');
  await page.goto(`/forum/${id}`);
  const { seen } = prompts(page);
  const send = page.getByRole('button', { name: '送出回覆' });
  await expect(send).toBeDisabled();
  await page.locator('#reply-content').fill('原回覆');
  await send.click();
  await expect(page.locator('#reply-status')).toContainText('已送出回覆');
  const leave = page.locator('.crumbs a').first();
  for (const selector of ['article.post', 'article.reply']) {
    const article = page.locator(selector);
    await article.locator('details.more > summary').click();
    await article.locator('.editing summary').click();
    const field = article.locator(selector === 'article.post' ? '.editing input[name=title]' : '.editing textarea');
    await field.fill('修改中');
    await leave.click();
    await expect.poll(() => seen.length, { timeout: 2000 }).toBe(1);
    await expect(field).toHaveValue('修改中');
    seen.length = 0;
    if (selector === 'article.post') await article.getByText('取消編輯').click();
    else {
      await article.getByText('儲存修改').click();
      await expect(article.locator('.content')).toHaveText('修改中');
    }
    await leave.click();
    await expect(page).toHaveURL(/\/forum$/);
    expect(seen).toEqual([]);
    await page.goto(`/forum/${id}`);
    await expect(send).toBeDisabled();
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('posts and replies still submit as plain forms', async ({ page }) => {
    const username = await signUp(page);
    await page.goto('/forum?compose=1');
    await page.getByLabel('標題', { exact: true }).fill(`${username} 無腳本`);
    await page.getByLabel('內容', { exact: true }).fill('合成內文');
    await page.getByRole('button', { name: '發表', exact: true }).click();
    await expect(page).toHaveURL(/\/forum\/\d+$/);
    threads.push(Number(page.url().split('/').pop()));
    await page.locator('#reply-content').fill('無腳本回覆');
    await page.getByRole('button', { name: '送出回覆' }).click();
    await expect(page.getByRole('heading', { name: '回覆（1）' })).toBeVisible();
  });
});

test('the first post link for a filtered course protects an unrelated draft', async ({ page }) => {
  const username = await signUp(page);
  await page.goto('/forum?school=nthu&courseCode=DEMO202&compose=1');
  const compose = page.locator('.compose');
  await expect(page.locator('dialog:modal')).toBeVisible();
  const title = compose.getByLabel('標題', { exact: true });
  await title.fill(username);
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: '清除篩選' }).click();
  await expect(page).toHaveURL(/\/forum$/);
  await page.locator('.toolbar [name=q]').fill(username);
  await filterCourse(page, 'nycu', 'DEMO101');
  await page.getByRole('link', { name: '發表這門課的第一篇' }).click();
  const choice = compose.getByRole('group', { name: '你有一篇未發表的草稿' });
  await expect(choice).toContainText('DEMO101');
  await choice.getByRole('button', { name: '續寫原稿' }).click();
  await expect(title).toHaveValue(username);
  await expect(compose.getByLabel('相關課號')).toHaveValue('DEMO202');
});
