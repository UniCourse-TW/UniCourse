import { readableScheduleLines } from './schedule';
import type { Offering } from '@unicourse/api-client';

/**
 * The last section summaries this browser read successfully, so a catalog outage still shows what the
 * student had found (and the school's own page, which does not depend on UniCourse). Per browser, in
 * localStorage; nothing here is sent anywhere. Every access tolerates storage being unavailable.
 */
export interface CachedOffering {
  id: string;
  title: string;
  courseCode: string;
  schoolName: string;
  term: string;
  classCode: string | null;
  instructors: string[];
  /** Already formatted for reading (「週三 第 3、4 節 · 綜合教學大樓 R312」); shown as is, never decoded again. */
  schedule: string[];
  sourceUrl: string | null;
  /** School code, absent in copies saved before it was kept. */
  school?: string;
  /** Synthetic sample section, so the outage copy keeps its 示範 badge. */
  isDemo?: boolean;
}

export interface CachedList {
  /** ISO time the list was read. */
  savedAt: string;
  /** What the list was, e.g. the search's query string. */
  label: string;
  items: CachedOffering[];
}

const PREFIX = 'uc:offline:';
const MAX_ITEMS = 60;

type Source = Pick<Offering, 'id' | 'title' | 'courseCode' | 'schoolName' | 'term' | 'classCode' | 'instructors' | 'schedule' | 'scheduleText' | 'sourceUrl' | 'school' | 'isDemo'>;

export function summarize(offering: Source): CachedOffering {
  return {
    id: String(offering.id), title: offering.title, courseCode: offering.courseCode, schoolName: offering.schoolName, term: offering.term,
    classCode: offering.classCode ?? null, instructors: offering.instructors, schedule: readableScheduleLines(offering),
    sourceUrl: offering.sourceUrl && /^https?:\/\//i.test(offering.sourceUrl) ? offering.sourceUrl : null,
    school: offering.school, isDemo: offering.isDemo
  };
}

const KNOWN = 'known';
const MAX_KNOWN = 300;

/** Per-URL search copies kept besides 'search:last' (oldest dropped first), so storage stays bounded. */
const MAX_SEARCHES = 8;
const SEARCH_INDEX = PREFIX + 'search-index';

function searchKeys(): string[] {
  try {
    const keys = JSON.parse(localStorage.getItem(SEARCH_INDEX) ?? '[]');
    return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

/** Reuse the latest cached search, optionally restricted to this browser’s local candidates.
 *  Only the search parameters are restored, never an arbitrary URL or fragment. */
export function recentSearch(ids?: string[]) {
  for (const key of searchKeys()) {
    if (!key.startsWith('search:?')) continue;
    const list = recall(key);
    if (!list?.items.length) continue;
    const anchor = ids?.find((id) => list.items.some((item) => item?.id === id));
    if (ids && !anchor) continue;
    const params = new URLSearchParams(key.slice('search:'.length));
    return { href: `/?${params}`, query: params.get('q') ?? '', page: Number(params.get('page')) || 1, anchor, scrollY: 0, savedAt: list.savedAt };
  }
  return null;
}

/** Drops per-URL search copies beyond `keep` (newest first), including ones written before the index existed. */
function pruneSearches(current: string | null, keep: number) {
  const indexed = searchKeys().filter((key) => key !== current);
  const listed = Object.keys(localStorage).filter((key) => key.startsWith(PREFIX + 'search:') && key !== PREFIX + 'search:last')
    .map((key) => key.slice(PREFIX.length)).filter((key) => key !== current && !indexed.includes(key));
  const order = current ? [current, ...indexed, ...listed] : [...indexed, ...listed];
  for (const key of order.slice(keep)) localStorage.removeItem(PREFIX + key);
  localStorage.setItem(SEARCH_INDEX, JSON.stringify(order.slice(0, keep)));
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {
    // Quota reached: free the per-URL search copies (the shortlist copy matters more), then retry once.
    pruneSearches(null, 0);
    localStorage.setItem(PREFIX + key, value);
  }
}

export function remember(key: string, label: string, offerings: Source[]) {
  try {
    const savedAt = new Date().toISOString();
    const items = offerings.slice(0, MAX_ITEMS).map(summarize);
    const perUrl = key.startsWith('search:') && key !== 'search:last';
    if (perUrl) pruneSearches(key, MAX_SEARCHES);
    store(key, JSON.stringify({ savedAt, label, items } satisfies CachedList));
    // Every section seen recently, newest first, so an outage can still search what this browser has read.
    const previous = recall(KNOWN)?.items ?? [];
    const fresh = new Set(items.map((item) => item.id));
    const merged = [...items, ...previous.filter((item) => !fresh.has(item.id))].slice(0, MAX_KNOWN);
    store(KNOWN, JSON.stringify({ savedAt, label: '', items: merged } satisfies CachedList));
  } catch {
    // Storage full or blocked: the cache is a convenience only.
  }
}

/** Sections this browser has read whose title, 課號, school, term or teacher contains every word of `query`. */
export function searchKnown(query: string): CachedList | null {
  const known = recall(KNOWN);
  if (!known) return null;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const items = known.items.filter((item) => {
    const text = [item.title, item.courseCode ?? '', item.schoolName, item.term, ...item.instructors].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
  return { ...known, items };
}

export function recall(key: string): CachedList | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const list = JSON.parse(raw) as CachedList;
    return Array.isArray(list?.items) && typeof list.savedAt === 'string' ? list : null;
  } catch {
    return null;
  }
}

/** Recover only the requested public summaries, in link order. The merged 'known' index
 * has neither per-section dates nor a way to distinguish searches from another shortlist. */
export function recallSections(ids: string[], savedIds: string[]) {
  const keys = ['search:last', ...searchKeys().filter((key) => key.startsWith('search:?')).slice(0, MAX_SEARCHES)];
  if (ids.some((id) => savedIds.includes(id))) keys.push('shortlist');
  const found = new Map<string, CachedOffering>();
  const savedAt = new Map<string, string>();
  for (const key of keys) {
    const list = recall(key);
    if (!list || !Number.isFinite(Date.parse(list.savedAt))) continue;
    for (const item of list.items) {
      if (!ids.includes(item?.id) || (key === 'shortlist' && !savedIds.includes(item.id))) continue;
      const previous = savedAt.get(item.id);
      if (previous && Date.parse(previous) >= Date.parse(list.savedAt)) continue;
      if (![item.title, item.schoolName, item.term, item.courseCode].every((value) => typeof value === 'string')
        || !Array.isArray(item.instructors) || !item.instructors.every((name) => typeof name === 'string')
        || !Array.isArray(item.schedule) || !item.schedule.every((line) => typeof line === 'string')) continue;
      found.set(item.id, item);
      savedAt.set(item.id, list.savedAt);
    }
  }
  const items = ids.flatMap((id) => found.get(id) ?? []);
  return items.length ? { ids, items, savedAt } : null;
}

/** 「12/10 14:05」 in Taipei time. */
export function savedAtLabel(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}
