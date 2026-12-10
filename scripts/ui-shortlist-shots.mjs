#!/usr/bin/env node
// Fixed screens and states for the search → shortlist → compare climb (docs/ui-climb/shortlist.md), at
// phone (390 px) and desktop (1280 px), light and dark, plus large-text (150 %) phone variants.
// Data: the synthetic catalog from scripts/ui-shortlist-fixtures.mjs, so every round sees the same rows.
//
//   node scripts/ui-shortlist-shots.mjs --base http://127.0.0.1:5273 --api http://127.0.0.1:3101 \
//     --out docs/ui-climb/shots/u12-r1 [--only search,compare] [--down http://127.0.0.1:5274]
//
// `--down` is a second web server whose API_ORIGIN points nowhere, for the "API unavailable" states.

import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(path.join(root, 'apps/web/package.json'))('@playwright/test');

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, index, all) => {
  if (arg.startsWith('--')) pairs.push([arg.slice(2), all[index + 1]?.startsWith('--') ? true : all[index + 1] ?? true]);
  return pairs;
}, []));
const base = String(args.base ?? 'http://127.0.0.1:5273').replace(/\/$/, '');
const api = String(args.api ?? 'http://127.0.0.1:3101').replace(/\/$/, '');
const down = args.down ? String(args.down).replace(/\/$/, '') : null;
const out = path.resolve(root, String(args.out ?? 'docs/ui-climb/shots/u12-r0'));
const only = typeof args.only === 'string' ? new Set(args.only.split(',')) : null;
const MAX_HEIGHT = 5200;

const VIEWPORTS = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }
};

const ACCOUNT = { username: 'ui_shortlist_demo', password: 'ui-shortlist-demo-pass', displayName: '示範同學' };

const ids = await lookupIds();
const session = await signIn();
await prepareAccount();

const q = (value) => encodeURIComponent(value);
/** Every fixed screen. `variants` limits the matrix; `act` drives the page before the capture. */
const STATES = [
  { id: 'search', url: `/?q=${q('線性代數')}` },
  { id: 'search-filtered', url: `/?q=${q('微積分')}&school=nthu&term=115-1` },
  { id: 'search-paged', url: `/?q=${q('微積分')}&term=all&page=2`, act: (tab) => scrollToText(tab, '微積分', 6) },
  { id: 'search-empty', url: `/?q=${q('量子烹飪學')}&term=all` },
  { id: 'search-invalid', url: `/?q=${'很長'.repeat(51)}&term=all` },
  { id: 'search-loading', url: `/?q=${q('微積分')}&term=all`, act: holdNavigation },
  { id: 'search-large-text', url: `/?q=${q('線性代數')}`, large: true, variants: ['phone-light', 'phone-dark'] },
  { id: 'course', url: `/courses/${ids.linear}` },
  { id: 'course-long', url: `/courses/${ids.long}` },
  { id: 'course-signed-in', url: `/courses/${ids.linear}`, loggedIn: true },
  // Reached from the course page's instructor link, which carries `from`.
  { id: 'instructor', url: `/instructors/nthu/${q(ids.linearTeacher)}?from=${ids.linear}` },
  { id: 'shortlist-empty', url: '/shortlist', cookie: '' },
  { id: 'shortlist', url: '/shortlist', cookie: ids.localList },
  { id: 'compare', url: `/shortlist/compare?ids=${ids.compare}`, cookie: ids.localList },
  { id: 'compare-signed-in', url: `/shortlist/compare?ids=${ids.compare}`, loggedIn: true },
  { id: 'compare-large-text', url: `/shortlist/compare?ids=${ids.compare}`, cookie: ids.localList, large: true, variants: ['phone-light', 'phone-dark'] },
  // Outages are captured in a browser that used the site before: `warm` visits the healthy server first and the
  // app's own localStorage copy (uc:offline:*) is carried over, as it would be in the same browser.
  { id: 'shortlist-error', url: '/shortlist', cookie: ids.localList, server: 'down', warm: true },
  { id: 'search-error', url: `/?q=${q('線性代數')}`, server: 'down', warm: true }
];

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const failures = [];
const log = [];
for (const state of STATES) {
  if (only && !only.has(state.id)) continue;
  if (state.server === 'down' && !down) continue;
  for (const [device, options] of Object.entries(VIEWPORTS)) {
    for (const scheme of ['light', 'dark']) {
      if (state.variants && !state.variants.includes(`${device}-${scheme}`)) continue;
      const origin = state.server === 'down' ? down : base;
      let kept = [];
      if (state.warm) {
        const warm = await browser.newContext({ ...options, colorScheme: scheme, locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
        if (state.cookie) await warm.addCookies([{ name: 'uc_shortlist', value: state.cookie, domain: new URL(base).hostname, path: '/' }]);
        const warmTab = await warm.newPage();
        await warmTab.goto(base + state.url, { waitUntil: 'networkidle', timeout: 60_000 });
        kept = await warmTab.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('uc:offline:')));
        await warm.close();
      }
      const context = await browser.newContext({ ...options, colorScheme: scheme, locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
      if (kept.length) await context.addInitScript((entries) => { for (const [key, value] of entries) localStorage.setItem(key, value); }, kept);
      const { hostname } = new URL(origin);
      if (state.loggedIn && session) await context.addCookies([{ name: 'uc_session', value: session, domain: hostname, path: '/' }]);
      if (state.cookie) await context.addCookies([{ name: 'uc_shortlist', value: state.cookie, domain: hostname, path: '/' }]);
      const tab = await context.newPage();
      const file = path.join(out, `${state.id}-${device}-${scheme}.png`);
      try {
        const response = await tab.goto(origin + state.url, { waitUntil: 'networkidle', timeout: 60_000 });
        if (state.large) await tab.addStyleTag({ content: 'html { font-size: 150% !important; }' });
        if (state.act) await state.act(tab);
        await tab.evaluate(() => document.fonts?.ready);
        await tab.waitForTimeout(300);
        const overflow = await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const scrolled = state.act === undefined || state.id !== 'search-paged';
        const height = Math.min(await tab.evaluate(() => document.documentElement.scrollHeight), MAX_HEIGHT);
        await tab.screenshot({ path: file, fullPage: scrolled, type: 'png', ...(scrolled ? { clip: { x: 0, y: 0, width: options.viewport.width, height } } : {}) });
        const entry = { file: path.basename(file), status: response?.status(), title: await tab.title(), horizontalOverflow: overflow };
        log.push(entry);
        console.log(`${entry.file}  ${entry.status}  overflow=${overflow}  ${entry.title}`);
      } catch (error) {
        failures.push(`${state.id} ${device} ${scheme}: ${error.message.split('\n')[0]}`);
      }
      await context.close();
    }
  }
}
await browser.close();
await writeFile(path.join(out, 'shots.json'), `${JSON.stringify({ base, ids, shots: log, failures }, null, 2)}\n`);
if (failures.length) {
  console.error('\nProblems:\n  ' + failures.join('\n  '));
  process.exitCode = 1;
}

/** Scrolls so the n-th result mentioning `text` is near the top: the "reading position" of the paged state. */
async function scrollToText(tab, text, n) {
  const visible = tab.locator(':is(table tbody tr, .mobile-results article, article.result):visible').filter({ hasText: text });
  const row = visible.nth(Math.min(n, (await visible.count()) - 1));
  await row.scrollIntoViewIfNeeded();
  await tab.evaluate(() => window.scrollBy(0, -120));
}

/** Holds the next client-side navigation's data request, then changes the sort, to capture the pending state. */
async function holdNavigation(tab) {
  await tab.route((url) => url.pathname.endsWith('__data.json'), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 20_000));
    await route.continue().catch(() => {});
  });
  const sort = tab.locator('select[name="sort"]:visible').first();
  await sort.selectOption('enrolled');
  await tab.waitForTimeout(600);
}

