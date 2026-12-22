import type { Offering } from '@unicourse/api-client';
import { readableScheduleLines, scheduleLines } from '$lib/schedule';

/** Keep the shortlist count and the comparison shortcut in sync with the planner's inputs. */
export function eligibleForPlanner({ active, school }: Offering) {
  return active && (school === 'nthu' || school === 'nycu');
}

// Keep the school's published period codes when the shared formatter has no clock time for them.
export function meetingLabels(offering: Offering) {
  const original = scheduleLines(offering);
  if (offering.school !== 'nycu') return original;
  return readableScheduleLines(offering).map((line, index) => line.includes('節次未辨識') ? original[index] : line);
}
