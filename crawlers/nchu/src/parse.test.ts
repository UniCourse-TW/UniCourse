import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Offering, TermNotPublishedError } from '@unicourse/crawler-kit';
import { parseDescription, parseList, parseSchedule, parseSyllabusOffering } from './parse.ts';
import { tidyOffering } from './tidy.ts';

const sample = (name: string) => readFileSync(new URL(`./samples/${name}`, import.meta.url), 'utf8');
const list = sample('list-115-1.html');

test('parses the bilingual list with published identities and instructor groups', () => {
  const offerings = parseList(list, '1151');
  assert.equal(Offering.array().parse(offerings).length, 5);
  const course = offerings.find((offering) => offering.sourceId === '5412');
  assert.ok(course);
  assert.equal(course.courseCode, '6906@1151');
  assert.equal(course.title, '循環經濟');
  assert.equal(course.titleEn, 'Circular Economy');
  assert.deepEqual(course.instructors.slice(0, 3), ['陳盈嵐', '顏佩翎', '黃姿碧']);
  assert.equal(course.instructors.length, 14);
  assert.equal(course.requirement, 'required');
  assert.equal(course.credits, 2);
  assert.equal(course.grade, '6');
  assert.equal(course.capacity, 69);
  assert.equal(course.enrolled, 68);
  assert.equal(course.language, '中文');
  assert.equal(course.syllabusUrl, course.sourceUrl);
  assert.equal(course.scheduleText, '167\nAC101');
  assert.deepEqual(course.schedule, [{ day: 1, periods: ['6', '7'], location: 'AC101' }]);
  assert.deepEqual(offerings.filter((row) => row.courseCode === '1078@1151').map((row) => row.sourceId), ['5717', '1474']);
});

test('omits enrollment when the published balance is missing or greater than capacity', () => {
  const enrolled = (balance: string) => parseList(list.replace('<td>1</td>', `<td>${balance}</td>`), '1151')[0].enrolled;
  assert.equal(enrolled('69'), 0);
  assert.equal(enrolled('70'), undefined);
  assert.equal(enrolled(''), undefined);
});

test('pairs multiple NCHU rooms without inventing schedule or grade for pending courses', () => {
  const offerings = parseList(list, '1151');
  const rooms = offerings.find((offering) => offering.sourceId === '2328');
  assert.deepEqual(rooms?.schedule, [
    { day: 1, periods: ['5', '6'], location: 'Y101' },
    { day: 1, periods: ['5', '6'], location: 'A318' }
  ]);
  const pending = offerings.find((offering) => offering.sourceId === '2047');
  assert.deepEqual(pending?.instructors, ['王雷']);
  assert.equal(pending?.scheduleText, '*\n*\n*');
  assert.equal(pending?.schedule, undefined);
  assert.equal(pending?.grade, undefined);
  assert.equal(pending?.credits, 0);
  // The menu only offers 1151, so 1142 is not published; an offered term that comes back unselected is an error.
  assert.throws(() => parseList(list, '1142'), (error) => error instanceof TermNotPublishedError && /shows 1151/.test(error.message));
  const offered = list.replace('</option></select>', '</option><option value="1142">1142</option></select>');
  assert.throws(() => parseList(offered, '1142'), (error) => !(error instanceof TermNotPublishedError) && /requested term/.test(String(error)));
});

test('understands compact periods, ranges, and parenthesized weekdays', () => {
  assert.deepEqual(parseSchedule(['1A-C', '(二)1,2'], ['T123', '*']), [
    { day: 1, periods: ['A', 'B', 'C'], location: 'T123' },
    { day: 2, periods: ['1', '2'] }
  ]);
});

test('parses the loose 105-1 markup and keeps the noon period M', () => {
  const offerings = Offering.array().parse(parseList(sample('list-105-1.html'), '1051'));
  assert.deepEqual(offerings.map((row) => row.courseCode), ['1970@1051', '1986@1051']);
  const [lecture, noon] = offerings;
  assert.equal(lecture.titleEn, 'Seminar on Entrepreneurs');
  assert.deepEqual(lecture.instructors, ['謝士滄', '王精文', '林谷合']);
  assert.equal(lecture.grade, undefined);
  assert.equal(lecture.enrolled, 290);
  assert.deepEqual(noon.schedule, [{ day: 2, periods: ['3', '4', 'M'], location: 'SC103' }]);
  assert.equal(noon.enrolled, 93);
  assert.equal(noon.notes, '節次M上課時間為12:00-13:00');
  assert.deepEqual(parseSchedule(['4-M'], []), []);
});

test('extracts the short description from the syllabus', () => {
  assert.match(parseDescription(sample('syllabus-5412.html')) ?? '', /^全球的永續性/);
});

