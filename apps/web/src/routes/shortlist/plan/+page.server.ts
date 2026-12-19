import { compareTerms } from '$lib/course-history';
import { catalog } from '$lib/server/catalog';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch, parent, setHeaders }) => {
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
  if (!shortlist.ids.length) return { latest, offerings: [], terms: [], unavailable: shortlist.unavailable };
  const response = await client
    .GET('/api/compare', { params: { query: { ids: shortlist.ids.join(',') } } })
    .catch(() => null);
  const offerings = (response?.data?.items ?? [])
    .map(({ offering }) => offering)
    .filter(({ active, school }) => active && (school === 'nthu' || school === 'nycu'));
  const terms = [...new Set(offerings.map(({ term }) => term))].sort((a, b) => compareTerms(b, a));
  return { latest, offerings, terms, unavailable: !response?.data };
};
