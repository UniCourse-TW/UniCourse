import type { School } from '@unicourse/api-client';
import { courseDays, overviewSearchHref, type OverviewSearchFilters } from '../overview-paths';

// Exact, standalone terms only, each with one reading. They are tried after the original words missed, and never
// participate in catalog matching, scoring, or the original search request.
const courseNames = new Map([
  ['線代', '線性代數'], ['資結', '資料結構'], ['普心', '普通心理學'],
  ['資工', '資訊工程'], ['經原', '經濟學原理'], ['微積', '微積分'], ['普物', '普通物理'], ['普化', '普通化學']
]);
// Everyday words that also name a school. They may suggest it, but never choose it for the reader.
const everyday = new Set(['中央']);
const schoolAliases = new Map([
  ['nthu', ['清大', '清華']], ['ntnu', ['臺師大', '師大']],
  ['nycu', ['陽明交大', '交大']], ['ntu', ['臺大']],
  ['nccu', ['政大']], ['ncku', ['成大']], ['ncu', ['中央']],
  ['ntust', ['臺科大']], ['ntut', ['北科大']]
]);

function normalize(text: string) {
  return text.toLowerCase().replaceAll('台', '臺');
}

// Keep section numbers intact. A full-width or missing pair of parentheses
// can hide an otherwise exact course name, e.g. 微積分(一) or 微積分一.
function titleVariants(text: string) {
  const expanded = courseNames.get(text);
  if (expanded) return [expanded];
  const numbered = /^(.{2,}?)\s*(?:[（(]([一二三四五六七八九十])[）)]|([一二三四五六七八九十]))$/u.exec(text);
  if (!numbered) return [];
  const [, title, bracketed, bare] = numbered;
  const part = bracketed ?? bare;
  return [`${title}（${part}）`, `${title}(${part})`, title + part].filter((name) => name !== text);
}

const halfWidth = (text: string) => text.replace(/[Ａ-Ｚａ-ｚ０-９－]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/** Try only a spelling equivalent or the one name an abbreviation stands for, and only after the original query missed.
 * A different school, term, course name or section must remain an explicit choice. */
export function equivalentSpelling(query: string) {
  const name = courseNames.get(query);
  if (name) return name;
  const ascii = halfWidth(query);
  const code = /^([a-z]{1,10})\s*(\d{2,12})$/i.exec(ascii);
  if (code) return code[1] + code[2];
  // Prefer the compact full-width title, then its ASCII counterpart.
  if (/[（(][一二三四五六七八九十][）)]$/u.test(query)) {
    return titleVariants(query).find((variant) => /[）)]$/u.test(variant)) ?? query;
  }
  return query;
}

const readable = ['school', 'day', 'credits'] as const;

/** Which filters a reading adds to the ones the reader had set. */
export function addedFilters(reading: Pick<OverviewSearchFilters, 'school' | 'day' | 'credits'>, filters: OverviewSearchFilters) {
  return readable.filter((name) => (reading[name] ?? '') !== (filters[name] ?? ''));
}

/** The way back to the words as typed: only the filters they `added` are taken off again. `null` unless this search is
 *  what those words read as, since the address can be edited. */
export function askedHref(asked: string, added: string[], filters: OverviewSearchFilters, schools: School[]) {
  const reads = searchSuggestions(asked, '', schools).some((read) => read.complete && read.query === filters.query
    && readable.every((name) => !read[name] || read[name] === filters[name]));
  if (!reads) return null;
  const own = Object.fromEntries(readable.filter((name) => added.includes(name)).map((name) => [name, undefined]));
  return overviewSearchHref({ ...filters, ...own, query: asked }) + '&exact=1';
}

