import { catalog } from '$lib/server/catalog';
import { COMPARE_LIMIT, parseIds } from '$lib/server/shortlist';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch, url }) => {
  // `ids=1.2.3` (shareable links) or repeated `id` fields from the shortlist's checkboxes.
  const requested = parseIds([url.searchParams.get('ids') ?? '', ...url.searchParams.getAll('id')].join('.'), 50);
  const ids = requested.slice(0, COMPARE_LIMIT);
  const differences = url.searchParams.get('diff') === '1';
  if (!ids.length) return { ids, differences, requested: requested.length, comparison: null, error: false };
  const result = await catalog(fetch)
    .GET('/api/compare', { params: { query: { ids: ids.join(',') } } })
    .catch(() => null);
  return {
    ids, differences, requested: requested.length, comparison: result?.data ?? null, error: !result?.data,
    outage: !result || result.response.status >= 500
  };
};
