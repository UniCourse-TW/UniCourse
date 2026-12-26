import type { CompareItem, CompareNote, Offering } from '@unicourse/api-client';
import { meeting } from './format';
import { periodText, scheduleLines, timesFrom } from './schedule';
import { displayValue } from './ui/format';

/** Column letters in a comparison, so notes and phone rows can name a candidate briefly. */
export const letters = ['A', 'B', 'C', 'D'] as const;

/** 課號 and 班次 as the school publishes them. */
export function sectionCode(offering: Pick<Offering, 'courseCode' | 'classCode'>) {
  return offering.classCode ? `${offering.courseCode} · 班次 ${offering.classCode}` : offering.courseCode;
}

/** Names one offering unambiguously for buttons and screen readers. */
export function offeringLabel(offering: Pick<Offering, 'title' | 'schoolName' | 'term' | 'classCode'>) {
  return `${offering.title}（${offering.schoolName} ${offering.term}${offering.classCode ? ` 班次 ${offering.classCode}` : ''}）`;
}

/** Every meeting as one line each; `[]` when the school published none. */
export function meetingLines(offering: Pick<Offering, 'schedule' | 'scheduleText'>) {
  return scheduleLines(offering);
}

export function teachers(offering: Pick<Offering, 'instructors'>) {
  return offering.instructors.length ? offering.instructors.join('、') : null;
}

export function percent(ratio: number) {
  return `${Math.round(ratio * 100)}%`;
}

export function count(value: number | null | undefined) {
  return displayValue(value ?? null);
}

const weekdays = ['一', '二', '三', '四', '五', '六', '日'];

function names(ids: readonly string[], letter: (id: string) => string, all: number) {
  if (ids.length === all && all > 1) return '全部班次';
  return ids.map(letter).join('、');
}

/**
 * One sentence per comparability note. `letter` names a candidate (「A」 in a comparison, the title in a
 * list). Overlaps are within a school, so their period labels can use its timetable.
 */
export function noteText(note: CompareNote, letter: (id: string) => string, items: CompareItem[]) {
  const offering = items.find(({ offering }) => offering.id === note.offeringIds[0])?.offering;
  const who = (ids: readonly string[]) => names(ids, letter, items.length);
  if (note.kind === 'schedule_unknown') return unknownTimes(note, items)
    .map(([from, ids]) => `${who(ids)} ${timeSources[from]}`).join('').replaceAll('全部班次 ', '全部班次');
  return sentence(note, who(note.offeringIds), offering).replace('全部班次 ', '全部班次');
}

/** What each reading of a section without structured times can and cannot settle. */
const timeSources = {
  text: '的時段由校方原文推讀，尚未核實，重疊提示僅供核對。',
  part: '的校方原文只有部分時段可辨識，無法完整檢查是否和其他班次重疊。',
  none: '沒有可辨識的上課時段，無法檢查是否和其他班次重疊。'
};

/** The sections of a `schedule_unknown` note by what their published text still tells. */
export function unknownTimes(note: CompareNote, items: CompareItem[]) {
  const groups = { text: [] as string[], part: [] as string[], none: [] as string[] };
  for (const id of note.offeringIds) {
    const offering = items.find((item) => item.offering.id === id)?.offering;
    const from = offering ? timesFrom(offering) : 'none';
    groups[from === 'data' ? 'none' : from].push(id);
  }
  return (['none', 'part', 'text'] as const).flatMap((from) => groups[from].length ? [[from, groups[from]] as const] : []);
}

