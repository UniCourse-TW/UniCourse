import { compareTerms } from '$lib/course-history';
import { catalog } from '$lib/server/catalog';
import { eligibleForPlanner } from '../offerings';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch, parent, setHeaders, url }) => {
  setHeaders({ 'cache-control': 'private, no-store' });
  const client = catalog(fetch);
  const [{ shortlist }, coverage] = await Promise.all([
    parent(),
    client.GET('/api/coverage').catch(() => null)
  ]);
  const latest = coverage?.data ? ['nthu', 'nycu'].map((school) => ({
    school,
    term: coverage.data.schools.find((s) => s.slug === school)?.latestTerm ?? null
  })) : null;
  if (!shortlist.ids.length) return { latest, offerings: [], skipped: [], terms: [], saved: 0, unavailable: shortlist.unavailable ? 'shortlist' as const : null };
  const response = await client
    .GET('/api/compare', { params: { query: { ids: shortlist.ids.join(',') } } })
    .catch(() => null);
  const found = (response?.data?.items ?? []).map(({ offering }) => offering);
  const offerings = found.filter(eligibleForPlanner);
  // Name every saved section the planner leaves out, so the count can be checked.
  const skipped = shortlist.ids.flatMap((id) => {
    const offering = found.find((o) => o.id === id);
    return offering && eligibleForPlanner(offering) ? [] : [{ id, offering: offering ?? null }];
  });
  const terms = [...new Set(offerings.map(({ term }) => term))].sort((a, b) => compareTerms(b, a));
  const requested = url.searchParams.getAll('term');
  const linkedTerm = requested.length === 1 && terms.includes(requested[0]) ? requested[0] : null;
  return { latest, offerings, skipped, terms, linkedTerm, saved: shortlist.ids.length, unavailable: response?.data ? null : 'offerings' as const };
};
