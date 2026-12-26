// Anonymous read-only browser smoke. Pass a local web origin backed by fixtures/planner
// or the public origin with --public. No credentials, database access or catalog writes.
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const { default: ICAL } = await import(pathToFileURL(require.resolve('ical.js')));
const baseURL = new URL(process.argv[2]).origin;
const live = process.argv.includes('--public');
assert(live ? baseURL === 'https://unicourse.observe.tw' : /^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(12_000);
  const schools = [];
  for (const [school, query] of [['nthu', '微積分'], ['nycu', '線性代數']]) {
    const params = new URLSearchParams({ school, q: live ? query : '', term: '115-1', group: 'none' });
    const response = await page.goto('/?' + params);
    assert.equal(response.status(), 200);
    const ids = await page.locator('a[href^="/courses/"]').evaluateAll((links) =>
      [...new Set(links.map((a) => a.pathname.match(/^\/courses\/(\d+)$/)?.[1]).filter(Boolean))]);
    assert(ids.length, school);
    schools.push(ids.slice(0, 20));
  }

  // Choose two public sections with known dates on different weekdays to pin
  // during the live check. A low minimum alone may rank only single-school days.
  const all = schools.flat();
  let pins = [];
  if (live) {
    const probe = await page.request.post('/shortlist/plan/solve', { data: {
      offeringIds: all, requiredIds: [], minCredits: 0, maxCredits: 21,
      unavailable: [], avoidEarly: false, travelMinutes: 30
    }});
    assert.equal(probe.status(), 200);
    const { candidates } = await probe.json();
    const known = candidates.filter((c) => !c.uncertain && c.credits > 0 && c.slots.length);
    const pairs = known.filter((a) => a.school === 'nthu').flatMap((a) => known
      .filter((b) => b.school === 'nycu' && !b.slots.some((t) => a.slots.some((s) => s.day === t.day)))
      .map((b) => [a.id, b.id]));
    assert(pairs.length);
    pins = pairs[0];
  }
  if (!live) assert.equal(all.length, 16);
  await page.context().addCookies([{ name: 'uc_shortlist', value: all.join('.'), url: baseURL, httpOnly: true }]);
  await page.goto('/shortlist/compare?ids=' + schools.map((s) => s[0]).join('.'));
  await expect(page.getByRole('heading', { name: '並排比較 2 個班次' })).toBeVisible();
  await page.goto('/shortlist');
  await page.getByRole('link', { name: '清交智慧排課' }).click();
  await expect(page.getByLabel('排課學期')).toHaveValue('115-1');
  if (live) {
    for (const id of pins) {
      const item = page.locator('.choices li').filter({ has: page.locator(`a[href="/courses/${id}"]`) });
      await item.getByRole('checkbox', { name: /^必留 / }).check();
    }
  } else {
    await page.getByLabel('最低學分').fill('18');
    await page.getByLabel('最高學分').fill('21');
    if (!(await page.getByLabel('跨校緩衝（分鐘）').isVisible())) await page.locator('.more summary').click();
    await page.getByLabel('跨校緩衝（分鐘）').fill('30');
    await page.getByLabel('希望避開早八').check();
    await page.getByRole('button', { name: '週五全空' }).click();
    await page.getByRole('button', { name: '週三下午保留' }).click();
    await page.getByRole('checkbox', { name: /^必留 演算法與實作.*班次 01/ }).check();
  }
  const response = page.waitForResponse('**/shortlist/plan/solve');
  const t = performance.now();
  await page.getByRole('button', { name: '產生課表', exact: true }).click();
  const r = await response;
  const ms = Math.round(performance.now() - t);
  assert.equal(r.status(), 200);
  assert.equal((await r.request().allHeaders()).cookie, undefined);
  const { candidates, plans, complete, examined } = await r.json();
  assert.equal(candidates.length, all.length);
  assert(complete && plans.length > 1);
  assert.equal(new Set(plans.map((plan) => [...plan.offeringIds].sort().join(','))).size, plans.length);
  const selected = (plan) => candidates.filter((c) => plan.offeringIds.includes(c.id));
  if (!live) {
    assert.equal(plans.length, 5);
    for (const plan of plans) {
      assert(plan.credits >= 18 && plan.credits <= 21 && !plan.uncertain);
      assert.equal(selected(plan).filter((c) => c.courseCode === 'P101').length, 1);
      assert(selected(plan).every((c) => c.slots.every((s) => s.day !== 5 && s.start >= 540 &&
        (s.day !== 3 || s.end <= 720 || s.start >= 1080))));
    }
  }
  const index = plans.findIndex((p) => !p.uncertain && new Set(selected(p).map((c) => c.school)).size === 2);
  assert(index >= 0, 'need a confirmed dual-school solution');
  await page.getByRole('button', { name: '方案 ' + (index + 1), exact: true }).click();
  await expect(page.locator('#plan-results')).toBeVisible();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /下載 ICS/ }).click();
  const raw = await readFile(await (await download).path(), 'utf8');
  const cal = new ICAL.Component(ICAL.parse(raw));
  const events = cal.getAllSubcomponents('vevent').map((e) => new ICAL.Event(e));
  const expected = selected(plans[index]).flatMap((c) => c.slots.flatMap((s) =>
    s.dates.map((d) => [d, s.start, s.end].join('/'))));
  assert(expected.length);
  assert.equal(new Set(events.map((e) => e.uid)).size, expected.length);
  const actual = events.map(({ startDate: a, endDate: b }) => {
    assert.equal(a.zone.tzid, 'Asia/Taipei');
    assert.equal(b.zone.tzid, 'Asia/Taipei');
    return [a.toString().slice(0, 10), a.hour * 60 + a.minute, b.hour * 60 + b.minute].join('/');
  });
  assert.deepEqual(actual.sort(), expected.sort());
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ baseURL, candidates: all.length, plans: plans.length, examined, ms,
    credits: plans[index].credits, events: events.length, complete }));
} finally {
  await browser.close();
}
