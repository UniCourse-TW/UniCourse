#!/usr/bin/env node
// Writes a deterministic, fully synthetic catalog for the search → shortlist → compare UI climb
// (docs/ui-climb/shortlist.md): three demo schools, several terms, sections that differ by teacher,
// time and published measures, long titles and missing fields. Every snapshot is `isDemo: true`, so it
// can never overwrite real data, and every name is invented.
//
//   node scripts/ui-shortlist-fixtures.mjs [--out snapshots/ui-shortlist]
//   cargo run --locked --package unicourse-ingest -- snapshots/ui-shortlist
//
// Only for a local database: never import it into production.

import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outIndex = process.argv.indexOf('--out');
const out = path.resolve(root, outIndex > 0 ? process.argv[outIndex + 1] : 'snapshots/ui-shortlist');

/** Small deterministic PRNG (mulberry32), so every run writes byte-identical files. */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const surnames = ['王', '林', '陳', '張', '李', '黃', '吳', '劉', '蔡', '楊', '許', '鄭'];
const givens = ['示範', '範例', '樣本', '測試', '模擬', '假名', '虛構', '演示'];
const teacher = (index) => `${surnames[index % surnames.length]}${givens[Math.floor(index / surnames.length) % givens.length]}`;

/**
 * Courses per school: code, title, English title, department, credits, requirement, sections per term,
 * base enrolment per section. `sections` > 1 makes the same course code appear several times a term.
 */
const COURSES = [
  { code: 'MATH101', title: '微積分（一）', en: 'Calculus I', dept: '示範數學系', credits: 4, req: 'required', sections: 6, base: 70 },
  { code: 'MATH102', title: '微積分（二）', en: 'Calculus II', dept: '示範數學系', credits: 4, req: 'required', sections: 5, base: 62 },
  { code: 'MATH201', title: '線性代數', en: 'Linear Algebra', dept: '示範數學系', credits: 3, req: 'required', sections: 3, base: 58 },
  { code: 'CS101', title: '計算機程式設計（一）', en: 'Introduction to Programming I', dept: '示範資訊工程學系', credits: 3, req: 'required', sections: 3, base: 80 },
  { code: 'CS201', title: '資料結構', en: 'Data Structures', dept: '示範資訊工程學系', credits: 3, req: 'required', sections: 2, base: 75 },
  { code: 'CS301', title: '演算法', en: 'Algorithms', dept: '示範資訊工程學系', credits: 3, req: 'required', sections: 2, base: 68 },
  { code: 'CS350', title: '資料庫系統', en: 'Database Systems', dept: '示範資訊工程學系', credits: 3, req: 'elective', sections: 1, base: 90 },
  { code: 'CS420', title: '機器學習導論', en: 'Introduction to Machine Learning', dept: '示範資訊工程學系', credits: 3, req: 'elective', sections: 2, base: 120 },
  { code: 'PHYS101', title: '普通物理（一）', en: 'General Physics I', dept: '示範物理學系', credits: 3, req: 'required', sections: 4, base: 65 },
  { code: 'ECON101', title: '經濟學原理', en: 'Principles of Economics', dept: '示範經濟學系', credits: 3, req: 'elective', sections: 3, base: 95 },
  { code: 'STAT201', title: '統計學', en: 'Statistics', dept: '示範統計研究所', credits: 3, req: 'elective', sections: 2, base: 55 },
  { code: 'PSY101', title: '普通心理學', en: 'General Psychology', dept: '示範心理學系', credits: 2, req: 'general', sections: 2, base: 110 },
  { code: 'LANG110', title: '英文寫作與學術簡報', en: 'Academic Writing and Presentation in English', dept: '示範語言中心', credits: 2, req: 'required', sections: 4, base: 30 },
  { code: 'GE210', title: '人工智慧與社會：演算法治理、資料倫理與公共政策的跨領域專題研討', en: 'AI and Society: An Interdisciplinary Seminar on Algorithmic Governance, Data Ethics and Public Policy', dept: '示範通識教育中心跨領域學程辦公室', credits: 2, req: 'general', sections: 1, base: 140 },
  { code: 'GE120', title: '藝術與人文導論', en: 'Introduction to Arts and Humanities', dept: '示範通識教育中心', credits: 2, req: 'general', sections: 2, base: 100 },
  { code: 'DATA250', title: '資料視覺化', en: 'Data Visualization', dept: '示範資料科學學程', credits: 3, req: 'elective', sections: 1, base: 45 }
];

