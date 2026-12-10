<script lang="ts">
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { navigating, page } from '$app/state';
  import type { Offering, School } from '@unicourse/api-client';
  import type { PageData } from '../routes/$types';
  import { credits, requirement } from './format';
  import { departmentHref, instructorHref, overviewSearchHref, searchSorts } from './overview-paths';
  import OverviewSearchForm from './overview-search-form.svelte';
  import { scheduleLines } from './schedule';
  import { rememberSearch, takeRestore } from './search-return';
  import { recall, remember, type CachedList } from './offline-cache';
  import OfflineList from './offline-list.svelte';
  import { offeringLabel } from './shortlist-format';
  import ShortlistToggle from './shortlist-toggle.svelte';
  import { reportedCapacity } from './schools-offerings';
  import Badge from './ui/Badge.svelte';
  import DataTable from './ui/DataTable.svelte';
  import ErrorState from './ui/ErrorState.svelte';
  import FilterChip from './ui/FilterChip.svelte';
  import FilterSelect from './ui/FilterSelect.svelte';
  import Pagination from './ui/Pagination.svelte';
  import { displayValue } from './ui/format';
  import type { TableColumn } from './ui/types';

  let { schools, terms, search }: { schools: School[]; terms: string[]; search: Extract<PageData['content'], { kind: 'search' }> } = $props();

  let { filters, departments, result, invalid, totalPages } = $derived(search);
  let schoolName = $derived(schools.find((school) => school.slug === filters.school)?.name ?? filters.school);
  let href = $derived(overviewSearchHref(filters));
  let url = $derived(new URL(href, page.url));
  let relaxed = $derived(overviewSearchHref({ ...filters, school: '', department: '', term: 'all' }));
  let allTerms = $derived(overviewSearchHref({ ...filters, term: 'all' }));
  let allSchools = $derived(overviewSearchHref({ ...filters, school: '', department: '' }));
  let hasFilters = $derived(Boolean(filters.school || filters.department || filters.term !== 'all'));
  let courses = $derived(result?.courses ?? []);
  let enrollmentMax = $derived(Math.max(1, ...courses.flatMap((course) =>
    [course.enrolled ?? 0, reportedCapacity(course) ?? 0])));
  let hasEnrollment = $derived(courses.some((course) => course.enrolled != null));
  let hasUnknownEnrollment = $derived(courses.some((course) => course.enrolled == null));
  let hasCapacity = $derived(courses.some((course) => reportedCapacity(course) != null));
  let hasOverCapacity = $derived(courses.some((course) => {
    const capacity = reportedCapacity(course);
    return course.enrolled != null && capacity != null && course.enrolled > capacity;
  }));
  let hasUnknownCapacity = $derived(courses.some((course) => course.enrolled != null && reportedCapacity(course) == null));
  let hasNoMeasures = $derived(courses.some((course) => course.enrolled == null && reportedCapacity(course) == null));
  let groupMode = $derived(filters.group ?? 'none');
  let groups = $derived.by(() => {
    const grouped = new Map<string, Offering[]>();
    for (const course of courses) {
      const key = groupMode === 'title' ? course.title : groupMode === 'term' ? course.term : course.id;
      let bucket = grouped.get(key);
      if (!bucket) grouped.set(key, bucket = []);
      bucket.push(course);
    }
    const entries = [...grouped];
    return groupMode === 'term' ? entries.sort(([left], [right]) => right.localeCompare(left, 'zh-TW', { numeric: true })) : entries;
  });
  let groupedCourses = $derived(groups.flatMap(([, rows]) => rows));
  let groupLabels = $derived(new Map<string, string>(groups.flatMap(([key, rows]): [string, string][] => {
    if (groupMode === 'term') return [[rows[0].id, `${key} 學期 · 本頁 ${rows.length} 班`]];
    if (groupMode === 'title' && rows.length > 1) return [[rows[0].id, `${key} · 本頁小計：${new Set(rows.map(({ school }) => school)).size} 校、${rows.length} 班`]];
    return [];
  })));
  let hasDemo = $derived(courses.some((course) => course.isDemo));
  let quickSchools = $derived(tally(courses, (course) => course.school).sort((left, right) => right[1] - left[1]));
  let quickTerms = $derived(tally(courses, (course) => course.term).sort((left, right) => right[0].localeCompare(left[0])));
  let facetKind = $derived(quickSchools.length > 1 ? 'school' : 'term');
  let facetEntries = $derived(facetKind === 'school' ? quickSchools : quickTerms);
  let facetLabel = $derived(facetKind === 'school' ? '學校' : '學期');

  let isEmpty = $derived(result?.total === 0);
  /** The catalog is unreachable (not a bad query): show the error first and the last results this browser kept. */
  let down = $derived(!result && !invalid);
  let saved = $derived((page.data.shortlist?.ids ?? []).length);
  let offline = $state<CachedList | null>(null);
  $effect(() => {
    const key = `search:${page.url.search}`;
    if (result?.total) {
      remember(key, filters.query, courses);
      remember('search:last', filters.query, courses);
      offline = null;
    } else if (down) {
      offline = recall(key) ?? recall('search:last');
    }
  });
  /** No hits for a long keyword: its first two characters (e.g.「量子烹飪學」→「量子」) often find the course. */
  let shorterQuery = $derived.by(() => {
    const chars = Array.from(filters.query.trim());
    // Chinese titles only: shortening a course code or an English word to two letters would not help.
    return isEmpty && chars.length >= 3 && /^\p{Script=Han}{3,}$/u.test(chars.join('')) ? chars.slice(0, 2).join('') : '';
  });
  let range = $derived(result && totalPages > 1 ? `第 ${displayValue(result.offset + 1)}–${displayValue(result.offset + courses.length)} 筆，` : '');
  let pending = $derived(navigating.to?.url.pathname === '/' && navigating.to.url.search !== page.url.search
    && (navigating.to.url.searchParams.has('q') || navigating.to.url.searchParams.has('term')));
  let browseSchools = $derived(search.browseSchools);
  let sortOptions = $derived(searchSorts.map(({ value, label }) => ({
    value, label: value === 'relevance' ? filters.query ? '關聯性' : '學期新到舊' : label
  })));
  let displayMenu = $state<HTMLDetailsElement>();
  let jumpNav = $state<HTMLElement>();
  let pagination = $state<HTMLElement>();
  let atPagination = $state(false);
  let hasSchedule = $derived(courses.some((course) => schedule(course).text));
  const nycuPeriods: Readonly<Record<string, string>> = { y: '06:00–06:50', z: '07:00–07:50', n: '12:20–13:10', a: '18:30–19:20', b: '19:30–20:20', c: '20:30–21:20', d: '21:30–22:20' };

  // Leaving the results for a course, teacher or the shortlist: remember the search, the scroll position
  // and the opened result, so「回到搜尋結果」 elsewhere comes back here (search-return.ts).
  beforeNavigate(({ to }) => {
    if (!to || !result?.total || to.url.pathname === '/') return;
    const opened = /^\/courses\/(\d+)$/.exec(to.url.pathname)?.[1];
    rememberSearch({
      href: page.url.pathname + page.url.search, query: filters.query, page: search.page, scrollY: Math.round(window.scrollY),
      anchor: opened && courses.some((course) => course.id === opened) ? opened : undefined
    });
  });

  afterNavigate(({ type }) => {
    const restore = type === 'goto' || type === 'link' || type === 'enter' ? takeRestore(page.url.pathname + page.url.search) : null;
    if (restore) {
      // Back to the remembered place: the same scroll position, focus on the result that was opened.
      requestAnimationFrame(() => {
        window.scrollTo({ top: restore.scrollY, behavior: 'instant' });
        const target = restore.anchor
          ? [...document.querySelectorAll<HTMLElement>(`[data-offering="${restore.anchor}"]`)].find((element) => element.offsetParent !== null)
          : undefined;
        if (target) {
          target.focus({ preventScroll: true });
          target.closest('tr, article')?.classList.add('returned');
        }
      });
    }
    if (displayMenu?.open) {
      const restoreFocus = displayMenu.contains(document.activeElement);
      displayMenu.open = false;
      if (restoreFocus) displayMenu.querySelector('summary')?.focus({ preventScroll: true });
    }
    updateJump();
  });

  function updateJump() {
    if (!jumpNav || !pagination) return;
    const footer = pagination.getBoundingClientRect();
    const navBottom = jumpNav.getBoundingClientRect().bottom;
    const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    atPagination = footer.top <= navBottom + 24 || (atEnd && footer.top < window.innerHeight);
  }

  const allColumns: TableColumn<Offering>[] = [
    { id: 'course', label: '課程', width: '19%' },
    { id: 'school', label: '學校／開課單位', width: '15%' },
    { id: 'term', label: '學期', width: '4.5rem' },
    { id: 'instructors', label: '教師／時間地點' },
    { id: 'credits', label: '學分', numeric: true, width: '4rem' },
    { id: 'requirement', label: '必選修', width: '4.25rem' },
    { id: 'enrollment', label: '修課人數／名額', numeric: true, align: 'start', width: '13.5rem' },
    { id: 'save', label: '候選', width: '7.5rem' }
  ];
  let available = $derived({
    instructors: hasSchedule || courses.some((course) => course.instructors.length),
    credits: courses.some((course) => course.credits != null),
    requirement: courses.some((course) => requirement(course)),
    enrollment: courses.some((course) => course.enrolled != null || reportedCapacity(course) != null)
  });
  /** A chosen school or term is in the heading: the table drops the 學期 column and names only the unit. */
  let columns = $derived(allColumns
    .filter(({ id }) => (id === 'term' ? filters.term === 'all' : available[id as keyof typeof available] ?? true))
    .map((column) => (column.id === 'school' && filters.school ? { ...column, label: '開課單位' } : column)));
  let order = $derived(groupMode !== 'none' ? undefined : filters.sort === 'enrolled' ? { column: 'enrollment', direction: 'descending' as const }
    : filters.sort === 'title' ? { column: 'course', direction: 'ascending' as const }
    : !filters.query ? { column: 'term', direction: 'descending' as const } : undefined);

  function courseHref(course: Offering) { return `/courses/${course.id}`; }
  /** Several sections share a title, so the link's name says which one it opens. */
  function which(course: Offering) {
    return `${course.title}（${course.schoolName} ${course.term}${course.classCode ? ` 班次 ${course.classCode}` : ''}${course.isDemo ? '，示範資料' : ''}）`;
  }
  function schedule(course: Offering) {
    const raw = scheduleLines(course).join('；');
    const text = raw.replace(/第 ([\da-z、]+) 節/gi, (slot, codes: string) => {
      const tokens = codes.toLowerCase().split('、');
      const periods = tokens.filter((code) => /^\d+$/.test(code));
      if (periods.length === tokens.length) return slot;
      const named = tokens.filter((code) => !/^\d+$/.test(code));
      const readable = course.school === 'nycu' ? named.flatMap((code) => nycuPeriods[code] ? [nycuPeriods[code]] : []) : [];
      return [...(periods.length ? [`第 ${periods.join('、')} 節`] : []), ...readable, ...(readable.length < named.length ? ['節次未辨識'] : [])].join('、');
    });
    return { text: text.replaceAll(' · ', '\u00a0· '), raw: course.scheduleText ?? (raw !== text ? raw : undefined) };
  }
  function keywordMatch(text: string) {
    const query = filters.query;
    const start = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
    return start < 0 ? null : [text.slice(0, start), text.slice(start, start + query.length), text.slice(start + query.length)] as const;
  }
  function tally(offerings: Offering[], group: (course: Offering) => string) {
    const counts = new Map<string, number>();
    for (const offering of offerings) {
      const key = group(offering);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()];
  }
