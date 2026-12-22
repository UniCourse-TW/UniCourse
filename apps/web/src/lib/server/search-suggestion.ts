import type { School } from '@unicourse/api-client';

// Exact, standalone terms only. These labels propose a link on a miss and never
// participate in catalog matching, scoring, or the original search request.
const courseNames = new Map([
  ['線代', '線性代數'], ['資結', '資料結構'], ['普心', '普通心理學'],
  ['微積', '微積分'], ['普物', '普通物理'], ['普化', '普通化學']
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

export function searchSuggestion(query: string, school: string, schools: School[]) {
  const words = query.split(/\s+/);
  if (words.length === 1) {
    const expanded = courseNames.get(query);
    return expanded ? { query: expanded, school, schoolName: '' } : null;
  }

  const tokens = words.map(normalize);
  const matches = schools.flatMap(({ slug, name }) => {
    const names = [slug, normalize(name), ...(schoolAliases.get(slug) ?? [])];
    return tokens.flatMap((word, index) => names.includes(word) ? [{ slug, name, index }] : []);
  });
  // Don't guess between two schools or override an explicit school filter.
  if (matches.length !== 1 || (school && school !== matches[0].slug)) return null;
  const { slug, name, index } = matches[0];
  const title = words.filter((_, i) => i !== index).join(' ');
  return { query: courseNames.get(title) ?? title, school: slug, schoolName: name };
}
