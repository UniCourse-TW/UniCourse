import type { CompareNote, Offering } from '@unicourse/api-client';
import { meeting } from './format';
import { scheduleLines } from './schedule';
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
 * list); `all` is how many offerings are being compared.
 */
export function noteText(note: CompareNote, letter: (id: string) => string, all: number) {
  return sentence(note, names(note.offeringIds, letter, all)).replace('全部班次 ', '全部班次');
}

function sentence(note: CompareNote, who: string) {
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
      return `${who} 同校同學期，都在週${weekdays[(note.day ?? 1) - 1]} 第 ${note.periods.join('、')} 節上課，不能同時修。`;
    case 'schedule_unknown':
      return `${who} 沒有可辨識的上課時段，無法檢查是否和其他班次重疊。`;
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

/** Notes that change how numbers read come first; the demo note goes last. */
export function noteTone(note: CompareNote) {
  return note.kind === 'schedule_overlap' || note.kind === 'withdrawn' ? 'warn' : 'info';
}

export { meeting };