function sentence(note: CompareNote, who: string, offering?: Pick<Offering, 'school' | 'term'>) {
  switch (note.kind) {
    case 'different_terms':
      return `班次來自不同學期（${note.terms.join('、')}）：修課人數與名額是各學期匯入當時的數字，不是同一時間點。`;
    case 'different_schools':
      return '跨校比較：各校的節次、學分與修課人數統計方式不同，請以各校規定為準。';
    case 'enrollment_unpublished':
      return `${who} 的學校沒有公布修課人數，這一列無法和其他班次比較。`;
    case 'capacity_unpublished':
      return `${who} 沒有公布名額（或公布為 0），無法計算滿額率。`;
    case 'history_partial':
      return `${who} 的歷年修課人次只加總有公布人數的學期。`;
    case 'schedule_overlap':
      return `${who} 同校同學期，都在週${weekdays[(note.day ?? 1) - 1]} ${periodText(offering?.school, note.periods, offering?.term)}上課，若上課日期相同便會衝堂，不能同時修，請核對週次。`;
    case 'schedule_unknown':
      return `${who} ${timeSources.none}`;
    case 'withdrawn':
      return `${who} 已不在校方最新的開課資料中（已下架）。`;
    case 'newer_term':
      return `${who} 是較舊學期的班次；這門課在 ${note.terms.join('、')} 有新的班次，可以改比較新學期。`;
    case 'demo':
      return `${who} 是示範資料，不是校方實際開課紀錄。`;
  }
}

/** A short name for a candidate in the phone legend: 「線性代數 01」. */
export function shortName(offering: Pick<Offering, 'title' | 'classCode'>) {
  const chars = Array.from(offering.title);
  const title = chars.length > 7 ? `${chars.slice(0, 6).join('')}…` : offering.title;
  return offering.classCode ? `${title} ${offering.classCode}` : title;
}

/** 「國立清華大學」→「清華」: enough to tell schools apart in a one-line legend. */
export function schoolShort(name: string) {
  return name.replace(/^(國立|私立|市立)/u, '').replace(/(科技)?大學$/u, (_, tech: string | undefined) => tech ? '科大' : '') || name;
}

/**
 * Short names that tell the compared sections apart: only the parts that differ between them
 * (title, school, term, section), with spaces to wrap between names, e.g.「線性代數 清華 01」.
 */
export function legendNames(offerings: Pick<Offering, 'title' | 'schoolName' | 'term' | 'classCode' | 'courseCode'>[]) {
  const varies = (pick: (offering: (typeof offerings)[number]) => string) => new Set(offerings.map(pick)).size > 1;
  const titles = varies((offering) => offering.title);
  const schools = varies((offering) => offering.schoolName);
  const terms = varies((offering) => offering.term);
  return offerings.map((offering) => {
    const chars = Array.from(offering.title);
    const title = chars.length > 6 ? `${chars.slice(0, 5).join('')}…` : offering.title;
    const sameLabel = offerings.some((other) => other !== offering && other.title === offering.title
      && other.schoolName === offering.schoolName && other.term === offering.term && other.classCode === offering.classCode);
    const code = sameLabel ? sectionCode(offering) : offering.classCode ?? (titles ? '' : offering.courseCode);
    const where = [schools ? schoolShort(offering.schoolName) : '', terms ? offering.term : '', code]
      .filter(Boolean).join(' ');
    return [titles || !where ? title : '', where].filter(Boolean).join(' ');
  });
}

/**
 * The shortlist's clash tags: for one saved section, every `schedule_overlap` note (decided in Rust: same
 * school and term only) naming it, as 「與〈線性代數 班次 02〉同時段：週三 3、4 節」. `name` labels the other one.
 */
export function clashTags(notes: readonly CompareNote[], id: string, name: (id: string) => string | undefined, offering?: Pick<Offering, 'school' | 'term'>) {
  const byOther = new Map<string, string[]>();
  for (const note of notes) {
    if (note.kind !== 'schedule_overlap' || !note.offeringIds.includes(id)) continue;
    for (const other of note.offeringIds) {
      if (other === id) continue;
      const slot = `週${weekdays[(note.day ?? 1) - 1]} ${periodText(offering?.school, note.periods, offering?.term)}`;
      byOther.set(other, [...(byOther.get(other) ?? []), slot]);
    }
  }
  // Different sections can have identical titles, no class code and the same hours.
  // Retain the offering identity through rendering, even when the text matches.
  return [...byOther].flatMap(([other, slots]) => {
    const label = name(other);
    return label ? [{ id: other, text: `與〈${label}〉同時段：${slots.join('、')}` }] : [];
  });
}

/** Notes that change how numbers read come first; the demo note goes last. */
export function noteTone(note: CompareNote) {
  return note.kind === 'schedule_overlap' || note.kind === 'withdrawn' ? 'warn' : 'info';
}

export { meeting };
