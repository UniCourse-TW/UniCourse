import { compareTerms } from '$lib/course-history';
import { catalog } from '$lib/server/catalog';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch, parent, setHeaders }) => {
  setHeaders({ 'cache-control': 'private, no-store' });
  const { shortlist } = await parent();
  if (!shortlist.ids.length) return { offerings: [], terms: [], unavailable: shortlist.unavailable };
  const response = await catalog(fetch)
    .GET('/api/compare', { params: { query: { ids: shortlist.ids.join(',') } } })
    .catch(() => null);
  const offerings = (response?.data?.items ?? [])
    .map(({ offering }) => offering)
    .filter(({ active, school }) => active && (school === 'nthu' || school === 'nycu'));
  const terms = [...new Set(offerings.map(({ term }) => term))].sort((a, b) => compareTerms(b, a));
  return { offerings, terms, unavailable: !response?.data };
};
