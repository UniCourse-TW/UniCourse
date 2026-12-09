import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { catalog } from './catalog';

/**
 * The signed-out shortlist lives in this browser only: a cookie of offering IDs, newest first, so the
 * server can render the list and every 「加入候選」 button without JavaScript. Signed-in lists live in the
 * account (`/api/me/saved`); a browser list is only merged into it when the user asks.
 */
export const LOCAL_COOKIE = 'uc_shortlist';
export const SHORTLIST_LIMIT = 50;
/** Offerings shown side by side. */
export const COMPARE_LIMIT = 4;

const idPattern = /^\d{1,18}$/;

/** Valid, distinct offering IDs from a `.`/`,`-separated value, in order, capped at `limit`. */
export function parseIds(raw: string | null | undefined, limit = SHORTLIST_LIMIT) {
  const ids: string[] = [];
  for (const part of (raw ?? '').split(/[.,]/)) {
    const id = part.trim().replace(/^0+(?=\d)/, '');
    if (idPattern.test(id) && !ids.includes(id)) ids.push(id);
    if (ids.length >= limit) break;
  }
  return ids;
}

export function readLocal(cookies: Cookies) {
  return parseIds(cookies.get(LOCAL_COOKIE));
}

export function writeLocal(event: Pick<RequestEvent, 'cookies' | 'url'>, ids: string[]) {
  if (!ids.length) {
    event.cookies.delete(LOCAL_COOKIE, { path: '/' });
    return;
  }
  event.cookies.set(LOCAL_COOKIE, ids.slice(0, SHORTLIST_LIMIT).join('.'), {
    path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: true, secure: event.url.protocol === 'https:'
  });
}

export interface ShortlistState {
  /** Where the list is kept. */
  source: 'account' | 'local';
  /** Offering IDs, newest first. */
  ids: string[];
  limit: number;
  /** Signed in, with a browser list not yet merged into the account. */
  pendingLocal: string[];
  /** The account list could not be read (API down); `ids` is empty, not "nothing saved". */
  unavailable: boolean;
}

/** The visitor's shortlist: the account's when signed in, otherwise this browser's. */
export async function loadShortlist(event: Pick<RequestEvent, 'cookies' | 'fetch' | 'locals'>): Promise<ShortlistState> {
  const local = readLocal(event.cookies);
  if (!event.locals.user) return { source: 'local', ids: local, limit: SHORTLIST_LIMIT, pendingLocal: [], unavailable: false };
  try {
    const result = await catalog(event.fetch).GET('/api/me/saved');
    if (!result.data) throw new Error(String(result.response.status));
    const ids = result.data.items.map((item) => item.offeringId);
    return { source: 'account', ids, limit: result.data.limit, pendingLocal: local.filter((id) => !ids.includes(id)), unavailable: false };
  } catch {
    return { source: 'account', ids: [], limit: SHORTLIST_LIMIT, pendingLocal: local, unavailable: true };
  }
}
