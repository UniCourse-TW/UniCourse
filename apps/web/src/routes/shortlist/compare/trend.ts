import type { CompareItem } from '@unicourse/api-client';
import { compareTerms } from '$lib/course-history';

export type Point = CompareItem['course']['series'][number];
export type Metric = 'enrolled' | 'capacity';

/**
 * One position on the shared term axis. `none` (the course has no record that term), `unpublished`
 * (it ran, but the school gave no number) and a published 0 are three different facts.
 */
export interface TrendSlot {
  term: string;
  state: 'none' | 'unpublished' | 'zero' | 'value';
  value: number | null;
}

/** Every term any compared course has a record for, oldest first: the one x axis of all the charts. */
export function sharedTerms(series: readonly (readonly Pick<Point, 'term'>[])[]) {
  return [...new Set(series.flatMap((points) => points.map((point) => point.term)))].sort(compareTerms);
}

/** One course placed on the shared axis, so the same position is the same term in every chart. */
export function trendSlots(terms: readonly string[], points: readonly Point[], metric: Metric): TrendSlot[] {
  const byTerm = new Map(points.map((point) => [point.term, point]));
  return terms.map((term) => {
    const point = byTerm.get(term);
    if (!point) return { term, state: 'none', value: null };
    const value = point[metric] ?? null;
    return { term, state: value === null ? 'unpublished' : value === 0 ? 'zero' : 'value', value };
  });
}
