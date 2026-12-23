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

export function searchSuggestions(query: string, school: string, schools: School[], day?: number) {
  const proposal = (query: string, label: string, schoolName = '', slug = school, weekday = day) =>
    ({ query, label, school: slug, schoolName, day: weekday });
  const code = /^([a-z]{1,10})[\s-]+(\d{2,12})$/i.exec(query);
  if (code) return [proposal(code[1].toUpperCase() + code[2], '試試連寫課號')];

  const words = query.split(/\s+/);
  if (words.length === 1) {
    const expanded = courseNames.get(query);
    return expanded ? [proposal(expanded, '試試完整名稱')] : [];
  }

  const tokens = words.map(normalize);
  const matches = schools.flatMap(({ slug, name }) => {
    const full = normalize(name);
    const names = [slug, full, full.replace(/^國立/, ''), ...(schoolAliases.get(slug) ?? [])];
    return tokens.flatMap((word, index) => names.includes(word) ? [{ slug, name, index }] : []);
  });
  // Don't guess between two schools or override an explicit school filter.
  if (matches.length > 1 || (matches.length && school && school !== matches[0].slug)) return [];
  if (matches.length) {
    const { slug, name, index } = matches[0];
    const title = words.filter((_, i) => i !== index).join(' ');
    return [proposal(courseNames.get(title) ?? title, '分開搜尋課名與學校', name, slug)];
  }

  // Limit extra count queries to two keywords. Keep the user's full input until they choose a link.
  if (words.length !== 2) return [];
  const at = words.findIndex((word) => courseDays.includes(word));
  if (at >= 0) {
    const weekday = courseDays.indexOf(words[at]) + 1;
    const title = words[1 - at];
    if (courseDays.includes(title) || (day !== undefined && day !== weekday)) return [];
    return [proposal(courseNames.get(title) ?? title, '把星期設為上課日', '', school, weekday)];
  }
  return [...new Set(words)].filter((word) => word.length >= 2).map((word) => proposal(word, '分開查詢關鍵字'));
}