/**
 * Schools differ in what they publish, the way real schools do: one publishes enrolment and capacity,
 * one only capacity (名額), one only enrolment with letter periods. Terms are oldest first.
 */
const SCHOOLS = [
  {
    slug: 'nthu', name: '國立清華大學', nameEn: 'National Tsing Hua University', prefix: '',
    terms: ['111-1', '111-2', '112-1', '112-2', '113-1', '113-2', '114-1', '114-2', '115-1'],
    enrolled: true, capacity: true, periods: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], seed: 11
  },
  {
    slug: 'ntnu', name: '國立臺灣師範大學', nameEn: 'National Taiwan Normal University', prefix: 'N',
    terms: ['113-1', '113-2', '114-1', '114-2', '115-1'],
    enrolled: false, capacity: true, periods: ['1', '2', '3', '4', '5', '6', '7', '8'], seed: 23
  },
  {
    slug: 'nycu', name: '國立陽明交通大學', nameEn: 'National Yang Ming Chiao Tung University', prefix: 'Y',
    terms: ['114-1', '114-2', '115-1'],
    enrolled: true, capacity: false, periods: ['1', '2', '3', '4', 'n', '5', '6', '7', '8', 'a', 'b'], seed: 37
  }
];

const rooms = ['示範館 101', '示範館 204', '綜合教學大樓 R312', '理學院 B05', '線上同步（示範）'];

