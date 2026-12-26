import type { Offering } from '@unicourse/api-client';
import { weekday } from './format';

/** One weekly meeting ready to read: 「週四 12:20–13:10、第 5 節」 and its room. */
export interface ScheduleSlot { time: string; location?: string }

type Source = Pick<Offering, 'schedule' | 'scheduleText'> & Partial<Pick<Offering, 'school' | 'term'>>;
interface Slot { day: number; periods: string[]; location?: string; inferred?: true }

const dayCodes = 'MTWRFSU';

/** Each school's own order of period labels within a day (docs/planner-sources.md, crawlers/<school>/README.md). */
const periodOrder: Readonly<Record<string, readonly string[]>> = Object.fromEntries(Object.entries({
  nthu: '1 2 3 4 n 5 6 7 8 9 a b c d',
  nycu: 'y z 1 2 3 4 n 5 6 7 8 9 a b c d',
  ncku: '0 1 2 3 4 N 5 6 7 8 9 A B C D E',
  nccu: 'A B 1 2 3 4 C D 5 6 7 8 E F G H',
  nchu: '1 2 3 4 M 5 6 7 8 9 A B C D',
  ntu: '0 1 2 3 4 5 6 7 8 9 10 A B C D',
  ntnu: '0 1 2 3 4 5 6 7 8 9 10 A B C D'
}).map(([school, order]) => [school, order.split(' ')]));

/** Letter periods with a published clock time (docs/planner-sources.md); the noon period differs per school. */
const evening = { a: '18:30–19:20', b: '19:30–20:20', c: '20:30–21:20', d: '21:30–22:20' };
const clockTimes: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  nthu: { n: '12:10–13:00', ...evening },
  nycu: { y: '06:00–06:50', z: '07:00–07:50', n: '12:20–13:10', ...evening }
};

// Both schools use these daytime labels in their published 115 timetables.
// Each period is shown separately so a break never reads as class time.
const daytime: Readonly<Record<string, string>> = {
  '1': '08:00–08:50', '2': '09:00–09:50', '3': '10:10–11:00', '4': '11:10–12:00',
  '5': '13:20–14:10', '6': '14:20–15:10', '7': '15:30–16:20', '8': '16:30–17:20', '9': '17:30–18:20'
};

function clock(school: string | undefined, term: string, period: string) {
  if ((school !== 'nthu' && school !== 'nycu') || !['115-1', '115-2'].includes(term) || rank(school, period) == null) return;
  return daytime[period] ?? clockTimes[school][period];
}

/** A shared label alone does not establish a cross-school conflict. */
export function unverifiedMatches(offerings: Pick<Offering, 'school' | 'term' | 'schedule'>[]) {
  const pairs: [number, number][] = [];
  for (const [i, left] of offerings.entries()) {
    for (let j = i + 1; j < offerings.length; j++) {
      const right = offerings[j];
      if (left.term !== right.term || left.school === right.school) continue;
      const match = left.schedule?.some(({ day, periods }) => right.schedule?.some((other) =>
        other.day === day && periods.some((p) => other.periods.includes(p)
          && (!clock(left.school, left.term, p) || !clock(right.school, right.term, p)))));
      if (match) pairs.push([i, j]);
    }
  }
  return pairs;
}

/** Position of a period in the school's day; undefined when its place is not known. */
function rank(school: string | undefined, period: string) {
  const order = school ? periodOrder[school] : undefined;
  if (!order) return /^\d+$/.test(period) ? Number(period) : undefined;
  const at = order.indexOf(period);
  return at < 0 ? undefined : at;
}

/** Sorts by rank, but keeps the published order as soon as one item's place is not known. */
function chronological<T>(items: T[], place: (item: T) => number | undefined) {
  const ranked = items.map((item) => ({ item, at: place(item) }));
  if (ranked.some(({ at }) => at === undefined)) return items;
  return ranked.sort((left, right) => left.at! - right.at!).map(({ item }) => item);
}

/** 「第 3、4 節」; letters with a known clock time read as that time, any other label stays as published. With a `term`, only a
 *  timetable published for it supplies the time, as in the times themselves. */
export function periodText(school: string | undefined, periods: string[], term?: string) {
  const clocks = school ? clockTimes[school] : undefined;
  const parts: (string | string[])[] = [];
  for (const period of chronological([...new Set(periods)], (p) => rank(school, p))) {
    const time = term === undefined || clock(school, term, period) ? clocks?.[period] : undefined;
    const last = parts.at(-1);
    if (time) parts.push(time);
    else if (Array.isArray(last)) last.push(period);
    else parts.push([period]);
  }
  return parts.map((part) => Array.isArray(part) ? `第 ${part.join('、')} 節` : part).join('、');
}

