import type { Offering } from '@unicourse/api-client';
import { meeting } from './format';

const dayCodes = 'MTWRFSU';

function decodeLine(line: string) {
  const pattern = '((?:[MTWRFSU][1-9nabcdzy]+)+)';
  const trailingRoom = line.match(new RegExp(`^${pattern}(?:(?:\\s+-?\\s*|\\s*-\\s*)(.+))?$`));
  const leadingRoom = trailingRoom ? null : line.match(new RegExp(`^(.+?)\\s+${pattern}$`));
  const code = trailingRoom?.[1] ?? leadingRoom?.[2];
  if (!code) return line;

  const byDay = new Map<number, Set<string>>();
  for (const [, weekday, periods] of code.matchAll(/([MTWRFSU])([1-9nabcdzy]+)/g)) {
    const day = dayCodes.indexOf(weekday) + 1;
    const existing = byDay.get(day) ?? new Set<string>();
    for (const period of periods) existing.add(period);
    byDay.set(day, existing);
  }

  const time = [...byDay].map(([day, periods]) => meeting({ day, periods: [...periods] })).join('；');
  const location = trailingRoom?.[2] ?? leadingRoom?.[1];
  return location ? `${time} · ${location}` : time;
}

export function scheduleLines(offering: Pick<Offering, 'schedule' | 'scheduleText'>) {
  const slots = offering.schedule?.filter(({ day, periods }) => day >= 1 && day <= 7 && periods.length);
  if (slots?.length) return slots.map((slot) => [meeting(slot), slot.location].filter(Boolean).join(' · '));
  return offering.scheduleText?.split(/[;；\r\n]+/).map((line) => line.trim()).filter(Boolean).map(decodeLine) ?? [];
}

/** NYCU letter periods (y, z, n, a–d) read as clock times; numbered periods stay as they are. */
const nycuPeriods: Readonly<Record<string, string>> = { y: '06:00–06:50', z: '07:00–07:50', n: '12:20–13:10', a: '18:30–19:20', b: '19:30–20:20', c: '20:30–21:20', d: '21:30–22:20' };

/**
 * `scheduleLines` for reading: a period code a student cannot decode (NYCU's letters) becomes its clock
 * time, and an unknown code says 「節次未辨識」 instead of showing a bare letter.
 */
export function readableScheduleLines(offering: Pick<Offering, 'school' | 'schedule' | 'scheduleText'>) {
  return scheduleLines(offering).map((line) => line.replace(/第 ([\da-z、]+) 節/gi, (slot, codes: string) => {
    const tokens = codes.toLowerCase().split('、');
    const periods = tokens.filter((code) => /^\d+$/.test(code));
    if (periods.length === tokens.length) return slot;
    const named = tokens.filter((code) => !/^\d+$/.test(code));
    const readable = offering.school === 'nycu' ? named.flatMap((code) => nycuPeriods[code] ? [nycuPeriods[code]] : []) : [];
    return [...(periods.length ? [`第 ${periods.join('、')} 節`] : []), ...readable, ...(readable.length < named.length ? ['節次未辨識'] : [])].join('、');
  }));
}
