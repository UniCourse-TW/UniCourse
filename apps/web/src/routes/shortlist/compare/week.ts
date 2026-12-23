import type { Offering } from '@unicourse/api-client';
import { meetings, periodText, periodTimes, unverifiedMatches } from '$lib/schedule';

export type WeekOffering = Pick<Offering, 'school' | 'term' | 'schedule' | 'scheduleText'>;

/** One meeting of the section at `index` (its column in the comparison). */
export interface Meeting {
  index: number;
  /** What the reader compares first: clock times across schools, or the school's own period text within one. */
  main: string;
  /** Across schools only: the clock times are not verified, and `main` says so. */
  pending: boolean;
  /** Across schools only: the school's own period codes, in order. */
  periods: string[];
  location?: string;
}
export interface Day {
  day: number;
  /** In column order, so the letters keep their places from day to day. */
  meetings: Meeting[];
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
        unlisted.push({ index, text: crossSchool ? `${slot}（起訖時間未確認）` : slot });
        continue;
      }
      const { day, location } = slot;
      const { periods, clocks } = periodTimes(offering.school, offering.term, slot.periods);
      const pending = !clocks && (crossSchool || offering.school === 'nthu' || offering.school === 'nycu');
      const main = pending ? '起訖時間未確認' : crossSchool && clocks ? clocks : periodText(offering.school, periods);
      byDay.set(day, [...(byDay.get(day) ?? []), {
        index, main, pending, periods: crossSchool || pending ? periods : [], location
      }]);
    }
  });
  const days = [...byDay].sort(([left], [right]) => left - right).map(([day, meetings]) => ({
    day, meetings, ...(crossSchool ? codeNotes(offerings, day, meetings) : { unverified: [], shifted: [] })
  }));
  return { days, unlisted };
}

function codeNotes(offerings: WeekOffering[], day: number, meetings: Meeting[]): Pick<Day, 'unverified' | 'shifted'> {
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
  for (const [at, left] of meetings.entries()) {
    for (const right of meetings.slice(at + 1)) {
      const [a, b] = [offerings[left.index], offerings[right.index]];
      if (left.pending || right.pending || a.school === b.school || a.term !== b.term) continue;
      const [leftClocks, rightClocks] = [left.main.split('、'), right.main.split('、')];
      left.periods.forEach((period, position) => {
        const other = right.periods.indexOf(period);
        if (other >= 0 && leftClocks[position] !== rightClocks[other]) shifted.push({ pair: [left.index, right.index], period });
      });
    }
  }
  return { unverified, shifted };
}
