import type { Offering } from '@unicourse/api-client';
import { meetings, periodTimes, unverifiedMatches } from '$lib/schedule';

export type WeekOffering = Pick<Offering, 'school' | 'term' | 'schedule' | 'scheduleText'>;

/** One meeting of the section at `index` (its column in the comparison). */
export interface Meeting {
  index: number;
  /** Show verified clock times even when comparing sections of the same school. */
  main: string;
  /** The clock times are not verified, and `main` says so. */
  pending: boolean;
  /** Period codes to display alongside the clock or verification notice. */
  periods: string[];
  location?: string;
}
export interface Day {
  day: number;
  /** In column order, so the letters keep their places from day to day. */
  meetings: Meeting[];
  /** Intersections of verified weekly times for different schools in one term. */
  overlaps: { pair: [number, number]; time: string }[];
  /** Pairs that share a period code while at least one clock is unknown: neither a clash nor clear of one. */
  unverified: { pair: [number, number]; pending: number[] }[];
  /** Pairs that share a period code whose verified clocks differ, e.g. 第 n 節 at two schools. */
  shifted: { pair: [number, number]; period: string }[];
}
export interface Week {
  days: Day[];
  /** Sections with no published time (`text: null`), and published text that names no readable weekday. */
  unlisted: { index: number; text: string | null }[];
}

/** The compared sections by weekday, so times on the same day sit together instead of one block per section. */
export function compareWeek(offerings: WeekOffering[], crossSchool: boolean): Week {
  const byDay = new Map<number, Meeting[]>();
  const unlisted: Week['unlisted'] = [];
  offerings.forEach((offering, index) => {
    const slots = meetings(offering);
    if (!slots.length) unlisted.push({ index, text: null });
    for (const slot of slots) {
      if (typeof slot === 'string') {
        unlisted.push({ index, text: crossSchool ? `${slot}（鐘點未確認）` : slot });
        continue;
      }
      const { day, location } = slot;
      const { periods, times, clocks } = periodTimes(offering.school, offering.term, slot.periods);
      // In mixed slots keep verified periods in the comparison, and flag only the unknown codes.
      const mixed = !clocks && times.some(Boolean);
      if (mixed) {
        byDay.set(day, [...(byDay.get(day) ?? []), {
          index, main: times.filter(Boolean).join('、'), pending: false,
          periods: periods.filter((_, at) => times[at]), location
        }]);
      }
      const remaining = mixed ? periods.filter((_, at) => !times[at]) : periods;
      const pending = !clocks;
      const main = clocks ?? '鐘點未確認';
      byDay.set(day, [...(byDay.get(day) ?? []), {
        index, main, pending, periods: remaining, location
      }]);
    }
  });
  const days = [...byDay].sort(([left], [right]) => left - right).map(([day, meetings]) => ({
    day, meetings, ...(crossSchool ? codeNotes(offerings, day, meetings) : { unverified: [], shifted: [], overlaps: [] })
  }));
  return { days, unlisted };
}

function codeNotes(offerings: WeekOffering[], day: number, meetings: Meeting[]): Pick<Day, 'unverified' | 'shifted' | 'overlaps'> {
  const of = (index: number) => meetings.filter((meeting) => meeting.index === index);
  const sameCode = (left: Meeting, right: Meeting) => left.periods.some((period) => right.periods.includes(period));
  const unverified = unverifiedMatches(offerings.map(({ school, term }, index) => ({
    school, term, schedule: of(index).map(({ periods }) => ({ day, periods }))
  }))).map(([i, j]) => ({
    pair: [i, j] as [number, number],
    pending: [[i, j], [j, i]].filter(([one, other]) =>
      of(one).some((meeting) => meeting.pending && of(other).some((match) => sameCode(meeting, match)))).map(([one]) => one)
  }));

  const shifted: Day['shifted'] = [];
  const overlaps: Day['overlaps'] = [];
  for (const [at, left] of meetings.entries()) {
    for (const right of meetings.slice(at + 1)) {
      const [a, b] = [offerings[left.index], offerings[right.index]];
      if (left.pending || right.pending || a.school === b.school || a.term !== b.term) continue;
      const [leftClocks, rightClocks] = [left.main.split('、'), right.main.split('、')];
      // Each verified interval uses fixed-width HH:MM. Check periods separately to preserve breaks.
      for (const leftClock of leftClocks) {
        const [aStart, aEnd] = leftClock.split('–');
        for (const rightClock of rightClocks) {
          const [bStart, bEnd] = rightClock.split('–');
          const start = aStart > bStart ? aStart : bStart;
          const end = aEnd < bEnd ? aEnd : bEnd;
          if (start < end) overlaps.push({ pair: [left.index, right.index], time: `${start}–${end}` });
        }
      }
      left.periods.forEach((period, position) => {
        const other = right.periods.indexOf(period);
        if (other >= 0 && leftClocks[position] !== rightClocks[other]) shifted.push({ pair: [left.index, right.index], period });
      });
    }
  }
  return { unverified, shifted, overlaps };
}

/** 「10:10–11:00、11:10–12:00」 is one stay from 10:10 to 12:00; a gap longer than a break between classes keeps two. */
export function clockSpans(clocks: string[]) {
  const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
  const spans: [string, string][] = [];
  for (const clock of [...new Set(clocks)].sort()) {
    const [start, end] = clock.split('–');
    const last = spans.at(-1);
    if (last && minutes(start) - minutes(last[1]) <= 20) last[1] = end > last[1] ? end : last[1];
    else spans.push([start, end]);
  }
  return spans.map(([start, end]) => `${start}–${end}`);
}

export interface ClashSummary {
  /** Pairs with a verified overlap. */
  clashes: [number, number][];
  /** Sections whose own time leaves a question: unreadable, unchecked, or a clock nobody verified. */
  open: number[];
  /** Pairs of the other sections that could be compared and do not meet. */
  clear: [number, number][];
}

/**
 * What can be said about the sections, one pair at a time. Only sections of the same term can clash. `sameSchool` holds
 * the overlaps the API found and `unknown` the sections it could not check, both by column. A question belongs to the
 * section whose time causes it, so one unverified clock does not hide what is known about the others. Within a school
 * equal periods are the test, so different periods are clear even without a clock.
 */
export function clashSummary(offerings: Pick<Offering, 'school' | 'term'>[], week: Week, sameSchool: number[][], unknown: number[]): ClashSummary {
  const unread = new Set([...unknown, ...week.unlisted.map(({ index }) => index)]);
  const known = [...sameSchool, ...week.days.flatMap(({ overlaps }) => overlaps.map(({ pair }) => pair))];
  const clashes: [number, number][] = [];
  const checked: [number, number][] = [];
  const open = new Set<number>();
  for (let i = 0; i < offerings.length; i++) for (let j = i + 1; j < offerings.length; j++) {
    if (offerings[i].term !== offerings[j].term) continue;
    for (const index of [i, j]) if (unread.has(index)) open.add(index);
    if (offerings[i].school !== offerings[j].school) {
      for (const { meetings } of week.days) {
        const both = meetings.filter(({ index }) => index === i || index === j);
        if (new Set(both.map(({ index }) => index)).size > 1) for (const { index, pending } of both) if (pending) open.add(index);
      }
    }
    if (known.some((group) => group.includes(i) && group.includes(j))) clashes.push([i, j]);
    else checked.push([i, j]);
  }
  return { clashes, open: [...open].sort((a, b) => a - b), clear: checked.filter((pair) => !pair.some((index) => open.has(index))) };
}
