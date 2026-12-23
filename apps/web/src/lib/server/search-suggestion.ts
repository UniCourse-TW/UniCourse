import type { School } from '@unicourse/api-client';
import { courseDays } from '../overview-paths';

// Exact, standalone terms only. These labels propose a link on a miss and never
// participate in catalog matching, scoring, or the original search request.
const courseNames = new Map([
  ['線代', '線性代數'], ['資結', '資料結構'], ['普心', '普通心理學'],
  ['資工', '資訊工程'], ['經原', '經濟學原理'], ['微積', '微積分'], ['普物', '普通物理'], ['普化', '普通化學']
]);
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

export function searchSuggestions(query: string, school: string, schools: School[], day?: number, credits?: number, instructor?: string) {
  const proposal = (query: string, label: string, schoolName = '', slug = school, weekday = day, units = credits, teacher = instructor) =>
    ({ query, label, school: slug, schoolName, day: weekday, credits: units, instructor: teacher });
  const code = /^([a-z]{1,10})[\s-]+(\d{2,12})$/i.exec(query);
  if (code) return [proposal(code[1].toUpperCase() + code[2], '試試連寫課號')];

  const words = query.replace(/\s+(?=[（(][一二三四五六七八九十][）)]$)/u, '').split(/\s+/);
  if (words.length === 1) return titleVariants(query).map((title) => proposal(title, '試試完整名稱'));

  const tokens = words.map(normalize);
  const matches = schools.flatMap(({ slug, name }) => {
    const full = normalize(name);
    const names = [slug, full, full.replace(/^國立/, ''), ...(schoolAliases.get(slug) ?? [])];
    return tokens.flatMap((word, index) => names.includes(word) ? [{ slug, name, index }] : []);
  });
  // Never override explicit filters or guess between multiple schools or weekdays.
  const match = matches[0];
  if (matches.length > 1 || (match && school && school !== match.slug)) return [];
  const days = words.filter((word) => courseDays.includes(word));
  const weekday = days.length ? courseDays.indexOf(days[0]) + 1 : day;
  if (days.length > 1 || (day !== undefined && day !== weekday)) return [];
  const creditWords = words.filter((word) => /^\d+(?:\.\d+)?學分$/u.test(word));
  const units = creditWords.length ? Number(creditWords[0].slice(0, -2)) : credits;
  if (creditWords.length > 1 || (credits !== undefined && credits !== units)) return [];
  if (match || days.length || creditWords.length) {
    const title = words.filter((word, i) => i !== match?.index && word !== days[0] && word !== creditWords[0]).join(' ');
    if (!title) return [];
    const label = creditWords.length ? '依課名與條件查詢' : match && days.length ? '分開搜尋課名、學校與星期' : match ? '分開搜尋課名與學校' : '把星期設為上課日';
    const expanded = courseNames.get(title);
    const names = expanded ? [expanded] : [title, ...titleVariants(title)];
    return names.map((name) => proposal(name, label, match?.name, match?.slug, weekday, units));
  }

  // Limit extra count queries to two keywords. Keep the user's full input until they choose a link.
  if (words.length !== 2) return [];
  const keywords = [...new Set(words)].filter((word) => word.length >= 2);
  // Try each order, but only offer an intersection if the catalog confirms the full instructor name.
  const pairs = !instructor && keywords.length === 2 ? keywords.map((word, index) =>
    proposal(courseNames.get(word) ?? word, '同時符合關鍵字與教師', '', school, day, credits, keywords[1 - index])) : [];
  return [...pairs, ...keywords.map((word) => proposal(word, '分開查詢關鍵字'))];
}
