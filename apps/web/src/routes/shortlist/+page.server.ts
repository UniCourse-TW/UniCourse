import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { UNAVAILABLE } from '$lib/community-messages';
import { safeNext } from '$lib/community-paths';
import { catalog } from '$lib/server/catalog';
import { field } from '$lib/server/community-forms';
import { COMPARE_LIMIT, SHORTLIST_LIMIT, loadShortlist, parseIds, readLocal, writeLocal } from '$lib/server/shortlist';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch, parent, url }) => {
  const { shortlist } = await parent();
  const read = async (ids: string[]) => {
    const result = await catalog(fetch).GET('/api/compare', { params: { query: { ids: ids.join(',') } } }).catch(() => null);
    return result?.data ?? null;
  };
  // The browser list waiting to be merged is described from the public catalog alone. Not knowing its titles
  // never hides the account's own list.
  const waiting = shortlist.unavailable ? [] : shortlist.pendingLocal;
  const [listed, unmerged] = await Promise.all([
    shortlist.ids.length ? read(shortlist.ids) : null,
    waiting.length ? read(waiting) : null
  ]);
  const pending = unmerged?.items.map(({ offering: { id, title, schoolName, term, classCode } }) => ({ id, title, schoolName, term, classCode })) ?? null;
  if (!listed) return { items: [], clashes: [], pending, listError: shortlist.ids.length > 0 };
  // Time clashes are decided by the Rust comparison (same school and term only); the page just shows them.
  const clashes = listed.notes.filter((note) => note.kind === 'schedule_overlap');
  // An explicit return from comparison may have no overlap with this browser's saved sections.
  const pick = url.searchParams.get('pick');
  const compared = pick === null ? null : parseIds(pick, COMPARE_LIMIT).filter((id) => shortlist.ids.includes(id));
  return { items: listed.items, clashes, compared, pending, listError: false };
};

type Action = 'add' | 'remove' | 'import' | 'discard';

/**
 * Without JavaScript the form posts here and returns to the page it came from; enhanced forms (which
 * send `x-sveltekit-action`) stay on their page and get the result instead.
 */
function finish(event: RequestEvent, form: FormData, data: { action: Action; id?: string; count: number; added?: number }) {
  const returnTo = field(form, 'returnTo');
  if (returnTo && event.request.headers.get('x-sveltekit-action') !== 'true') redirect(303, safeNext(returnTo, '/shortlist'));
  return data;
}

function failure(status: number, action: Action, message: string, id?: string) {
  return fail(status, { action, id, message });
}