</script>

<svelte:window onscroll={updateJump} onresize={updateJump} />

<header class="search-header" id="search-top" tabindex="-1">
  <h1 title={filters.query && Array.from(filters.query).length > 24 ? filters.query : undefined}>{invalid ? '無法使用這個搜尋條件' : !result ? '暫時無法搜尋' : isEmpty ? filters.query ? `查無「${filters.query}」` : '找不到符合條件的課程'
    : filters.query ? `搜尋「${filters.query}」` : '搜尋課程'}</h1>
  <p class="dek">
    {#if isEmpty}<strong class="ui-tabular" role="status">0 班次</strong>{/if}
    <span>{schoolName || '所有學校'}</span>
    <span>{filters.term === 'all' ? '全部學期' : `${filters.term} 學期`}</span>
    {#if filters.department}<span>{filters.department}</span>{/if}
  </p>
</header>

{#snippet toolbar()}
<section class="toolbar" aria-label="搜尋與篩選">
  <OverviewSearchForm {schools} {terms} {filters} {departments} externalSort={Boolean(result)} invalidId={invalid ? 'search-problem' : undefined}
    keywordHint={invalid ? `目前 ${displayValue(Array.from(filters.query).length)} 字${/\n/.test(filters.query) ? '、含換行' : ''}；最多 100 字、不可換行` : undefined} />
  {@render activeFilters()}
</section>
{/snippet}

<!-- The form stays on top in every state, an outage included, so changing the search never means
     scrolling past the cached list. -->
{#if !isEmpty}{@render toolbar()}{/if}

{#snippet activeFilters()}
  {#if hasFilters}
    <div class="active-filters" role="group" aria-label="已套用的篩選">
      <span>已套用</span>
      {#if filters.school}<a class="active-chip" href={allSchools} aria-label={`移除篩選：${schoolName}`}>{schoolName} <span aria-hidden="true">×</span></a>{/if}
      {#if filters.term !== 'all'}<a class="active-chip" href={allTerms} aria-label={`移除篩選：${filters.term} 學期`}>{filters.term} 學期 <span aria-hidden="true">×</span></a>{/if}
      {#if filters.department}<FilterChip {url} name="department" label={filters.department} />{/if}
      {#if !isEmpty}<a class="clear" href={relaxed}>清除篩選</a>{/if}
    </div>
  {/if}
{/snippet}

{#snippet facets()}
  <nav class="quick-filters" aria-label={`依${facetLabel}縮小範圍`}>
    {#each facetEntries as [key, count] (key)}
      <a class="quick-chip" aria-current={facetKind === 'term' && filters.term === key ? 'true' : undefined}
        href={overviewSearchHref(facetKind === 'school' ? { ...filters, school: key, department: '' } : { ...filters, term: key })}>
        {facetKind === 'school' ? schools.find(({ slug }) => slug === key)?.name ?? key : key} <span class="ui-tabular">{displayValue(count)} 班</span>
      </a>
    {/each}
  </nav>
{/snippet}

{#snippet markMatch(text: string)}
  {@const match = keywordMatch(text)}{#if match}{match[0]}<mark>{match[1]}</mark>{match[2]}{:else}{text}{/if}
{/snippet}

{#snippet title(course: Offering)}
  <span class="course-title" title={course.title}>{@render markMatch(course.title)}</span>
{/snippet}

{#snippet demo(course: Offering)}
  <!-- Outside the link, so the badge does not read as part of the title. -->
  {#if course.isDemo}<Badge label="示範" tone="demo" />{/if}
{/snippet}

{#snippet code(course: Offering, sourceId = true)}
  <span class="code" title={course.courseCode.endsWith('*') ? '星號為校方公布課號的一部分' : undefined}>{@render markMatch(course.courseCode)}{#if course.classCode}<span>{'\u00a0· '}班次 {course.classCode}</span>{:else if sourceId && course.sourceId && course.sourceId !== course.courseCode}<span>{'\u00a0· '}選課代碼 {course.sourceId}</span>{/if}</span>
{/snippet}

{#snippet unit(course: Offering)}
  {#if course.department}<a href={departmentHref(course.school, course.department)}>{course.department}</a>{/if}
{/snippet}

{#snippet teachers(course: Offering)}
  {#each course.instructors.slice(0, course.instructors.length > 3 ? 1 : 3) as name, index}
    {#if index > 0}、{/if}<a class="teacher" href={instructorHref(course.school, name)}>{@render markMatch(name)}</a>
  {:else}教師未列{/each}
  {#if course.instructors.length > 3}<span title={course.instructors.join('、')}> 等 {course.instructors.length} 位</span>{/if}
{/snippet}

{#snippet category(course: Offering)}
  {@const full = requirement(course)}
  {@const singular = requirement({ requirement: course.requirement, requirementText: null })}
  <span title={full ?? '必選修未公布'}>{singular && full && Array.from(full).length > 8 ? singular : full ?? '—'}</span>
{/snippet}

{#snippet categoryText(course: Offering)}
  {@const full = requirement(course)}
  {@const singular = requirement({ requirement: course.requirement, requirementText: null })}
  {singular && full && Array.from(full).length > 8 ? singular : full}
{/snippet}

{#snippet meterKey()}
  <p class="meter-key">
    {#if hasEnrollment || hasCapacity}<span class="scale-full">長條依本頁最多人數縮放（0–{displayValue(enrollmentMax)} 人），換頁不能比長短</span><span class="scale-short">本頁 0–{displayValue(enrollmentMax)} 人</span>{/if}
    {#if hasCapacity}<span class="key-item"><i class="key-tick" aria-hidden="true"></i>刻線＝名額</span>{/if}
    {#if hasOverCapacity}<span class="key-item"><i class="key-over" aria-hidden="true"></i>橘＝超額</span>{/if}
    {#if hasNoMeasures}<span class="desktop-key">—＝人數與名額都未公布</span>{/if}
  </p>
{/snippet}

{#snippet enrollment(course: Offering, mobile = false)}
  {@const enrolled = course.enrolled}
  {@const capacity = reportedCapacity(course)}
  {@const full = enrolled != null && capacity != null && capacity > 0 && enrolled >= capacity}
  <span class="enrollment ui-tabular">
    {#if enrolled != null || capacity != null}
      <span class="meter" aria-hidden="true">
        {#if enrolled != null}
          <span class="meter-fill" class:positive={enrolled > 0} style:width={`${100 * enrolled / enrollmentMax}%`}>
            {#if capacity != null && enrolled > capacity}
              <i class="excess" style:width={`${100 * (enrolled - capacity) / enrolled}%`}></i>
            {/if}
          </span>
        {/if}
        {#if capacity != null}<span class="capacity-marker" style:left={`${100 * capacity / enrollmentMax}%`}></span>{/if}
      </span>
    {/if}
    <!-- Same order everywhere: 修課 first, 名額 second; 「未公布」 in place of a missing number. -->
    {#if mobile}
      <span class="measure">
        <span><small>修課</small> {enrolled != null ? displayValue(enrolled) : '未公布'}</span>
        <span><small>名額</small> {capacity != null ? displayValue(capacity) : '未公布'}{#if full}<small class="full-word">額滿</small>{/if}</span>
      </span>
    {:else if enrolled != null || capacity != null}
      <span class="measure" title={enrolled != null && capacity != null && enrolled > capacity ? '修課人數超過校方公布名額；兩欄可能採不同口徑' : undefined}>
        <span class="sr-only">修課人數／名額：</span><span>{enrolled != null ? displayValue(enrolled) : '未公布'} / {capacity != null ? displayValue(capacity) : '未公布'}</span>{#if full}<small class="full-word">額滿</small>{/if}
      </span>
    {:else}<span class="measure muted" title="修課人數／名額未公布"><span aria-hidden="true">—</span><span class="sr-only">修課人數／名額未公布</span></span>{/if}
  </span>
{/snippet}

{#snippet unavailable()}
  <!-- The catalog is down: retry first, and what still works without it. -->
  <div class="fix-actions">
    <a class="button primary" href={overviewSearchHref({ ...filters, page: search.page })} data-sveltekit-reload>再試一次</a>
    {#if saved}<a class="text-action" href="/shortlist">看候選清單（<span class="ui-tabular">{saved}</span> 班）</a>{/if}
  </div>
{/snippet}

{#snippet fixQuery()}
  {@const long = Array.from(filters.query).length > 100}
  <div class="fix-actions">
    <!-- One primary fix: trimming when the text is only too long, otherwise editing it. -->
    <a class="button" class:primary={!long} class:secondary={long} href="#course-keyword" onclick={(event) => {
      const input = document.getElementById('course-keyword');
      if (!(input instanceof HTMLInputElement)) return;
      event.preventDefault();
      input.focus();
      input.select();
    }}>修改關鍵字</a>
    {#if long}
      <a class="button primary" href={overviewSearchHref({ ...filters, query: Array.from(filters.query.replace(/\s+/g, ' ')).slice(0, 100).join('').trim() })}>改用前 100 字搜尋</a>
    {/if}
    <a class="button secondary" href={overviewSearchHref({ ...filters, query: '' })}>清除關鍵字</a>
  </div>
{/snippet}

<!-- aria-busy sits on the result lists only, so the 「正在搜尋」 status above them is read at once. -->
<section class="results" aria-label="搜尋結果">
  {#if !result}
    <div id="search-problem">
    <ErrorState level={2} title={invalid ? '關鍵字太長或含有換行' : '暫時無法取得搜尋結果'}
      description={invalid ? `請依搜尋框下的說明修改；學校與學期條件會保留。` : '目前無法連線到課程資料庫，搜尋條件已保留。' + (saved ? `候選清單裡的 ${saved} 班仍在，但班次細節可能暫時無法顯示。` : '')}
      action={invalid ? fixQuery : unavailable} />
    {#if offline?.items.length}
      <OfflineList list={offline} title={offline.label === filters.query ? '上次在這個瀏覽器查到的班次' : `上次搜尋「${offline.label}」查到的班次`}
        note="資料庫恢復前，可以在看過的班次裡找、加入候選，或開校方課程頁確認；本站課程頁、人數與歷年要等恢復。" action="add" searchable={filters.query} />
    {/if}
    </div>
  {:else if !result.total}
    <div class="empty-recovery">
      <OverviewSearchForm {schools} {terms} {filters} {departments} empty
        keywordHint="可改用較短的課名、完整課號或教師姓名。" />
      {#if hasFilters}
        <div class="empty-actions">
          {#if filters.term !== 'all'}<a class="text-action" href={allTerms}>查全部學期</a>{/if}
          {#if filters.school && allSchools !== relaxed}<a class="text-action" href={allSchools}>改搜所有學校</a>{/if}
          {#if filters.department}<FilterChip {url} name="department" label={filters.department} />{/if}
          <a class="text-action" href={relaxed}>{filters.query ? '保留關鍵字，清除篩選' : '清除篩選'}</a>
        </div>
      {/if}
      {#if !search.suggestions.length && shorterQuery}
        <nav class="empty-examples" aria-label="較短的關鍵字">
          <strong>試試較短的關鍵字</strong>
          <a class="button secondary" href={overviewSearchHref({ ...filters, query: shorterQuery })}>{shorterQuery}</a>
        </nav>
      {/if}
      {#if search.suggestions.length || search.exampleQueries.length}
        <nav class="empty-examples" aria-label="搜尋建議">
          <strong>{search.suggestions.length ? '相近的關鍵字' : '搜尋範例'}</strong>
          {#each search.suggestions as query (query)}
            <a class="button secondary" href={overviewSearchHref({ ...filters, query })}>{query}</a>
          {/each}
          {#if !search.suggestions.length}
            {#each search.exampleQueries as query (query)}
              <a class="button secondary" href={overviewSearchHref({ query, term: 'all' })}>{query}</a>
            {/each}
          {/if}
        </nav>
      {/if}
      <nav class="empty-browse" aria-label="依學校瀏覽">
        {#if browseSchools.length}
          <h2>依校瀏覽：{filters.school ? '其他學校中' : ''}收錄學期最多的 {browseSchools.length} 校</h2>
          <ul>{#each browseSchools as school (school.slug)}<li><a class="quick-chip" href={`/schools/${encodeURIComponent(school.slug)}`}><span class="browse-name">{school.name}</span><span class="ui-tabular">收錄 {school.termCount} 期</span><span aria-hidden="true">→</span></a></li>{/each}</ul>
        {/if}
        <a class="text-action" href="/schools">看所有學校 <span aria-hidden="true">→</span></a>
      </nav>
    </div>
  {:else}
    <div class="result-top">
      <div class="result-summary">
        <p class="ui-tabular range" class:pending role="status">{#if pending}<span class="spinner" aria-hidden="true"></span>正在搜尋…灰色的是上一批結果{:else}{range}共 {displayValue(result.total)} 班次{/if}</p>
        {#if totalPages > 1}
          <Pagination {url} page={search.page} {totalPages} label="班次分頁（結果前）" compact showPageWords />
        {/if}
      </div>
      <FilterSelect name="sort" form="course-search" label={groupMode === 'none' ? '排序' : '組內排序'} options={sortOptions} allLabel={null} value={filters.sort}
        onchange={(event) => event.currentTarget.form?.requestSubmit()} />
      <details name="result-display" bind:this={displayMenu}>
        <summary>班次分組</summary>
        <div class="display-options">
          <label class="result-sort">分組方式 <select form="course-search" name="group" onchange={(event) => event.currentTarget.form?.requestSubmit()}>
            <option value="" selected={groupMode === 'none'}>不分組</option>
            <option value="title" selected={filters.group === 'title'}>依課名分組</option>
            <option value="term" selected={filters.group === 'term'}>依學期分組</option>
          </select></label>
          <noscript><button class="button secondary" form="course-search">套用分組</button></noscript>
        </div>
      </details>
      {#if facetEntries.length > 1}
        {#key `${href}|${result.offset}`}
          <details class="facet-menu" name="result-display">
            <summary>本頁{facetLabel} <span class="ui-tabular">{facetEntries.length} {facetKind === 'school' ? '校' : '期'}</span></summary>
            <div class="display-options">
              <p>班次數只計本頁。選取{facetLabel}可篩選全部結果。</p>
              {@render facets()}
            </div>
          </details>
        {/key}
      {/if}
    </div>
    <div class="result-guide" class:with-jump={totalPages > 1} bind:this={jumpNav}>
      {@render meterKey()}
      {#if totalPages > 1}
        <a class="mobile-jump text-action" href="#search-pagination" aria-current={atPagination ? 'location' : undefined}
          aria-label={`第 ${search.page} 頁，共 ${totalPages} 頁：跳到分頁`}>第 {search.page}/{totalPages} 頁 <span aria-hidden="true">↓</span></a>
      {/if}
    </div>
    <div class="desktop-results" inert={pending} aria-busy={pending}>
      {#key `${href}|${result.offset}`}
      <DataTable caption="開課班次" {columns} {order} rows={groupedCourses} rowKey={(course) => course.id} groupLabel={(row) => groupLabels.get(row.id)}
        minWidth="52rem" maxHeight="none" scrollHint={false} showCaption={false} pageStickyHead>
        {#snippet header(column, direction)}
          {#if column.id === 'course' || column.id === 'enrollment'}
            {@const sort = column.id === 'course' ? 'title' : 'enrolled'}
            <a class="sort-link" href={overviewSearchHref({ ...filters, sort, group: undefined })}>{column.label} <span aria-hidden="true">{direction === 'descending' ? '↓' : direction === 'ascending' ? '↑' : '↕'}</span></a>
          {:else if column.id === 'instructors'}
            {hasSchedule ? column.label : '教師'}
          {:else if column.id === 'save'}<span class="sr-only">加入</span>{column.label}
          {:else}{column.label}{#if direction}<span aria-hidden="true"> ↓</span>{/if}{/if}
        {/snippet}
        {#snippet cell(course, column)}
          {#if column.id === 'course'}
            <span class="title-row"><a class="title-line" href={courseHref(course)} data-offering={course.id} aria-label={which(course)}>{@render title(course)}</a>{@render demo(course)}</span>
            <span class="code-line">{@render code(course)}</span>
          {:else if column.id === 'school'}
            {#if !filters.school}<span class="school-name">{course.schoolName}</span>{/if}
            <span class="unit">{@render unit(course)}</span>
          {:else if column.id === 'term'}<span class="code">{course.term}</span>
          {:else if column.id === 'instructors'}
            {@const time = schedule(course)}
            {@const slots = time.text.split('；')}
            {@render teachers(course)}
            {#if hasSchedule}
              <span class="schedule-preview" title={time.raw || time.text || '時間地點未公布'}>{slots[0] || '—'}{#if slots.length > 1}<span class="more">（共&nbsp;{slots.length}&nbsp;時段）</span>{/if}</span>
            {/if}
          {:else if column.id === 'credits'}{displayValue(course.credits)}
          {:else if column.id === 'requirement'}{@render category(course)}
          {:else if column.id === 'enrollment'}{@render enrollment(course)}
          {:else if column.id === 'save'}<ShortlistToggle id={course.id} label={offeringLabel(course)} size="compact" />{/if}
        {/snippet}
      </DataTable>
      {/key}
    </div>
    <div class="mobile-results" inert={pending} aria-busy={pending}>
      {#key `${href}|${result.offset}`}
      {#each groups as [key, rows] (key)}
        {#if groupMode === 'title' && rows.length > 1}
          <section class="course-group" aria-label={key}>
            <h2>{key} <span class="group-count">本頁 {new Set(rows.map(({ school }) => school)).size} 校、{rows.length} 班</span></h2>
            {#each rows as course (course.id)}{@render card(course, true)}{/each}
          </section>
        {:else}
          {#if groupMode === 'term'}<p class="term-group">{groupLabels.get(rows[0].id)}</p>{/if}
          {#each rows as course (course.id)}{@render card(course)}{/each}
        {/if}
      {/each}
      {/key}
    </div>
    {#snippet card(course: Offering, grouped = false)}
      {@const meetingTime = schedule(course)}
      {@const slots = meetingTime.text ? meetingTime.text.split('；') : []}
      {@const category = requirement(course)}
      <article>
        <div class="card-top">
          <h2 class="card-heading"><a href={courseHref(course)} data-offering={course.id} aria-label={grouped ? `${course.title} · ${course.schoolName} · ${course.courseCode}` : which(course)}>
              {#if grouped}{@render code(course, false)}{:else}{@render title(course)}{/if}
            </a>{#if !grouped}{@render demo(course)}{/if}</h2>
          <span class="card-save"><ShortlistToggle id={course.id} label={offeringLabel(course)} size="compact" /></span>
        </div>
        <p class="card-meta">
          <!-- A chosen school or term is already in the heading and the menus; cards name only what differs. -->
          {#if !filters.school}<strong>{course.schoolName}</strong>{/if}
          {#if filters.term === 'all'}<span class="term">{course.term}</span>{/if}
          {#if !grouped}<span class="card-code">{@render code(course, false)}</span>{/if}
          {#if grouped && course.isDemo}<Badge label="示範" tone="demo" />{/if}
        </p>
        <div class="card-facts">
          <span class="teachers">{@render teachers(course)}</span>
          {@render enrollment(course, true)}
        </div>
        <p class="card-when" title={meetingTime.raw || undefined}>
          {#if slots.length}<span>{slots[0]}{#if slots.length > 1}<span class="more">（共 {slots.length} 時段）</span>{/if}</span>{:else}<span class="muted">時間未公布</span>{/if}
          {#if course.credits != null}<span>{credits(course.credits)}</span>{/if}
          {#if category}<span>{@render categoryText(course)}</span>{/if}
          {#if course.department}<a href={departmentHref(course.school, course.department)}>{course.department}</a>{/if}
        </p>
      </article>
    {/snippet}
    <div class="result-footer" class:paged={totalPages > 1} id="search-pagination" tabindex="-1" bind:this={pagination}>
      {#if totalPages > 1}
        {#key `${href}|${result.offset}`}
          <Pagination {url} page={search.page} {totalPages} label="班次分頁（結果後）" jump compact showPageWords />
        {/key}
      {/if}
      <a class="back-to-top text-action" href="#search-top">回到頂端 ↑</a>
    </div>
    {#if hasDemo}<p class="demo-note">標示「示範」的班次不是校方實際開課資料。</p>{/if}
  {/if}
</section>

<!-- While the catalog is down, changing the search comes after the error and the kept results. -->

<style>
  .search-header { overflow-wrap: anywhere; }
  h1 { margin: 0; font-size: var(--t-3xl); line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); overflow-wrap: anywhere; text-wrap: balance; }
  /* A very long query must not push the results (or an error about it) below the fold. */
  .key-item { white-space: nowrap; }
  .search-header h1 { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .toolbar { container-type: inline-size; }
  /* While new results load, the old ones stay readable but clearly stale. */
  /* Stale results lose their colour, not their contrast: text stays readable while the new page loads. */
  :is(.desktop-results, .mobile-results)[aria-busy='true'] { filter: grayscale(1); transition: filter 120ms ease 150ms; }
  .fix-actions { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: var(--space-2) var(--space-4); }
  .dek { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); margin: var(--space-1) 0 0; color: var(--muted); font-size: var(--t-base); }
  .dek strong { color: var(--ink); }
  .toolbar { margin-block-start: var(--space-2); padding: var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); }
  .active-filters { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); margin-block-start: var(--space-2); color: var(--muted); font-size: var(--t-sm); }
  .active-chip, .clear, .quick-chip { display: inline-flex; align-items: center; gap: var(--space-2); min-height: var(--target-min); padding-inline: var(--space-3); border-radius: var(--radius-pill); font-weight: 600; }
  .active-chip { background: var(--brand-wash); color: var(--brand-ink); text-decoration: none; }
  .clear:hover, .active-chip:hover { text-decoration: underline; }
  .result-top { position: relative; z-index: 5; }
  .result-top summary { min-height: var(--target-min); padding-inline: var(--space-1); align-content: center; cursor: pointer; color: var(--brand-ink); font-size: var(--t-sm); font-weight: 650; }
  .result-top details[open] summary { color: var(--ink); }
  .display-options { display: grid; gap: var(--space-2); position: absolute; inset: 100% 0 auto auto; z-index: 3; width: min(24rem, 100%); max-block-size: min(26rem, 45vh); overflow: auto; padding: var(--space-3); border: 1px solid var(--control-line); border-radius: var(--radius-card); background: var(--panel-raised); color: var(--ink-2); font-size: var(--t-sm); }
  .display-options p { margin: 0; text-wrap: pretty; }
  .facet-menu summary span { padding-inline: .35rem; border-radius: var(--radius-pill); background: var(--chip); color: var(--ink-2); }
  .quick-chip[aria-current] { background: var(--brand-wash); color: var(--brand-ink); }
  .quick-filters { display: flex; flex-wrap: wrap; min-width: 0; align-items: center; gap: var(--space-1); margin: 0; font-size: var(--t-sm); }
  .quick-chip { max-width: 100%; padding-inline: var(--space-2); border: 1px solid var(--line); background: var(--panel-raised); color: var(--ink-2); font-size: var(--t-sm); overflow-wrap: anywhere; text-decoration: none; }
  .quick-chip span { min-width: 1.4rem; border-radius: var(--radius-pill); background: var(--panel-raised); text-align: center; }
  .quick-chip:hover { background: var(--brand-wash); color: var(--brand-ink); text-decoration: underline; }
  .results { min-width: 0; margin-block-start: var(--space-2); }
  .result-top { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); align-items: center; margin-block-end: var(--space-1); }
  .result-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); margin-inline-end: auto; }
  .result-summary :global(nav) { font-size: var(--t-sm); }
  .result-guide { margin-block: var(--space-1); }
  .sort-link { display: inline-block; padding-block: var(--space-1); }
  .meter-key { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); margin: 0; color: var(--muted); font-size: var(--t-sm); font-weight: 450; }
  .meter-key > span { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
  .meter-key .scale-short { display: none; }
  .meter-key .scale-full { white-space: normal; }
  .meter-key i { block-size: 4px; inline-size: .65rem; border-radius: 2px; }
  .meter-key .key-tick { inline-size: 1px; block-size: .65rem; background: var(--ink); }
  .key-over { background: var(--warn); }
  .course-group h2 { margin: var(--space-2) 0; font-size: var(--t-base); }
  .course-group { padding-block-end: var(--space-2); }
  .group-count { display: inline-block; padding-inline: var(--space-2); border-radius: var(--radius-pill); background: var(--panel); color: var(--ink-2); font-size: var(--t-sm); }
  .course-group, .term-group { padding: 0 var(--space-3); margin: 0; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--table-head); }
  .course-group article + article { margin-block-start: var(--space-1); }
  .term-group { padding-block: var(--space-2); color: var(--ink-2); font-weight: 650; }
  .range { margin: 0; color: var(--ink-2); font-size: var(--t-sm); }
  .range.pending { display: inline-flex; align-items: center; gap: var(--space-1); padding: 2px var(--space-2); border-radius: var(--radius-pill); background: var(--brand-wash); color: var(--brand-ink); font-weight: 650; }
  .spinner { inline-size: 0.85em; block-size: 0.85em; border: 2px solid currentColor; border-inline-end-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
  /* Stale rows are inert while the next page loads: their buttons look it too. */
  :is(.desktop-results, .mobile-results)[aria-busy='true'] :global(.shortlist-toggle button) { opacity: 0.55; cursor: not-allowed; }
  .result-sort { display: inline-flex; align-items: center; gap: var(--space-1); color: var(--ink-2); font-size: var(--t-sm); }
  .result-sort select { min-block-size: var(--target-min); min-inline-size: 0; max-inline-size: 8.25rem; padding-inline: var(--space-1); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--ink); font: inherit; }
  .desktop-results { --table-group-bg: var(--brand-wash); --table-group-font-size: .8125rem; --table-pad-block: 0.2rem; }
  .desktop-results :global(table) { table-layout: fixed; overflow-wrap: anywhere; font-size: 0.875rem; }
  .desktop-results :global(td a:not(:hover, :focus-visible)) { text-decoration: none; }
  .desktop-results :global(tr.returned td) { background: var(--brand-wash); }
  .desktop-results :global(tr.returned td:first-child) { box-shadow: inset 3px 0 0 var(--brand); }
  .title-row { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-1); max-width: 100%; }
  .schedule-preview .more { color: var(--muted); }
  /* Names and rooms wrap at 、 and spaces, never inside a name or a building. */
  .schedule-preview, .card-meta, .card-facts { word-break: keep-all; overflow-wrap: break-word; }
  .teacher { white-space: nowrap; }
  .title-line { font-weight: 700; display: inline-flex; flex-wrap: wrap; gap: 0 var(--space-1); align-items: center; min-width: 0; max-width: 100%; }
  .title-line .course-title { min-width: 0; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; }
  .code, .term { font-family: var(--font-mono); color: var(--muted); font-weight: 450; font-size: var(--t-sm); }
  .code span { font-family: var(--font-sans); }
  .school-name, .unit { display: block; }
  .unit a { font-weight: 450; }
  .unit { color: var(--muted); font-size: var(--t-sm); }
  .code-line, .schedule-preview { display: block; color: var(--muted); font-size: var(--t-sm); font-weight: 450; }
  .schedule-preview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; min-block-size: 1lh; overflow: hidden; }
  .enrollment { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 6.5rem); align-items: center; gap: var(--space-2); }
  .measure { text-align: start; grid-area: 1 / 1; line-height: 1.25; }
  .measure.muted { font-size: var(--t-sm); }
  .measure small { display: block; color: var(--ink-2); font-size: var(--t-sm); line-height: 1.25; }
  .measure .full-word { display: inline-block; margin-inline-start: var(--space-1); padding-inline: 0.3rem; border-radius: var(--radius-pill); background: var(--warn-wash); color: var(--ink); font-size: var(--t-xs); font-weight: 650; }
  .meter { grid-area: 1 / 2; position: relative; display: inline-flex; height: 6px; border-radius: var(--radius-pill); background: color-mix(in srgb, var(--axis) 45%, transparent); }
  .meter-fill { display: flex; justify-content: end; height: 100%; border-radius: inherit; background: var(--brand); overflow: hidden; }
  .meter-fill.positive { min-inline-size: min(3px, 100%); }
  .meter .excess { height: 100%; background: var(--warn); }
  /* A match reads as emphasis, not as a selected or visited state. */
  mark { background: none; color: inherit; font-weight: 750; text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 0.18em; text-decoration-color: color-mix(in srgb, var(--brand) 70%, transparent); }
  .capacity-marker { position: absolute; inset-block: -2px; inline-size: 1px; background: var(--ink); }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
  .muted { color: var(--muted); }
  .mobile-results, .mobile-jump.text-action { display: none; }
  .result-footer { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin-block-start: var(--space-2); }
  .demo-note { margin: 0; color: var(--muted); font-size: var(--t-base); }
  .demo-note { margin-block-start: var(--space-1); font-size: var(--t-sm); }
  .empty-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); margin-block-start: var(--space-1); }
  .empty-recovery { margin: var(--space-3) 0 0; padding: clamp(.75rem, 3vw, 1.5rem); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); overflow-wrap: anywhere; }
  .empty-examples { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); margin-block-start: var(--space-4); font-size: var(--t-base); }
  .empty-examples .button { border-radius: var(--radius-pill); }
  .empty-browse { margin-block-start: var(--section-content-gap); padding-block-start: var(--space-3); border-block-start: 1px solid var(--line); }
  .empty-browse h2 { margin: 0 0 var(--space-2); color: var(--ink); font-size: var(--t-base); }
  .empty-browse .quick-chip { display: inline-flex; gap: var(--space-2); padding-inline: 0; border-color: transparent; background: transparent; color: var(--brand-ink); }
  .empty-browse .quick-chip .ui-tabular { color: var(--muted); font-weight: 450; }
  .empty-browse .quick-chip span { background: transparent; min-width: 0; }
  .empty-browse .browse-name { text-align: start; font-size: var(--t-base); }

  .empty-browse ul { display: grid; grid-template-columns: repeat(2, minmax(0, max-content)); column-gap: var(--space-5); list-style: none; padding: 0; margin: 0; }
  .text-action { display: inline-flex; align-items: center; gap: var(--space-1); min-block-size: var(--target-min); }
  .button { display: inline-flex; align-items: center; justify-content: center; min-height: var(--target-min); padding-inline: var(--space-3); border: 1px solid transparent; border-radius: var(--radius-control); text-decoration: none; font: inherit; font-weight: 650; cursor: pointer; }
  .button:hover { text-decoration: underline; }
  .secondary { border-color: var(--control-line); }
  .button.primary { border-color: var(--brand); background: var(--brand); color: var(--on-brand); }
  @media (min-width: 56.01rem) {
    .desktop-results { --table-pad-block: .125rem; }
  }
  @media (max-width: 56rem) {
    .desktop-results, .meter-key .desktop-key { display: none; }
    /* Pinned above the cards, the key has to stay on one line; "本頁" still says the scale is per page. */
    .with-jump .meter-key .scale-full { display: none; }
    .with-jump .meter-key .scale-short { display: inline-flex; }
    .result-top summary { white-space: nowrap; }
    .result-summary { gap: 0 var(--space-2); }
    .result-guide.with-jump { position: sticky; top: var(--shell-height); z-index: 4; display: flex; align-items: center; gap: var(--space-2); margin-inline: calc(-1 * var(--space-1)); padding-inline: var(--space-1); border-block-end: 1px solid var(--line); background: var(--bg); box-shadow: 0 8px 8px -8px rgb(0 0 0 / 0.28); }
    .mobile-jump.text-action { display: inline-flex; flex: none; min-block-size: var(--target-min); margin-inline-start: auto; padding-inline: var(--space-1); font-size: var(--t-sm); }
    .mobile-jump[aria-current] { font-weight: 700; }
    .with-jump ~ .result-footer { scroll-margin-block-start: var(--target-min); }
    .mobile-results { display: grid; gap: var(--space-1); }
    .result-footer.paged { justify-content: center; padding: var(--space-1) var(--space-2); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel); }
    .result-footer.paged .back-to-top { justify-content: center; flex-basis: 100%; }
    .result-footer :global(.compact details form) { position: static; border: 0; padding-inline: 0; }
    article { position: relative; min-width: 0; padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel-raised); font-size: var(--t-base); line-height: 1.35; overflow-wrap: anywhere; }
    article:global(.returned) { border-color: var(--brand); box-shadow: 0 0 0 2px var(--brand-wash); }
    .card-top { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: var(--space-2); }
    article h2.card-heading { margin: 0; padding-block-start: var(--space-2); font-size: var(--t-md); line-height: var(--leading-tight); }
    .card-save { position: relative; z-index: 1; }
    .card-heading a { display: inline; }
    .card-heading a::after { content: ''; position: absolute; inset: 0; border-radius: var(--radius-card); }
    .card-heading a:focus-visible { outline: none; }
    .card-heading a:focus-visible::after { inset: calc(var(--focus-offset) * 2); outline: var(--focus-ring); outline-offset: var(--focus-offset); }
    article:has(.card-heading a:is(:hover, :focus-visible)) { border-color: var(--brand-ring); }
    .card-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: .125rem var(--space-2); margin: var(--space-1) 0 0; color: var(--ink-2); font-size: var(--t-sm); }
    .card-meta strong { color: var(--ink); }
    .card-meta .term { flex: none; padding-inline: .25rem; border-radius: var(--radius-pill); background: var(--chip); color: var(--ink-2); font-weight: 650; }
    .card-facts { display: grid; grid-template-columns: minmax(0, 1fr) minmax(8.5rem, 42%); column-gap: var(--space-3); align-items: center; min-block-size: var(--target-min); }
    .card-facts .teachers { color: var(--ink); font-size: var(--t-base); }
    .card-when { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); margin: 0; color: var(--ink-2); font-size: var(--t-sm); line-height: 1.45; }
    .card-when .more { color: var(--muted); }
    .card-when a { position: relative; z-index: 1; color: var(--muted); }
    .card-facts .teachers a { position: relative; z-index: 1; display: inline-flex; align-items: center; min-height: var(--target-min); }
    .card-facts .enrollment { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto 4px; gap: .25rem; font-size: var(--t-sm); }
    .card-facts .meter { grid-area: 2 / 1; height: 4px; margin-inline-start: var(--space-1); }
    .card-facts .measure { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-1); text-align: end; white-space: nowrap; }
    .card-facts .measure small { display: inline; color: var(--muted); }
    .result-summary { flex-basis: 100%; }
    .result-top > :global(.field) { max-inline-size: min(13.5rem, 67%); }

  }
  @media (max-width: 37rem) {
    h1 { font-size: var(--t-2xl); }
    .toolbar { margin-block-start: var(--space-2); }
    .result-top { gap: 0 var(--space-1); }
    .result-top summary { padding-inline: 0; }
    .active-filters > span:first-child { display: none; }
    .empty-browse ul { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--space-2); }
    .empty-browse .quick-chip { display: grid; grid-template-columns: minmax(0, 1fr) auto; width: 100%; align-content: center; gap: 0 var(--space-1); line-height: var(--leading-tight); }
    .empty-browse .quick-chip :is(.browse-name, .ui-tabular) { grid-column: 1; text-align: start; }
    .empty-browse .quick-chip span:last-child { grid-area: 1 / 2 / 3; align-self: center; }
    .empty-recovery, .empty-examples, .empty-browse { margin-block-start: var(--space-2); }
  }
</style>
