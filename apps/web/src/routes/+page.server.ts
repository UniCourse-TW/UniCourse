import type { SearchPage } from '@unicourse/api-client';
import { fail, redirect } from '@sveltejs/kit';
import { safeNext } from '$lib/community-paths';
import { coverage, hasImportedOfferings } from '$lib/institutions';
import { overviewSearchHref, searchExamples, searchPageSize, searchSorts, type OverviewSearchFilters } from '$lib/overview-paths';
import { catalog } from '$lib/server/catalog';
import { addedFilters, askedHref, equivalentSpelling, nearMisses, searchSuggestions } from '$lib/server/search-suggestion';
import type { Actions, PageServerLoad } from './$types';

/** 「微積分（一）」 and 「微積分 二」 are the same course name for a misspelling. */
const courseName = (title: string) => title.replace(/\s*[（(][^（()）]*[）)]\s*$/u, '').replace(/\s+[一二三四五六]$/u, '');

export const load: PageServerLoad = async ({ fetch, url }) => {
  const client = catalog(fetch);
  const params = url.searchParams;
  const query = params.get('q')?.trim() ?? '';
  const school = params.get('school')?.trim() ?? '';
  const requestedDepartment = params.get('department')?.trim() ?? '';
  const requestedTerm = params.get('all_terms') === '1' ? 'all' : params.get('term');
  const day = params.get('day')?.trim();
  const credits = params.get('credits')?.trim();
  const extra = {
    instructor: params.get('instructor')?.trim() || undefined,
    day: day ? Number(day) : undefined,
    period: params.get('period')?.trim() || undefined,
    credits: credits ? Number(credits) : undefined,
    openSeats: params.get('openSeats') === 'true' || undefined
  };
  const hasExtra = Object.values(extra).some((value) => value !== undefined);
  const requestedSort = params.get('sort');
  const requestedGroup = params.get('group');
  const group = requestedGroup === 'term' || requestedGroup === 'title' || requestedGroup === 'none' ? requestedGroup : undefined;
  const sort = searchSorts.find((option) => option.value === requestedSort)?.value ?? 'relevance';
  const requestedPage = Number(params.get('page'));
  const page = Number.isSafeInteger(requestedPage * searchPageSize) && requestedPage > 0 && Number.isInteger(requestedPage)
    ? requestedPage : 1;
  const isSearch = Boolean(hasExtra || query || school || requestedTerm || requestedDepartment || requestedSort || page > 1);

  const base = Promise.all([
    client.GET('/api/schools').catch(() => null),
    client.GET('/api/terms').catch(() => null),
    // Not terms[0]: a term a few schools publish early must not become everyone's default.
    client.GET('/api/terms/current').catch(() => null)
  ]);

  if (!isSearch) {
    const rankSchool = params.get('rank_school') || '';
    const overall = params.get('rank_view') === 'overall';
    const diverse = !rankSchool && !overall;
    const expanded = params.get('rank_limit') === '50';
    const includeNonAcademic = params.get('include_non_academic') === 'true';
    const rankingQuery = { school: rankSchool || undefined, limit: diverse ? 100 : expanded ? 50 : 10, academic: !includeNonAcademic };
    const [[schools, terms, current], rankings, directory] = await Promise.all([
      base,
      client.GET('/api/rankings/courses', {
        params: { query: rankingQuery }
      }).catch(() => null),
      client.GET('/api/institutions').catch(() => null)
    ]);
    const institutions = directory?.data?.institutions ?? null;
    const recentTerms = terms?.data?.slice(0, 4) ?? [];
    const candidates = rankings?.data?.map((row) => ({
      ...row,
      lastOffered: Object.keys(row.sectionsByTerm).sort((left, right) => right.localeCompare(left, 'zh-TW', { numeric: true }))[0] ?? null
    }));
    // Preserve the API's cumulative order within each recency group.
    if (diverse) candidates?.sort((left, right) =>
      Number(right.lastOffered !== null && recentTerms.includes(right.lastOffered)) -
      Number(left.lastOffered !== null && recentTerms.includes(left.lastOffered)));
    const counts = new Map<string, number>();
    const rankedRows = diverse ? candidates?.filter((row) => {
      if (row.enrolledTotal == null) return false;
      const count = counts.get(row.school) ?? 0;
      counts.set(row.school, count + 1);
      return count < 2;
    }).slice(0, expanded ? 50 : 10) : candidates;

    return {
      schools: schools?.data ?? [], terms: terms?.data ?? [],
      content: {
        kind: 'overview' as const, defaultTerm: current?.data?.term ?? terms?.data?.[0] ?? null, rankSchool, diverse, overall, expanded, includeNonAcademic, rankings: rankedRows ?? null, recentTerms,
        totals: institutions ? coverage(institutions) : null, latest: directory?.data?.updatedAt ?? null, institutions
      }
    };
  }

  const [[schools, terms, current], departments] = await Promise.all([
    base,
    school ? client.GET('/api/departments', { params: { query: { school } } }).catch(() => null) : null
  ]);
  const term = requestedTerm || current?.data?.term || terms?.data?.[0] || 'all';
  const knownDepartments = departments?.data ?? [];
  const departmentMatches = requestedDepartment && requestedDepartment.length <= 100 && !knownDepartments.includes(requestedDepartment)
    ? knownDepartments.filter((name) => name.toLowerCase().includes(requestedDepartment.toLowerCase())) : [];
  const department = departmentMatches.length === 1 ? departmentMatches[0] : requestedDepartment;
  // Keep malformed input for correction, separate from the applied filters and their URLs.
  const invalidDay = extra.day != null && (!Number.isInteger(extra.day) || extra.day < 1 || extra.day > 7) ? day : undefined;
  const invalidCredits = extra.credits != null && (!Number.isFinite(extra.credits) || extra.credits < 0) ? credits : undefined;
  const invalidPeriod = /[、,，]/u.test(extra.period ?? '');
  const filters: OverviewSearchFilters = {
    query, school, department, term, sort, group, ...extra,
    day: invalidDay ? undefined : extra.day,
    credits: invalidCredits ? undefined : extra.credits
  };
  const options = terms?.data ?? [];
  const courseScope = { school: school || undefined, term: term === 'all' ? undefined : term, department: department || undefined };
  const scope = { ...courseScope, ...extra };
  const search = (keyword: string) => client.GET('/api/courses/search', {
    params: { query: { ...scope, q: keyword || undefined, sort, offset: (page - 1) * searchPageSize } }
  }).catch(() => null);
  let result = invalidDay || invalidCredits || invalidPeriod ? null : await search(query);
  let matchedSpelling: string | undefined;
  if (result?.data?.total === 0) {
    const equivalent = equivalentSpelling(query);
    if (equivalent !== query) {
      const match = await search(equivalent);
      if (match?.data?.total) {
        result = match;
        matchedSpelling = equivalent;
      }
    }
  }
  const totalPages = Math.max(1, Math.ceil((result?.data?.total ?? 0) / searchPageSize));
  if (result?.data && page > totalPages) redirect(307, overviewSearchHref({ ...filters, page: totalPages }) + (params.has('exact') ? '&exact=1' : ''));

  const looksLikeName = /^\p{Script=Han}{3,24}$/u.test(query) || /^[a-z][a-z ]{3,23}$/i.test(query);
  const codePrefix = query.match(/^([A-Za-z]{1,10}\d{2,12}|\d{4,12})[-\s]+\w+$/)?.[1];
  const chars = Array.from(query);
  const chunk = Math.max(2, Math.min(6, Math.floor(chars.length / 2)));
  const fragments = codePrefix ? [codePrefix] : looksLikeName ? [chars.slice(0, chunk).join('').trim(), chars.slice(-chunk).join('').trim()] : [];
  // One wrong character in a short name breaks every two-character piece of it (微績分), so its ends are tried alone.
  const ends = looksLikeName && !codePrefix && chars.length < 5 && /^\p{Script=Han}+$/u.test(query) ? [chars[0], chars[chars.length - 1]] : [];
  const empty = result?.data?.total === 0;
  const departmentProblem = empty && department && departments?.data && !knownDepartments.includes(department)
    ? departmentMatches.length > 1 ? 'ambiguous' : 'missing'
    : null;
  const directory = empty ? client.GET('/api/institutions').catch(() => null) : null;
  // Nothing here: count what each wider scope would find, so the way out is a choice, not a guess.
  // `null` means the count is unknown (request failed), which is not the same as 0.
  // Two ways out can lead to the same scope (e.g. only a term was set), so each scope is asked for once.
  const counts = new Map<string, Promise<SearchPage | null>>();
  const lookup = (wider: Partial<typeof scope>, keyword = query) => {
    const key = JSON.stringify([keyword, wider]);
    const count = counts.get(key) ?? client.GET('/api/courses/search', {
      params: { query: { ...wider, q: keyword || undefined, sort: 'relevance' } }
    }).then((response) => response.data ?? null).catch(() => null);
    counts.set(key, count);
    return count;
  };
  // The way out runs the same search again, so it finds what the equivalent spelling finds there.
  const spelled = equivalentSpelling(query);
  const countIn = async (wider: Partial<typeof scope>) => {
    const total = (await lookup(wider))?.total ?? null;
    return total === 0 && spelled !== query ? (await lookup(wider, spelled))?.total ?? null : total;
  };
  const widerCounts = Promise.all([
    empty && scope.term ? countIn({ ...scope, term: undefined }) : null,
    empty && scope.school && (scope.term || hasExtra) ? countIn({ term: scope.term, ...extra }) : null,
    empty && (scope.school || scope.term || scope.department || hasExtra) ? countIn({}) : null,
    empty && hasExtra ? countIn(courseScope) : null
  ]);
  const proposals = empty && !departmentProblem ? searchSuggestions(query, school, schools?.data ?? [], extra.day, extra.credits, extra.instructor, {
    terms: terms?.data, period: extra.period,
    // The form always sends a term, so the default one and 「全部學期」 are no objection to a term in the words.
    term: requestedTerm && requestedTerm !== 'all' && requestedTerm !== current?.data?.term ? requestedTerm : undefined
  }) : [];
  // Verify the proposed query via the same API and filters. Widen only the
  // term if needed, and label that change in the link.
  async function verifySuggestion(suggestion: typeof proposals[number]) {
    const target = { ...scope, term: suggestion.term ?? scope.term, day: suggestion.day, period: suggestion.period, credits: suggestion.credits,
      instructor: suggestion.instructor, school: suggestion.school || undefined };
    const match = await lookup(target, suggestion.query);
    const askedTerm = suggestion.term;
    if (match?.total) return { ...suggestion, askedTerm, term: askedTerm ?? term, total: match.total, courses: match.courses };
    if (!match || !target.term) return null;
    const across = await lookup({ ...target, term: undefined }, suggestion.query);
    // A term the reader wrote is not widened in silence.
    const unapplied = askedTerm ? [...suggestion.unapplied, `${askedTerm} 學期（沒有符合的班次，改查全部學期）`] : suggestion.unapplied;
    return across?.total ? { ...suggestion, unapplied, askedTerm, term: 'all', total: across.total, courses: across.courses } : null;
  }
  let choices = (await Promise.all(proposals.map(verifySuggestion))).filter((choice) => choice !== null);
  // One reading that uses every word, in the scope that was asked for: show it, and keep the way back to the words as typed.
  const [only] = choices;
  const asksTerm = proposals.find((proposal) => proposal.term)?.term ?? term;
  if (choices.length === 1 && only.complete && only.term === asksTerm && !params.has('exact')) {
    const { query: words, school, term, day, period, credits } = only;
    redirect(307, overviewSearchHref({ ...filters, query: words, school, term, day, period, credits }) + '&' + new URLSearchParams({ asked: query, added: addedFilters(only, filters).join('.') }));
  }
  // A period waits for its school: offer the schools these very sections are at.
  if (choices.length === 1 && only.askPeriod && !only.school) {
    const { askPeriod: period, courses, askedTerm } = only;
    const at = [...new Map(courses.map((course) => [course.school, course.schoolName]))];
    // The sections come from one page of results, so there may be schools it does not show.
    const others = at.length > 4 || only.total > courses.length ? '，其他學校請用「學校」篩選' : '';
    const perSchool = await Promise.all(at.slice(0, 4).map(([school, schoolName]) => verifySuggestion({
      ...only, school, schoolName, period, askPeriod: undefined, label: `選學校，一起套用第 ${period} 節${others}`,
      // The term as written, not the wider one the first suggestion may have needed.
      term: askedTerm, unapplied: []
    })));
    choices.push(...perSchool.filter((choice) => choice !== null));
  }
  const nearby = empty && !choices.length && !departmentProblem ? await Promise.all([...new Set([...fragments.filter((fragment) => fragment.length >= 2), ...ends])].map((fragment) => client.GET('/api/courses/search', {
    params: { query: { ...scope, q: fragment, sort: 'relevance' } }
  }).catch(() => null))) : [];
  const candidates = new Set(nearby.flatMap((response) => (response?.data?.courses ?? []).flatMap(({ title, titleEn, courseCode, instructors }) =>
    codePrefix ? [courseCode] : [title, courseName(title), ...(titleEn ? [titleEn] : []), ...instructors])));
  const [allTerms, allSchools, everywhere, withoutExtra] = await widerCounts;
  let suggestions = nearMisses(codePrefix ?? query, candidates, codePrefix ? [] : [allTerms, allSchools, everywhere, withoutExtra], query);
  if (!codePrefix && suggestions.length) {
    // A likely misspelling gets the same counted links and preview as any other suggestion.
    const corrected = await Promise.all(suggestions.slice(0, 3).map((text) => verifySuggestion({
      query: text, label: '你是不是要找', school, schoolName: '', day: extra.day, credits: extra.credits, instructor: extra.instructor, period: extra.period, term: undefined, askPeriod: undefined, unapplied: [], classCode: '', complete: false
    })));
    choices = corrected.filter((choice) => choice !== null);
    if (choices.length) suggestions = [];
  }
  const alternatives = choices.map(({ courses: _courses, ...choice }) => choice);
  const first = choices[0];
  // A class number is not a catalog filter. Preview only verified sections from the returned page,
  // while the link and its count still describe the whole course-code search.
  const preview = first?.classCode
    ? first.courses.filter((course) => course.courseCode.toLowerCase() === first.query.toLowerCase()
      && course.classCode?.toLowerCase() === first.classCode.toLowerCase()).slice(0, 3)
    : choices.length === 1 || first?.askPeriod || (first?.instructor && !choices[1]?.instructor) ? first.courses.slice(0, 3) : [];
  const exampleQueries = empty && !alternatives.length && !departmentProblem && !suggestions.length
    ? (await Promise.all(searchExamples.filter((example) => example !== query).map(async (example) => {
        const response = await client.GET('/api/courses', { params: { query: { q: example } } }).catch(() => null);
        return response?.data?.length ? [example] : [];
      }))).flat()
    : [];

  const browseSchools = (await directory)?.data?.institutions
    .filter((row) => row.slug !== school && hasImportedOfferings(row) && row.terms.length >= 4)
    .sort((left, right) => right.terms.length - left.terms.length || right.offerings - left.offerings)
    .slice(0, 4).map(({ slug, name, terms }) => ({ slug, name, termCount: terms.length })) ?? [];

  const asked = params.get('asked')?.trim().slice(0, 100) ?? '';
  const askedBefore = asked && asked !== query && result?.data?.total ? askedHref(asked, (params.get('added') ?? '').split('.'), filters, schools?.data ?? [], terms?.data) : null;
  const invalid = Boolean(invalidDay || invalidCredits || invalidPeriod || result?.response.status === 400);

  return {
    schools: schools?.data ?? [],
    terms: term !== 'all' && !options.includes(term) ? [term, ...options] : options,
    content: {
      kind: 'search' as const, filters, page, totalPages, result: result?.data ? { ...result.data, courses: result.data.courses.slice(0, searchPageSize) } : null,
      alternatives, preview, departmentProblem, suggestions, exampleQueries, browseSchools, wider: { allTerms, allSchools, everywhere, withoutExtra },
      invalid, invalidDay, invalidCredits, invalidPeriod, matchedSpelling, asked: askedBefore ? { query: asked, href: askedBefore } : null,
      invalidExtra: invalid && hasExtra && !/[\r\n]/.test(query) && Array.from(query).length <= 100,
      departments: departments?.data ?? [...new Set((result?.data?.courses ?? []).flatMap((course) => course.department ? [course.department] : []))].sort()
    }
  };
};

export const actions = {
  theme: async ({ cookies, request, url }) => {
    const form = await request.formData();
    const theme = form.get('theme');
    if (theme !== 'light' && theme !== 'dark') return fail(400);

    cookies.set('uc_theme', theme, {
      path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: true, secure: url.protocol === 'https:'
    });
    const next = form.get('returnTo');
    redirect(303, safeNext(typeof next === 'string' ? next : null));
  }
} satisfies Actions;