/** Raw codes such as 「T3T4R3 示範館101」 → one slot per weekday; null when the line is not in that form. */
function decodeLine(line: string): Slot[] | null {
  const pattern = '((?:[MTWRFSU][1-9nabcdzy]+)+)';
  const trailingRoom = line.match(new RegExp(`^${pattern}(?:(?:\\s+-?\\s*|\\s*-\\s*)(.+))?$`));
  const leadingRoom = trailingRoom ? null : line.match(new RegExp(`^(.+?)\\s+${pattern}$`));
  const code = trailingRoom?.[1] ?? leadingRoom?.[2];
  if (!code) return null;

  const location = trailingRoom?.[2] ?? leadingRoom?.[1];
  const byDay = new Map<number, string[]>();
  for (const [, letter, periods] of code.matchAll(/([MTWRFSU])([1-9nabcdzy]+)/g)) {
    const day = dayCodes.indexOf(letter) + 1;
    byDay.set(day, [...(byDay.get(day) ?? []), ...periods]);
  }
  return [...byDay].map(([day, periods]) => ({ day, periods, location, inferred: true }));
}

/** Monday to Sunday, then by time of day. */
function ordered(school: string | undefined, slots: Slot[]) {
  const start = ({ periods }: Slot) => {
    const ranks = periods.map((period) => rank(school, period));
    return ranks.every((r) => r !== undefined) ? Math.min(...ranks) : undefined;
  };
  return [1, 2, 3, 4, 5, 6, 7].flatMap((day) =>
    chronological(slots.filter((slot) => slot.day === day), start));
}

/** Keep the weekday and codes for comparison. Raw lines we cannot decode stay in published order. */
export function meetings({ school, schedule, scheduleText }: Source): (Slot | string)[] {
  const slots = schedule?.filter(({ day, periods }) => day >= 1 && day <= 7 && periods.length);
  if (slots?.length) return ordered(school, slots.map(({ day, periods, location }) => ({ day, periods, location: location ?? undefined })));
  const lines = scheduleText?.split(/[;；\r\n]+/).map((line) => line.trim()).filter(Boolean) ?? [];
  const decoded = lines.map(decodeLine);
  if (decoded.every((line) => line !== null)) return ordered(school, decoded.flat());
  return lines.flatMap<Slot | string>((line, index) => {
    const known = decoded[index];
    return known ? ordered(school, known) : [line];
  });
}

/** Where a section's times come from: the school's structured data, its published text (all of it or only a part), or nowhere. */
export function timesFrom(offering: Source): 'data' | 'text' | 'part' | 'none' {
  if (offering.schedule?.some(({ day, periods }) => day >= 1 && day <= 7 && periods.length)) return 'data';
  const read = meetings(offering);
  const known = read.filter((slot) => typeof slot !== 'string').length;
  return !known ? 'none' : known < read.length ? 'part' : 'text';
}

export function periodTimes(school: string | undefined, term: string, codes: string[]) {
  const periods = chronological([...new Set(codes)], (p) => rank(school, p));
  const times = periods.map((p) => clock(school, term, p));
  return { periods, times, clocks: times.every(Boolean) ? times.join('、') : null };
}

export function meetingDay(slot: Slot) {
  return weekday(slot.day) + (slot.inferred ? '（原文推讀）' : '');
}

/** Only published timetables for the given semester may supply a clock time. */
export function scheduleSlots(source: Source, compareTerm?: string, compact = false): ScheduleSlot[] {
  const { school, term } = source;
  return meetings(source).map((slot) => {
    if (typeof slot === 'string') return { time: compareTerm ? `${slot}（鐘點未確認）` : slot };
    const day = meetingDay(slot);
    const timetable = compareTerm ?? term;
    const { periods, clocks, times } = periodTimes(school, timetable ?? '', slot.periods);
    if (compact && !clocks) {
      const labels = periods.map((code, i) => times[i] ? `${code} 節 ${times[i]}` : `${code} 節鐘點未確認`);
      const time = times.some(Boolean) ? labels.join('、') : `第 ${periods.join('、')} 節（鐘點未確認）`;
      return { time: `${day} ${time}`, location: slot.location };
    }
    // Without a term there is no timetable to check against: keep the noon and evening clocks each school publishes.
    if (!timetable) return { time: `${day} ${periodText(school, periods)}`, location: slot.location };
    // The same words on every page and width: a period without a verified clock always says so. (One-line past sections list periods and no clock at all.)
    return { time: `${day} 第 ${periods.join('、')} 節（${clocks ?? '鐘點未確認'}）`, location: slot.location };
  });
}

/** The room shared by every one of several meetings, so a list can say it once. */
export function sharedRoom(slots: ScheduleSlot[]) {
  const [first, ...others] = slots;
  return others.length && others.every(({ location }) => location === first.location) ? first.location ?? null : null;
}

/** `scheduleSlots` as one line each: 「週二 第 3、4 節 · 示範館 101」. */
export function scheduleLines(offering: Source) {
  return scheduleSlots(offering).map(({ time, location }) => [time, location].filter(Boolean).join(' · '));
}

/** The same lines: raw and readable text no longer differ, so every caller agrees. */
export const readableScheduleLines = scheduleLines;
