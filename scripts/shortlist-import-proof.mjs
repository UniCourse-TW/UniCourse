#!/usr/bin/env node
// End-to-end proof for importing a browser shortlist into a full (or nearly full) account, through the real
// SvelteKit form action (/shortlist?/import) and the Rust API with its 50-section limit.
//
//   node scripts/shortlist-import-proof.mjs --web http://127.0.0.1:5275 --api http://127.0.0.1:3103 --ids 64,65,...
//
// Needs a throwaway database with at least 56 synthetic offerings (`--ids`, comma-separated); the fixed UX
// fixtures only have 8, so they cannot reach the limit. Exits non-zero on the first failed expectation.

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, index, all) => {
  if (arg.startsWith('--')) pairs.push([arg.slice(2), all[index + 1]]);
  return pairs;
}, []));
const WEB = args.web;
const API = args.api;
const ids = String(args.ids ?? '').split(',').filter(Boolean);
if (!WEB || !API || ids.length < 56) throw new Error('usage: --web <origin> --api <origin> --ids <56+ offering ids>');

let failed = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed += 1;
}

async function register() {
  const username = `proof_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const response = await fetch(`${API}/api/auth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: 'correct horse battery' })
  });
  const token = /uc_session=([^;]+)/.exec(response.headers.get('set-cookie') ?? '')?.[1];
  if (response.status !== 201 || !token) throw new Error(`register failed: ${response.status}`);
  return token;
}

const api = (token, path, init = {}) => fetch(`${API}${path}`, { ...init, headers: { ...init.headers, cookie: `uc_session=${token}` } });

async function save(token, list) {
  for (const id of list) {
    const response = await api(token, `/api/me/saved/${id}`, { method: 'PUT' });
    if (!response.ok) throw new Error(`save ${id}: ${response.status}`);
  }
}

async function account(token) {
  const response = await api(token, '/api/me/saved');
  return ((await response.json()).items ?? []).map((item) => item.offeringId);
}

/** Posts the import form the way the enhanced page does; returns the action result and the new uc_shortlist. */
async function importList(token, local) {
  const form = new FormData();
  form.set('account', (await (await api(token, '/api/auth/me')).json()).username);
  form.set('ids', local.join('.'));
  const response = await fetch(`${WEB}/shortlist?/import`, {
    method: 'POST', body: form, redirect: 'manual',
    headers: {
      cookie: `uc_session=${token}; uc_shortlist=${local.join('.')}`,
      origin: WEB, accept: 'application/json', 'x-sveltekit-action': 'true'
    }
  });
  const setCookie = response.headers.getSetCookie().find((cookie) => cookie.startsWith('uc_shortlist=')) ?? null;
  // No Set-Cookie means the browser keeps what it sent; an empty value or Max-Age=0 deletes it.
  let after = local;
  if (setCookie) {
    const value = decodeURIComponent(/^uc_shortlist=([^;]*)/.exec(setCookie)[1]);
    after = /max-age=0/i.test(setCookie) || !value ? [] : value.split('.');
  }
  const result = await response.json();
  return { status: response.status, type: result.type, resultStatus: result.status, after };
}

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const duplicates = (list) => list.length - new Set(list).size;

// 1. Nearly full: 48 saved, browser holds one already-saved section plus four new ones -> two fit, two stay.
{
  const token = await register();
  const saved = ids.slice(0, 48);
  await save(token, saved);
  const local = [ids[0], ids[48], ids[49], ids[50], ids[51]];
  const first = await importList(token, local);
  const after = await account(token);
  check('nearly full: action reports the limit (409 failure)', first.type === 'failure' && first.resultStatus === 409, `${first.type} ${first.resultStatus}`);
  check('nearly full: account reaches exactly 50', after.length === 50, `${after.length}`);
  const added = local.filter((id) => after.includes(id) && !saved.includes(id));
  const left = local.filter((id) => !after.includes(id));
  check('nearly full: two new sections were added', added.length === 2, added.join(','));
  check('nearly full: the browser list keeps exactly the sections not imported', same(first.after, left) && left.length === 2, `cookie=${first.after.join('.')} expected=${left.join('.')}`);
  // Make room, then retry with the cookie the browser now holds.
  for (const id of saved.slice(1, 4)) await api(token, `/api/me/saved/${id}`, { method: 'DELETE' });
  const retry = await importList(token, first.after);
  const final = await account(token);
  check('retry after making room: action succeeds', retry.type === 'success', `${retry.type} ${retry.resultStatus ?? ''}`);
  check('retry: browser list is cleared', retry.after.length === 0, retry.after.join('.'));
  check('retry: every browser section is now in the account', local.every((id) => final.includes(id)), `${final.length} saved`);
  check('retry: no duplicates in the account', duplicates(final) === 0, `${final.length} saved`);
}

// 2. Completely full: 50 saved, browser holds two new sections -> none added, both stay.
{
  const token = await register();
  await save(token, ids.slice(0, 50));
  const local = [ids[52], ids[53]];
  const first = await importList(token, local);
  const after = await account(token);
  check('full: action reports the limit (409 failure)', first.type === 'failure' && first.resultStatus === 409, `${first.type} ${first.resultStatus}`);
  check('full: account unchanged at 50', after.length === 50 && !local.some((id) => after.includes(id)), `${after.length}`);
  check('full: the browser list keeps both sections', same(first.after, local), `cookie=${first.after.join('.')}`);
}

// 3. Room for everything: browser list imported and cleared (unchanged behaviour).
{
  const token = await register();
  await save(token, ids.slice(0, 10));
  const local = [ids[54], ids[55]];
  const first = await importList(token, local);
  const after = await account(token);
  check('room: action succeeds and both are added', first.type === 'success' && local.every((id) => after.includes(id)), `${first.type}`);
  check('room: browser list is cleared', first.after.length === 0, first.after.join('.'));
}

console.log(failed ? `\n${failed} expectation(s) failed` : '\nall expectations passed');
process.exit(failed ? 1 : 0);
