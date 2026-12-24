import type { Offering } from '@unicourse/api-client';
import { compareTerms } from './course-history';
import { credits, requirement } from './format';

/** Sections of one course at one school in one term: what they share is said once, above them. */
export interface CoursePart {
  key: string;
  school: string;
  schoolName: string;
  courseCode: string;
  /** 「3 學分・必修」 when every section agrees; otherwise each row says its own. */
  credits: string | null;
  rows: Offering[];
}
export interface TermPart {
  term: string;
  /** An older term in a long group starts closed, so the sections of the newest one lead. */
  folded: boolean;
  schools: number;
  count: number;
  parts: CoursePart[];
}

/** A group this short is read faster than it is opened. */
const foldFrom = 5;

/** Search results that share a title, by term (newest first) and then by course. Rows keep the chosen order. */
export function courseParts(rows: Offering[]): TermPart[] {
  const byTerm = new Map<string, Map<string, Offering[]>>();
  for (const row of rows) {
    let courses = byTerm.get(row.term);
    if (!courses) byTerm.set(row.term, courses = new Map());
    const key = `${row.school}|${row.courseCode}`;
    const known = courses.get(key);
    if (known) known.push(row);
    else courses.set(key, [row]);
  }
  return [...byTerm].sort(([left], [right]) => compareTerms(right, left)).map(([term, courses], index) => ({
    term,
    folded: index > 0 && rows.length >= foldFrom,
    schools: new Set([...courses.values()].map(([first]) => first.school)).size,
    count: [...courses.values()].reduce((sum, { length }) => sum + length, 0),
    parts: [...courses].map(([key, sections]) => {
      const [{ school, schoolName, courseCode }] = sections;
      const stated = new Set(sections.map((row) => row.credits == null ? '' : [credits(row.credits), requirement(row)].filter(Boolean).join('・')));
      return { key, school, schoolName, courseCode, rows: sections, credits: stated.size === 1 ? [...stated][0] || null : null };
    })
  }));
}