function offeringsFor(school, term, termIndex) {
  const next = random(school.seed * 1000 + termIndex);
  const list = [];
  COURSES.forEach((course, courseIndex) => {
    // Fall-only and spring-only courses: (二) is spring, (一) fall; others run every term.
    const semester = term.endsWith('-1') ? 1 : 2;
    if (/（一）$/.test(course.title) && semester === 2) return;
    if (/（二）$/.test(course.title) && semester === 1) return;
    // Newer schools do not offer everything.
    if (school.slug === 'nycu' && courseIndex % 3 === 2) return;
    if (school.slug === 'ntnu' && courseIndex % 4 === 3) return;
    const sections = Math.max(1, course.sections - (school.slug === 'nthu' ? 0 : 1));
    for (let section = 0; section < sections; section++) {
      const classCode = sections > 1 ? String(section + 1).padStart(2, '0') : undefined;
      const sourceId = `${school.prefix}${term.replace('-', '')}${String(courseIndex + 1).padStart(2, '0')}${String(section + 1).padStart(2, '0')}`;
      const teacherIndex = courseIndex * 3 + section + (school.seed % 5);
      // A few long co-taught sections, and one with no published teacher.
      const instructors = course.code === 'GE210'
        ? [teacher(teacherIndex), teacher(teacherIndex + 1), teacher(teacherIndex + 2), teacher(teacherIndex + 3), teacher(teacherIndex + 4)]
        : course.code === 'GE120' && section === 1 ? []
        : [teacher(teacherIndex)];
      const day = ((courseIndex + section * 2) % 5) + 1;
      const start = (courseIndex + section) % (school.periods.length - 2);
      const periods = school.periods.slice(start, start + (course.credits >= 3 ? 2 : 2));
      const extraDay = course.credits >= 3 ? ((day + 1) % 5) + 1 : null;
      const room = rooms[(courseIndex + section) % rooms.length];
      const schedule = [{ day, periods, location: room }];
      if (extraDay) schedule.push({ day: extraDay, periods: [school.periods[start]], location: room });
      const capacity = Math.round(course.base * (0.9 + next() * 0.4) / 5) * 5;
      // Enrolment drifts up over time, with section-level noise and the occasional overfull section.
      const trend = 0.72 + termIndex * 0.025;
      const enrolled = Math.max(3, Math.round(capacity * trend * (0.8 + next() * 0.32)));
      const offering = {
        sourceId,
        courseCode: `${school.prefix}${course.code}`,
        ...(classCode ? { classCode } : {}),
        title: course.title,
        titleEn: `${course.en} (Demo)`,
        instructors,
        department: course.dept,
        credits: course.credits,
        requirement: course.req,
        requirementText: { required: '必修', elective: '選修', general: '通識' }[course.req],
        // The undecided-time section keeps only the school's raw text.
        ...(course.code === 'GE120' && section === 1 ? { scheduleText: '時間未定（另行公告）' } : { schedule }),
        ...(school.capacity ? { capacity } : {}),
        ...(school.enrolled ? { enrolled } : {}),
        language: course.code === 'LANG110' || (course.code === 'CS420' && section === 1) ? '英語' : '中文',
        ...(course.code === 'CS420' ? { description: '示範課程概述：監督式與非監督式學習、模型評估與實作專題。本課程為合成資料。' } : {}),
        syllabusUrl: `https://example.com/demo/${school.slug}/syllabus/${sourceId}`,
        sourceUrl: `https://example.com/demo/${school.slug}/course/${sourceId}`
      };
      list.push(offering);
    }
  });
  return list;
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
let total = 0;
for (const school of SCHOOLS) {
  for (const [termIndex, term] of school.terms.entries()) {
    const offerings = offeringsFor(school, term, termIndex);
    total += offerings.length;
    const snapshot = {
      school: school.slug,
      schoolName: school.name,
      schoolNameEn: school.nameEn,
      term,
      isDemo: true,
      source: { name: '示範課程資料（UI 測試用合成資料）', url: 'https://example.com/demo/', fetchedAt: `2026-1${termIndex % 2}-0${1 + (termIndex % 8)}T02:30:00Z` },
      offerings
    };
    await writeFile(path.join(out, `${school.slug}-${term}.json`), `${JSON.stringify(snapshot, null, 2)}\n`);
  }
}
// A synthetic index of review posts for two sections of 線性代數 (one teacher has posts, the other not),
// so the comparison shows an external source next to a course without any.
const reviews = {
  format: 'external-reviews', version: 1, source: 'ptt', board: 'DEMO_Course', boardUrl: 'https://example.com/demo/ptt/DEMO_Course/',
  school: 'nthu', isDemo: true, fetchedAt: '2026-11-27T00:00:00Z',
  posts: [
    { url: 'https://example.com/demo/ptt/DEMO_Course/101', title: '[心得] 114-2 線性代數 劉示範', author: 'demo_ui_1', postedAt: '2026-07-01T08:00:00Z', pushScore: 18,
      excerpt: '示範資料：講解有條理，每週一次作業，期中期末各三成。', tag: '心得', term: '114-2', courseTitle: '線性代數', teachers: ['劉示範'] },
    { url: 'https://example.com/demo/ptt/DEMO_Course/102', title: '[評價] 113-1 線性代數 劉示範', author: 'demo_ui_2', postedAt: '2025-02-10T12:30:00Z', pushScore: 6,
      excerpt: '示範資料：小考多，但題目和作業很接近。', tag: '評價', term: '113-1', courseTitle: '線性代數', teachers: ['劉示範'] },
    { url: 'https://example.com/demo/ptt/DEMO_Course/103', title: '[心得] 資料結構 張示範', author: 'demo_ui_3', postedAt: '2026-01-20T09:00:00Z', pushScore: 9,
      excerpt: '示範資料：程式作業份量重，助教很熱心。', tag: '心得', term: '114-1', courseTitle: '資料結構', teachers: ['張示範'] }
  ]
};
await mkdir(`${out}-reviews`, { recursive: true });
await writeFile(path.join(`${out}-reviews`, 'ptt-demo-ui.json'), `${JSON.stringify(reviews, null, 2)}\n`);
console.log(`Wrote ${total} synthetic offerings to ${path.relative(root, out)} and review posts to ${path.relative(root, out)}-reviews`);