async function lookupIds() {
  const search = async (query, extra = '') => (await getJson(`${api}/api/courses/search?q=${encodeURIComponent(query)}${extra}`))?.courses ?? [];
  const linear = await search('線性代數', '&school=nthu&term=115-1');
  const calculus = await search('微積分', '&school=nthu&term=115-1');
  const ml = await search('機器學習導論', '&school=nycu&term=115-1');
  const ntnu = await search('線性代數', '&school=ntnu&term=115-1');
  const long = await search('人工智慧與社會', '&school=nthu&term=115-1');
  const oldLinear = await search('線性代數', '&school=nthu&term=113-1');
  if (!linear.length || !calculus.length || !long.length) throw new Error(`Synthetic catalog missing at ${api}; run scripts/ui-shortlist-fixtures.mjs and import it.`);
  const compare = [linear[0], linear[1], ntnu[0] ?? calculus[0], ml[0] ?? calculus[1]].filter(Boolean).map((row) => row.id);
  // The signed-out list: the compared four, a long-title course and an older-term section.
  const localList = [...compare, long[0].id, oldLinear[0]?.id].filter(Boolean).join('.');
  return { linear: linear[0].id, linearTeacher: linear[0].instructors[0], long: long[0].id, compare: compare.join('.'), localList };
}

/** The same six items saved to the account, so signed-in screens match the signed-out ones. */
async function prepareAccount() {
  if (!session) return;
  const headers = { cookie: `uc_session=${session}` };
  for (const id of ids.localList.split('.')) {
    await fetch(`${api}/api/me/saved/${id}`, { method: 'PUT', headers }).catch(() => undefined);
  }
}

async function signIn() {
  for (const route of ['register', 'login']) {
    const body = route === 'register' ? ACCOUNT : { username: ACCOUNT.username, password: ACCOUNT.password };
    const response = await fetch(`${api}/api/auth/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) continue;
    for (const header of response.headers.getSetCookie()) {
      const match = /^uc_session=([^;]+)/.exec(header);
      if (match) return match[1];
    }
  }
  return null;
}

async function getJson(url) {
  const response = await fetch(url);
  return response.ok ? response.json() : null;
}
