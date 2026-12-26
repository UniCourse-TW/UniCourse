import type { Offering } from '@unicourse/api-client';
import { scheduleLines } from '$lib/schedule';

/** Keep the shortlist count and the comparison shortcut in sync with the planner's inputs. */
export function eligibleForPlanner({ active, school }: Offering) {
  return active && (school === 'nthu' || school === 'nycu');
}

/** One entry per meeting. A room shared by all of them is said once, at the end. */
export function meetingSummary(offering: Offering) {
  const lines = scheduleLines(offering);
  const rooms = new Set(lines.map((line) => line.split(' · ').slice(1).join(' · ')));
  const [room] = rooms;
  if (lines.length < 2 || rooms.size !== 1 || !room) return lines.join('；');
  return `${lines.map((line) => line.split(' · ')[0]).join('；')} · ${room}`;
}
