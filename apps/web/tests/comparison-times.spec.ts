import { expect, test } from '@playwright/test';
import { scheduleSlots, unverifiedMatches } from '../src/lib/schedule';
import { clockSpans } from '../src/routes/shortlist/compare/week';
import { API } from './servers';

test('only times decoded from school text carry the inference label', () => {
  const source = { school: 'nthu', term: '115-1', scheduleText: 'M1;未定', schedule: null };
  const time = '週一 第 1 節（08:00–08:50）';
  expect(scheduleSlots(source).map(({ time }) => time)).toEqual(['週一（原文推讀） 第 1 節（08:00–08:50）', '未定']);
  expect(scheduleSlots({ ...source, schedule: [{ day: 1, periods: ['1'] }] })[0].time).toBe(time);
});

test('cross-school clocks retain period codes, breaks and unverified terms', () => {
  const time = (school: string, periods: string[], term = '115-1') =>
    scheduleSlots({ school, scheduleText: null, schedule: [{ day: 2, periods }] }, term)[0].time;
  expect(time('nthu', ['4', '3'])).toBe('週二 第 3、4 節（10:10–11:00、11:10–12:00）');
  expect(time('nthu', ['n'])).toContain('12:10–13:00');
  expect(time('nycu', ['n'], '115-2')).toContain('12:20–13:10');
  expect(time('ntnu', ['3'])).toContain('鐘點未確認');
  expect(time('nycu', ['3', 'X'])).toContain('鐘點未確認');
  expect(time('nthu', ['3'], '114-2')).toContain('鐘點未確認');
});

test('the comparison shows verified times alongside sections from another school', async ({ page }) => {
  const data = await page.request.get(`${API}/api/courses/search?term=115-1`);
  const { courses } = await data.json() as { courses: { id: string; school: string; courseCode: string }[] };
  const first = courses.find((c) => c.school === 'nthu' && c.courseCode === 'DEMO201')!;
  const other = courses.find((c) => c.school === 'ntnu')!;
  await page.goto(`/shortlist/compare?ids=${first.id}.${other.id}`);
  await page.locator('.phone details.fold:has(#p-schedule) > summary').click();
  const meeting = page.locator('#p-schedule .day').filter({ hasText: '週二' }).locator('.meet');
  await expect(meeting).toHaveCount(1);
  await expect(meeting.locator('.known')).toHaveText('10:10–11:00、11:10–12:00');
  await expect(meeting.locator('.known')).toBeVisible();
  await expect(meeting.locator('.periods')).toHaveText('第 3、4 節');
  await expect(meeting.locator('.periods')).toBeVisible();
  await expect(page.locator('#p-schedule .section-tag').first()).toBeVisible();
});

test('matching period codes flag only same-term pairs whose cross-school clocks are unknown', () => {
  const section = (school: string, day = 3, term = '115-1') => ({
    school, term, schedule: [{ day, periods: ['3', '4'] }]
  });
  expect(unverifiedMatches([
    section('nthu'), section('nycu'), section('ntnu'), section('ntnu', 4), section('ntnu', 3, '114-2')
  ])).toEqual([[0, 2], [1, 2]]);
  expect(unverifiedMatches([section('ntnu'), section('ntnu')])).toEqual([]);
});

test('a range runs through a break between classes, never through a free hour', () => {
  expect(clockSpans(['11:10–12:00', '10:10–11:00', '13:20–14:10'])).toEqual(['10:10–12:00', '13:20–14:10']);
  expect(clockSpans(['10:10–11:00', '10:10–11:00'])).toEqual(['10:10–11:00']);
});
