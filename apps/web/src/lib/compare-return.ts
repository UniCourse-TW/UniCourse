/**
 * The way back from a course or instructor page to the comparison it was opened from. The link carries only
 * offering IDs and one flag, never a URL, and the address is rebuilt here, so it can only lead to this
 * site's comparison page. It works without JavaScript and survives filters, reloads and new tabs.
 */
export interface CompareOrigin {
  /** The compared offerings, in column order. */
  ids: string[];
  /** 「只看差異」 was on. */
  differences: boolean;
  /** The offering whose link was opened. */
  at: string;
}

const LIMIT = 4;
const idPattern = /^\d{1,18}$/;

export function compareHref(ids: readonly string[], differences = false) {
  return `/shortlist/compare?ids=${ids.join('.')}${differences ? '&diff=1' : ''}`;
}

/** Query fields for a course or instructor link; also the hidden fields that keep them through its filters. */
export function compareFields({ ids, differences, at }: CompareOrigin): Record<string, string> {
  return { compare: ids.join('.'), at, ...(differences ? { diff: '1' } : {}) };
}

/** `null` unless the fields name 2–4 distinct offerings, one of which is `at`. */
export function readCompareOrigin(params: URLSearchParams): CompareOrigin | null {
  const ids = (params.get('compare') ?? '').split('.');
  const at = params.get('at') ?? '';
  if (ids.length < 2 || ids.length > LIMIT || new Set(ids).size !== ids.length) return null;
  if (!ids.every((id) => idPattern.test(id)) || !ids.includes(at)) return null;
  return { ids, differences: params.get('diff') === '1', at };
}

export const teacherAnchor = (id: string, wide = false) => `${wide ? 'wide-' : ''}teacher-${id}`;
export const courseAnchor = (id: string, wide = false) => `${wide ? 'wide-' : ''}course-${id}`;

export function compareReturnHref({ ids, differences, at }: CompareOrigin, target: 'teacher' | 'wide-teacher' | 'course' | 'wide-course' | 'key' = 'teacher') {
  return `${compareHref(ids, differences)}#${target}-${at}`;
}

/** The offering named by a return link's fragment. */
export function returnedTo(hash: string) {
  const match = /^#(?:wide-)?(teacher|course|key)-(\d{1,18})$/.exec(hash);
  return match ? { target: match[1], id: match[2] } : null;
}

const KEY = 'uc:compare-position';

/** Where on the screen the link was, for this tab. Without it the link is centred on return. */
export function rememberPosition(at: string, top: number) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ at, top }));
  } catch {
    // Storage blocked: the fragment still identifies the original link.
  }
}

const FOLDS = 'uc:compare-folds';

/** Which parts of one comparison were open, for this tab: the way back shows what the reader had opened. */
export function rememberFolds(view: string, open: boolean[]) {
  try {
    sessionStorage.setItem(FOLDS, JSON.stringify({ view, open }));
  } catch {
    // Storage blocked: the parts start folded again.
  }
}

export function savedFolds(view: string): boolean[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(FOLDS) ?? 'null') as { view?: unknown; open?: unknown } | null;
    return value?.view === view && Array.isArray(value.open) ? value.open.map(Boolean) : [];
  } catch {
    return [];
  }
}

export function savedPosition(at: string): number | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { at?: unknown; top?: unknown } | null;
    return value?.at === at && typeof value.top === 'number' ? value.top : null;
  } catch {
    return null;
  }
}