export function searchSuggestions(query: string, school: string, schools: School[], day?: number, credits?: number, instructor?: string) {
  // Keep the original input for suggestions that still require confirmation.
  const original = query;
  query = halfWidth(query);
  const proposal = (query: string, label: string, schoolName = '', slug = school, weekday = day, units = credits, teacher = instructor, classCode = '', complete = false) =>
    ({ query, label, school: slug, schoolName, day: weekday, credits: units, instructor: teacher, classCode, complete });
  const code = /^([a-z]{1,10})[\s-]+(\d{2,12})$/i.exec(query);
  if (code) return [proposal(code[1].toUpperCase() + code[2], '試試連寫課號')];

  const section = /^([a-z]{1,10}\d{2,12})[\s-]+([a-z]?\d{1,4})$/i.exec(query);
  if (section) return [proposal(section[1].toUpperCase(), '依課號查詢', '', school, day, credits, instructor, section[2])];

  const words = query.replace(/\s+(?=[（(][一二三四五六七八九十][）)]$)/u, '').split(/\s+/);
  if (words.length === 1) {
    if (query !== original) return [proposal(query, '試試半形關鍵字')];
    return titleVariants(query).map((title) => proposal(title, '試試完整名稱'));
  }

  const tokens = words.map(normalize);
  const matches = schools.flatMap(({ slug, name }) => {
    const full = normalize(name);
    const names = [slug, full, full.replace(/^國立/, ''), ...(schoolAliases.get(slug) ?? [])];
    return tokens.flatMap((word, index) => names.includes(word) ? [{ slug, name, index }] : []);
  });
  // A pair of distinct, unambiguous schools can be offered as two separate
  // searches. An explicit school or weekday filter always takes precedence.
  const match = matches[0];
  if (matches.length > 2 || matches.some((m) => school && school !== m.slug)) return [];
  if (matches.length === 2 && (matches[1].index === match.index || matches[1].slug === match.slug)) return [];
  const days = words.flatMap((word, index) => {
    const name = word.replace(/^(?:星期|禮拜|周)([一二三四五六日天])$/u, '週$1').replace(/^週天$/u, '週日');
    return courseDays.includes(name) ? [{ index, day: courseDays.indexOf(name) + 1 }] : [];
  });
  const weekday = days[0]?.day ?? day;
  if (days.length > 1 || (day !== undefined && day !== weekday)) return [];
  const creditWords = words.filter((word) => /^\d+(?:\.\d+)?學分$/u.test(word));
  const units = creditWords.length ? Number(creditWords[0].slice(0, -2)) : credits;
  if (creditWords.length > 1 || (credits !== undefined && credits !== units)) return [];
  if (match || days.length || creditWords.length) {
    const title = words.filter((word, i) => !matches.some((m) => m.index === i) && i !== days[0]?.index && word !== creditWords[0]).join(' ');
    if (!title) return [];
    if (matches.length === 2) {
      return matches.sort((a, b) => a.index - b.index)
        .map((m) => proposal(courseNames.get(title) ?? title, '分校查看符合的班次', m.name, m.slug, weekday, units));
    }
    const label = creditWords.length ? '依課名與條件查詢' : match && days.length ? '分開搜尋課名、學校與星期' : match ? '分開搜尋課名與學校' : '把星期設為上課日';
    const expanded = courseNames.get(title);
    const names = expanded ? [expanded] : [title, ...titleVariants(title)];
    // Every word has found its place, as a course name or as a filter: nothing was left out or guessed.
    return names.map((name) => proposal(name, label, match?.name, match?.slug, weekday, units, instructor, '', !match || !everyday.has(tokens[match.index])));
  }

  // Limit extra count queries to two keywords. Keep the user's full input until they choose a link.
  if (words.length !== 2) return [];
  const keywords = [...new Set(words)].filter((word) => word.length >= 2);
  // Try each order, but only offer an intersection if the catalog confirms the full instructor name.
  const pairs = !instructor && keywords.length === 2 ? keywords.map((word, index) =>
    proposal(courseNames.get(word) ?? word, '同時符合關鍵字與教師', '', school, day, credits, keywords[1 - index])) : [];
  return [...pairs, ...keywords.map((word) => proposal(word, '分開查詢關鍵字'))];
}

function editDistance(left: string, right: string) {
  const leftChars = Array.from(left.normalize('NFC').toLowerCase());
  const rightChars = Array.from(right.normalize('NFC').toLowerCase());
  if (Math.abs(leftChars.length - rightChars.length) > 2) return Infinity;
  let previous = Array.from({ length: rightChars.length + 1 }, (_, index) => index);
  for (const [index, char] of leftChars.entries()) {
    const next = [index + 1];
    for (const [offset, other] of rightChars.entries()) {
      next.push(Math.min(next[offset] + 1, previous[offset + 1] + 1, previous[offset] + Number(char !== other)));
    }
    previous = next;
  }
  return previous[rightChars.length];
}

/**
 * Catalog words close enough to be what was meant, nearest first. `elsewhere` counts the same query in wider scopes:
 * found in another term or school, its spelling is right and only the scope needs to change.
 */
export function nearMisses(query: string, candidates: Iterable<string>, elsewhere: (number | null)[], typed = query) {
  if (elsewhere.some((count) => count != null && count > 0)) return [];
  // A longer entry, counted as typed, may hold one more slip.
  const limit = Array.from(typed).length < 7 ? 1 : 2;
  return [...new Set(candidates)].map((text) => ({ text, distance: editDistance(query, text) }))
    .filter(({ distance }) => distance <= limit)
    .sort((left, right) => left.distance - right.distance).slice(0, 5).map(({ text }) => text);
}
