import { scheduleLines } from './schedule';
import type { Offering } from '@unicourse/api-client';

/**
 * The last section summaries this browser read successfully, so a catalog outage still shows what the
 * student had found (and the school's own page, which does not depend on UniCourse). Per browser, in
 * localStorage; nothing here is sent anywhere. Every access tolerates storage being unavailable.
 */
export interface CachedOffering {
  id: string;
  title: string;
  schoolName: string;
  term: string;
  classCode: string | null;
  instructors: string[];
  schedule: string[];
  sourceUrl: string | null;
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

type Source = Pick<Offering, 'id' | 'title' | 'schoolName' | 'term' | 'classCode' | 'instructors' | 'schedule' | 'scheduleText' | 'sourceUrl'>;

export function summarize(offering: Source): CachedOffering {
  return {
    id: String(offering.id), title: offering.title, schoolName: offering.schoolName, term: offering.term,
    classCode: offering.classCode ?? null, instructors: offering.instructors, schedule: scheduleLines(offering),
    sourceUrl: offering.sourceUrl && /^https?:\/\//i.test(offering.sourceUrl) ? offering.sourceUrl : null
  };
}

export function remember(key: string, label: string, offerings: Source[]) {
  try {
    const list: CachedList = { savedAt: new Date().toISOString(), label, items: offerings.slice(0, MAX_ITEMS).map(summarize) };
    localStorage.setItem(PREFIX + key, JSON.stringify(list));
  } catch {
    // Storage full or blocked: the cache is a convenience only.
  }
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

/** 「12/10 14:05」 in Taipei time. */
export function savedAtLabel(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}
