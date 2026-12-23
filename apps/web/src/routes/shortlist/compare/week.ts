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

export type ClashState = 'clash' | 'open' | 'clear' | 'other-term';

/**
 * What can be said about each section against the others, one pair at a time. Only sections of the same term can clash.
 * `sameSchool` holds the overlaps the API found and `unknown` the sections it could not check, both by column.
 * A pair is open when either time cannot be read, or two schools meet on one day and a clock is unverified. Within a
 * school equal periods are the test, so different periods are clear even without a clock.
 */
export function clashStates(offerings: Pick<Offering, 'school' | 'term'>[], week: Week, sameSchool: number[][], unknown: number[]): ClashState[] {
  const unread = new Set([...unknown, ...week.unlisted.map(({ index }) => index)]);
  const clashes = [...sameSchool, ...week.days.flatMap(({ overlaps }) => overlaps.map(({ pair }) => pair))];
  return offerings.map((own, i) => {
    const pairs = offerings.flatMap((other, j) => j !== i && other.term === own.term ? [j] : []);
    if (!pairs.length) return 'other-term';
    if (clashes.some((group) => group.includes(i) && pairs.some((j) => group.includes(j)))) return 'clash';
    return pairs.some((j) => unread.has(i) || unread.has(j) || (offerings[j].school !== own.school && week.days.some(({ meetings }) => {
      const mine = meetings.filter(({ index }) => index === i);
      const theirs = meetings.filter(({ index }) => index === j);
      return mine.length > 0 && theirs.length > 0 && [...mine, ...theirs].some(({ pending }) => pending);
    }))) ? 'open' : 'clear';
  });
}
