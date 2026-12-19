import { expect, test } from '@playwright/test';
import type { TimeSlot } from '@unicourse/api-client';
import ICAL from 'ical.js';
import { calendar, ics, type Section } from '../src/routes/shortlist/plan/calendar';

const slot: TimeSlot = {
  day: 1, start: 490, end: 540, location: '中庭, 33;15\r\nEND:VEVENT', campus: '校本部',
  weeks: [1, 3], dates: ['2026-09-07', '2026-09-21']
};

function section(slots: TimeSlot[]): Section {
  const course = { id: '12', school: 'nthu', courseCode: 'ENG222' };
  return {
    offering: {
      ...course, term: '115-1', schoolName: '清華大學', instructors: ['示範甲', '示範乙'],
      title: '測試\\、分號;逗號,多行\r\nBEGIN:VEVENT\r\nSUMMARY:冒用' + '課學😸'.repeat(60),
      sourceId: 'demo', sourceUrl: 'https://example.org/', importedAt: '2026-09-01T00:00:00Z',
      active: true, isDemo: true
    },
    candidate: { ...course, slots, uncertain: true, partialDates: false, warnings: [] }
  };
}

test('folds and escapes untrusted school text and exports only distinct, dated Taipei meetings', () => {
  const course = section([slot, slot, { ...slot, dates: [] }]);
  const { events, partial } = calendar([course]);
  expect(partial).toEqual([course.offering]);
  const raw = ics(events);
  expect(raw.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  const parsed = new ICAL.Component(ICAL.parse(raw));
  const classes = parsed.getAllSubcomponents('vevent').map((event) => new ICAL.Event(event));
  expect(classes).toHaveLength(2);
  expect(classes[0].summary).toEqual(course.offering.title.replaceAll('\r\n', '\n'));
  expect(classes[0].location).toBe('校本部 · 中庭, 33;15\nEND:VEVENT');
  expect(classes.map((e) => e.startDate.toJSDate().toISOString()))
    .toEqual(['2026-09-07T00:10:00.000Z', '2026-09-21T00:10:00.000Z']);
  expect(classes[0].uid).not.toBe(classes[1].uid);
});

test('neither a weekday nor an academic week number supplies a missing date', () => {
  for (const course of [section([]), section([{ ...slot, dates: [] }])]) {
    expect(calendar([course])).toEqual({ events: [], partial: [course.offering] });
  }
});

test('a conditional closure marks a partial download without discrediting the weekly time', () => {
  const course = section([slot]);
  course.candidate.uncertain = false;
  course.candidate.partialDates = true;
  const { partial, events } = calendar([course]);
  expect(partial).toEqual([course.offering]);
  expect(events.map((event) => event.date)).toEqual(slot.dates);
});
