/**
 * Where the reader left the search results: the full search URL (conditions and page), the scroll
 * position and the result they opened. Kept for this tab only (sessionStorage), so「回到搜尋結果」 on a
 * course or comparison page returns to the same place even after a detour through other pages.
 */
export interface LastSearch {
  /** `/` plus the search's query string. */
  href: string;
  /** The keyword, or '' for a filter-only search. */
  query: string;
  page: number;
  scope?: string;
  savedAt?: string;
  scrollY: number;
  /** Offering ID of the result that was opened, if any. */
  anchor?: string;
  /** The teacher link within that section, when the reader followed one. */
  instructorPath?: string;
}

const KEY = 'uc:last-search';
const RESTORE = 'uc:restore-search';

function storage() {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function rememberSearch(entry: LastSearch) {
  try {
    storage()?.setItem(KEY, JSON.stringify({ savedAt: new Date().toISOString(), ...entry }));
  } catch {
    // Storage full or blocked: the link simply does not appear.
  }
}

export function lastSearch(): LastSearch | null {
  try {
    const raw = storage()?.getItem(KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as LastSearch;
    return typeof value.href === 'string' && value.href.startsWith('/?') ? value : null;
  } catch {
    return null;
  }
}

/** Marks that the next search page load should restore the remembered position. */
export function requestRestore() {
  try {
    storage()?.setItem(RESTORE, '1');
  } catch {
    // Without storage the search opens at the top, which is still correct.
  }
}

/** The remembered position, once, if a restore was requested for this exact search URL. */
export function takeRestore(href: string): LastSearch | null {
  const store = storage();
  try {
    if (store?.getItem(RESTORE) !== '1') return null;
    store.removeItem(RESTORE);
  } catch {
    return null;
  }
  const last = lastSearch();
  return last && last.href === href ? last : null;
}

/** 「線性代數」第 2 頁 */
export function searchLabel(last: Pick<LastSearch, 'query' | 'page' | 'scope'>) {
  const what = last.query ? `「${last.query}」` : '篩選結果';
  const label = last.page > 1 ? `${what}第 ${last.page} 頁` : what;
  return last.scope ? `${label}・${last.scope}` : label;
}