export const actions = {
  add: async (event) => {
    const form = await event.request.formData();
    const [id] = parseIds(field(form, 'id'), 1);
    if (!id) return failure(400, 'add', '找不到這個班次。');
    const client = catalog(event.fetch);
    if (event.locals.user) {
      const result = await client.PUT('/api/me/saved/{offeringId}', { params: { path: { offeringId: id } } }).catch(() => null);
      if (!result) return failure(503, 'add', UNAVAILABLE, id);
      if (result.response.status === 404) return failure(404, 'add', '找不到這個班次，可能已被移除。', id);
      if (result.response.status === 409) return failure(409, 'add', `候選清單最多 ${SHORTLIST_LIMIT} 班，請先移除不需要的班次。`, id);
      if (result.response.status === 401) return failure(401, 'add', '登入已過期，請重新登入後再加入。', id);
      if (!result.data) return failure(503, 'add', UNAVAILABLE, id);
      const shortlist = await loadShortlist(event);
      return finish(event, form, { action: 'add', id, count: shortlist.ids.length });
    }
    const local = readLocal(event.cookies);
    if (!local.includes(id)) {
      if (local.length >= SHORTLIST_LIMIT) return failure(409, 'add', `候選清單最多 ${SHORTLIST_LIMIT} 班，請先移除不需要的班次。`, id);
      // The browser list only keeps IDs, so check that this one names an offering. While the catalog is
      // unreachable (a section added from the copy kept during an outage) the ID is kept unchecked: lists show
      // an unknown ID as 「找不到」 once the catalog answers, so nothing wrong is ever displayed as real.
      const exists = await client.GET('/api/courses/{id}', { params: { path: { id } } }).catch(() => null);
      const reachable = exists !== null && exists.response.status < 500;
      if (reachable && !exists.data) return failure(404, 'add', '找不到這個班次，可能已被移除。', id);
      local.unshift(id);
      writeLocal(event, local);
    }
    return finish(event, form, { action: 'add', id, count: local.length });
  },

  remove: async (event) => {
    const form = await event.request.formData();
    const [id] = parseIds(field(form, 'id'), 1);
    if (!id) return failure(400, 'remove', '找不到這個班次。');
    if (event.locals.user) {
      const result = await catalog(event.fetch)
        .DELETE('/api/me/saved/{offeringId}', { params: { path: { offeringId: id } } })
        .catch(() => null);
      if (!result) return failure(503, 'remove', UNAVAILABLE, id);
      if (result.response.status === 401) return failure(401, 'remove', '登入已過期，請重新登入。', id);
      if (!result.response.ok) return failure(503, 'remove', UNAVAILABLE, id);
      const shortlist = await loadShortlist(event);
      return finish(event, form, { action: 'remove', id, count: shortlist.ids.length });
    }
    const local = readLocal(event.cookies).filter((saved) => saved !== id);
    writeLocal(event, local);
    return finish(event, form, { action: 'remove', id, count: local.length });
  },

  /** A different tab may have changed the account or the browser list since this panel was shown. */
  import: async (event) => {
    const form = await event.request.formData();
    if (!event.locals.user) return failure(401, 'import', '請先登入，才能把清單存到帳號。');
    if (field(form, 'account') !== event.locals.user.username) {
      return failure(409, 'import', '登入帳號已變更，沒有匯入。請重新整理並確認帳號。');
    }
    const local = readLocal(event.cookies);
    const confirmed = parseIds(field(form, 'ids'));
    const importing = local.filter((id) => confirmed.includes(id));
    if (!importing.length || importing.length !== confirmed.length) {
      return failure(409, 'import', '瀏覽器清單已變更，沒有匯入。請重新核對班次。');
    }
    const result = await catalog(event.fetch)
      .POST('/api/me/saved', { body: { offeringIds: importing.reverse() } })
      .catch(() => null);
    if (result?.response.status === 401) return failure(401, 'import', '登入已過期，請重新登入後再試。');
    if (!result?.data) return failure(503, 'import', UNAVAILABLE);
    const saved = new Set(result.data.items.map((item) => item.offeringId));
    writeLocal(event, local.filter((id) => !confirmed.includes(id) || !saved.has(id)));
    if (result.data.overLimit > 0) {
      return fail(409, {
        action: 'import' as const, id: undefined,
        message: `帳號清單已滿（最多 ${SHORTLIST_LIMIT} 班），加入了 ${result.data.added} 班，另外 ${result.data.overLimit} 班沒有加入，仍留在這個瀏覽器；移出一些班次後可以再存一次。`
      });
    }
    if (result.data.unknown) {
      return failure(409, 'import', `已加入 ${result.data.added} 班。另有 ${result.data.unknown} 班找不到資料，仍留在這個瀏覽器。`);
    }
    return finish(event, form, { action: 'import', count: result.data.items.length, added: result.data.added });
  },

  /**
   * Forgets the browser sections the reader confirmed (`ids`), without touching the account. Sections saved
   * here since that page was shown stay, and once signed out this is the visitor's only list, so it is kept.
   */
  discard: async (event) => {
    const form = await event.request.formData();
    if (!event.locals.user) return failure(401, 'discard', '無法確認登入狀態，清單沒有清除。請重新登入後再試。');
    const confirmed = parseIds(field(form, 'ids'));
    if (!confirmed.length) return failure(400, 'discard', '清單沒有清除，請先確認要清除的班次。');
    const left = readLocal(event.cookies).filter((id) => !confirmed.includes(id));
    writeLocal(event, left);
    return finish(event, form, { action: 'discard', count: left.length });
  }
} satisfies Actions;