test('recovers the verified class identity and syllabus metadata without inferring enrollment', () => {
  const html = sample('syllabus-3746-1141.html');
  const url = new URL('https://onepiece.nchu.edu.tw/cofsys/plsql/Syllabus_main?v_strm=1141&v_class_nbr=3746');
  const course = Offering.parse(parseSyllabusOffering(html, url, '4302'));
  assert.equal(course.sourceId, '3746');
  assert.equal(course.courseCode, '4302@1141');
  assert.equal(course.title, '國內外自選實習(一)');
  assert.equal(course.titleEn, 'Elective Course-Domestic/International Clerkship(I)');
  assert.equal(course.department, '學士後醫學系');
  assert.equal(course.credits, 2);
  assert.equal(course.language, '中/英文');
  assert.deepEqual(course.instructors, ['朱旆億']);
  assert.equal(course.enrolled, undefined);
  assert.throws(() => parseSyllabusOffering(html, url, '4303'), /does not identify class/);
  url.searchParams.set('v_strm', '1142');
  assert.throws(() => parseSyllabusOffering(html, url, '4302'), /does not identify class/);
});

test('does not group different subjects under a recycled selection number', () => {
  const [oldCourse] = parseList(sample('list-114-2.html'), '1142');
  const newCourse = parseList(list, '1151').find((row) => row.sourceId === '5412');
  assert.equal(oldCourse.extra?.['選課號碼'], newCourse?.extra?.['選課號碼']);
  assert.equal(oldCourse.title, '綠色科學與永續發展');
  assert.equal(oldCourse.courseCode, '6906@1142');
  assert.notEqual(oldCourse.courseCode, newCourse?.courseCode);
});

test('keeps course notes while discarding contact clauses', () => {
  const html = list.replace('本課程為循環學院碩、博班核心課程，必修。', '必修。請洽 course@example.org。');
  assert.equal(parseList(html, '1151').find((row) => row.sourceId === '5412')?.notes, '必修。');
});

test('tidyOffering cleans NBSP context, doubled spaces and the 9999 no-limit value', () => {
  const old = {
    sourceId: '5069',
    courseCode: '5069@1052',
    title: '專題研究:  分子生物農業科學之動物學研究',
    instructors: [],
    capacity: 9999,
    enrolled: 9999,
    sourceUrl: 'https://onepiece.nchu.edu.tw/cofsys/plsql/Syllabus_main_q?v_strm=1052&v_class_nbr=5069',
    extra: { 選課號碼: '5069', 選課系所: 'B02   循環經濟研究學院(研究所)', 可加選餘額: '0' }
  } as Offering;
  const once = tidyOffering(old);
  assert.equal(once.title, '專題研究: 分子生物農業科學之動物學研究');
  assert.equal(once.capacity, undefined);
  assert.equal(once.enrolled, undefined);
  assert.equal(once.extra?.選課系所, 'B02 循環經濟研究學院(研究所)');
  assert.equal(once.extra?.可加選餘額, '0');
  assert.deepEqual(tidyOffering(once), once);
  const normal = tidyOffering({ ...old, capacity: 60, enrolled: 59 });
  assert.equal(normal.capacity, 60);
  assert.equal(normal.enrolled, 59);
});

test('reads the crseqry_all2 layout (2026-12) like the old list page', () => {
  // Same classes saved from both pages: crseqry_all2 reorders columns, wraps headings in <div>s, separates them with
  // full-width spaces and repeats the selection number in the title cell.
  const byId = (offerings: Offering[]) => new Map(offerings.map((offering) => [offering.sourceId, offering]));
  const old = byId(parseList(list, '1151'));
  const current = byId(parseList(sample('list-115-1-all2.html'), '1151'));
  assert.deepEqual([...current.keys()].sort(), [...old.keys()].sort());
  for (const [id, offering] of old) {
    const { enrolled: _a, capacity: _b, extra: { 可加選餘額: _c, 外系人數: _d, ...oldExtra } = {}, ...oldRest } = offering;
    const { enrolled: _e, capacity: _f, extra: { 可加選餘額: _g, 外系人數: _h, ...newExtra } = {}, ...newRest } = current.get(id)!;
    // Seats changed between the two saves, and the school has since retyped 5717's 「：」 as 「: 」 on both pages.
    const titleEn = oldRest.titleEn?.replace('：', ': ');
    assert.deepEqual({ ...newRest, extra: newExtra }, { ...oldRest, titleEn, extra: oldExtra }, id);
  }
  assert.equal(current.get('5412')?.title, '循環經濟');
  assert.equal(current.get('5412')?.grade, '6');
  assert.equal(current.get('5412')?.extra?.選課系所, 'B02 循環經濟研究學院(研究所)');
});
