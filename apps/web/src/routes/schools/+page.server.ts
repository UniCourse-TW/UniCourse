import { error } from '@sveltejs/kit';
import { coverage, coverageYears, directoryStatus, hasImportedOfferings, matches, parseFilters, schoolSorts, sortInstitutions, statuses, systems } from '$lib/institutions';
import { catalog } from '$lib/server/catalog';
import type { PageServerLoad } from './$types';

const UNAVAILABLE = '暫時無法載入各校收錄狀態，請稍後再試。';

export const load: PageServerLoad = async ({ fetch, url }) => {
  const result = await catalog(fetch)
    .GET('/api/institutions')
    .catch(() => error(503, UNAVAILABLE));
  if (!result.data) error(503, UNAVAILABLE);

  const { institutions, updatedAt } = result.data;
  const depth = ['longer', 'recent', 'empty'].find((value) => url.searchParams.get('depth') === value) ?? '';
  const source = url.searchParams.get('source') === 'school' ? 'school' : '';
  const campusSources = institutions.filter(({ note }) => note?.startsWith('每日更新'));
  const filters = { ...parseFilters(url.searchParams), depth, source };
  // Schools that can be searched come first: the full directory is one link away, and any filter searches all of it.
  const requestedView = url.searchParams.get('view');
  // An address from before this view existed (a page, order or size of the whole directory) still opens the whole directory.
  const earlier = ['page', 'sort', 'order', 'size', 'directory_order'].some((name) => url.searchParams.has(name));
  const view = !Object.values(filters).some(Boolean) && institutions.some(hasImportedOfferings)
    && (requestedView === 'imported' || (requestedView !== 'all' && !earlier)) ? 'imported' : 'all';
  const shown = institutions.filter((institution) => (view === 'all' || hasImportedOfferings(institution)) && matches(institution, filters) && (!source || campusSources.includes(institution)) && (!depth || depth === (
    !hasImportedOfferings(institution) ? 'empty' : institution.terms.length > 3 ? 'longer' : 'recent'
  )));
  const [requestedSort, requestedOrder] = url.searchParams.get('directory_order')?.split(':') ?? [];
  const sort = schoolSorts.find((value) => value === (url.searchParams.get('sort') ?? requestedSort)) ?? 'terms';
  const order = url.searchParams.get('order') ?? requestedOrder;
  const direction = order === 'asc' || order === 'desc' ? order : sort === 'status' || sort === 'name' ? 'asc' : 'desc';
  const pageSize = url.searchParams.get('size') === '50' ? 50 : 20;
  const totalPages = Math.max(1, Math.ceil(shown.length / pageSize));
  const requestedPage = Number(url.searchParams.get('page'));
  const page = Number.isSafeInteger(requestedPage) ? Math.min(Math.max(1, requestedPage), totalPages) : 1;
  const start = (page - 1) * pageSize;

  return {
    filters,
    view,
    sort,
    direction,
    page,
    pageSize,
    totalPages,
    start,
    end: Math.min(start + pageSize, shown.length),
    years: coverageYears(institutions),
    updatedAt: updatedAt ?? null,
    total: institutions.length,
    campusSources: campusSources.length,
    breadth: {
      longer: institutions.filter((school) => hasImportedOfferings(school) && school.terms.length > 3).length,
      recent: institutions.filter((school) => hasImportedOfferings(school) && school.terms.length <= 3).length
    },
    maxOfferings: Math.max(0, ...institutions.map(({ offerings }) => offerings)),
    coverage: coverage(institutions),
    counts: statuses.map((status) => ({
      status,
      count: institutions.filter((institution) => directoryStatus(institution) === status).length
    })),
    systems: systems.map((system) => ({ system, count: institutions.filter((row) => row.system === system).length })).filter(({ count }) => count > 0),
    shown: shown.length,
    rows: sortInstitutions(shown, sort, direction).slice(start, start + pageSize)
  };
};
