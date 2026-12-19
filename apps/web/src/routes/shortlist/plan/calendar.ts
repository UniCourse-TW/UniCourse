import type { Candidate, Offering, TimeSlot } from '@unicourse/api-client';

export type Section = { offering: Offering; candidate: Candidate };
type Occurrence = { id: string; date: string; slot: TimeSlot; offering: Offering };

export const weekdays = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];
const two = (n: number) => String(n).padStart(2, '0');

export function clock(minutes: number) {
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

export function room(slot: TimeSlot) {
  return [...new Set([slot.campus, slot.location].filter(Boolean))].join(' · ');
}

/** The API supplies actual school dates. Never infer dates from weekdays, week numbers or the term. */
export function calendar(sections: Section[]) {
  const events = new Map<string, Occurrence>();
  const partial: Offering[] = [];
  for (const { offering, candidate } of sections) {
    let missing = candidate.uncertain || candidate.partialDates || !candidate.slots.length;
    for (const slot of candidate.slots) {
      if (!slot.dates.length) missing = true;
      for (const date of slot.dates) {
        const id = `${offering.id}-${date}-${slot.start}-${slot.end}`;
        events.set(id, { id, date, slot, offering });
      }
    }
    if (missing) partial.push(offering);
  }
  return { events: [...events.values()], partial };
}

// RFC 5545 §3.3.11 TEXT escaping, including embedded newlines from school data.
function escapeText(value: string) {
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');
}

// §3.1 counts UTF-8 octets, including the continuation space. Never split a code point.
const encoder = new TextEncoder();
function fold(line: string) {
  let text = '';
  let length = 0;
  for (const character of line) {
    const n = encoder.encode(character).length;
    if (length + n > 75) {
      text += '\r\n ';
      length = 1;
    }
    text += character;
    length += n;
  }
  return text;
}

export function ics(events: Occurrence[], now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UniCourse//Course Planner//ZH-TW',
    'CALSCALE:GREGORIAN',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Taipei', 'BEGIN:STANDARD', 'DTSTART:19800101T000000',
    'TZOFFSETFROM:+0800', 'TZOFFSETTO:+0800', 'TZNAME:CST', 'END:STANDARD', 'END:VTIMEZONE'
  ];
  for (const { id, date, slot, offering } of events) {
    const local = (minutes: number) => date.replaceAll('-', '') + 'T' + clock(minutes).replace(':', '') + '00';
    const info = [offering.schoolName, offering.term, offering.courseCode, offering.classCode, ...offering.instructors];
    lines.push(
      'BEGIN:VEVENT', `UID:${id}@unicourse.observe.tw`, `DTSTAMP:${stamp}`,
      `DTSTART;TZID=Asia/Taipei:${local(slot.start)}`, `DTEND;TZID=Asia/Taipei:${local(slot.end)}`,
      'SUMMARY:' + escapeText(offering.title), 'DESCRIPTION:' + escapeText(info.filter(Boolean).join(' · '))
    );
    if (room(slot)) lines.push('LOCATION:' + escapeText(room(slot)));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export function download(events: Occurrence[], term: string, index: number) {
  if (!events.length) return;
  const file = new Blob([ics(events)], { type: 'text/calendar;charset=utf-8' });
  const anchor = document.createElement('a');
  const url = URL.createObjectURL(file);
  anchor.href = url;
  anchor.download = `UniCourse-${term}-${index + 1}.ics`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
