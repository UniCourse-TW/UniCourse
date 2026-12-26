<script lang="ts">
  import { onMount } from 'svelte';
  import { recentSearch, savedAtLabel } from './offline-cache';
  import { lastSearch, rememberSearch, requestRestore, type LastSearch } from './search-return';
  import { navigating, page } from '$app/state';
  import type { CourseRanking, School } from '@unicourse/api-client';
  import type { PageData } from '../routes/$types';
  import { importedAt, shortImportedAt } from './format';
  import { coveragePeriod, coverageYears, hasImportedOfferings, yearCoverage } from './institutions';
  import { overviewSearchHref, searchExamples, rankingHref, schoolHref } from './overview-paths';
  import OverviewRankingValues from './overview-ranking-values.svelte';
  import OverviewSearchForm from './overview-search-form.svelte';
  import Badge from './ui/Badge.svelte';
  import BarCell from './ui/BarCell.svelte';
  import DataTable from './ui/DataTable.svelte';
  import EmptyState from './ui/EmptyState.svelte';
  import ErrorState from './ui/ErrorState.svelte';
  import FilterSelect from './ui/FilterSelect.svelte';
  import Heatstrip from './ui/Heatstrip.svelte';
  import SectionHeader from './ui/SectionHeader.svelte';
  import StatRow from './ui/StatRow.svelte';
  import StatTile from './ui/StatTile.svelte';
  import { displayValue } from './ui/format';
  import { partialTermLabel, partialTerms } from './ui/partial-terms';
  import type { TableColumn } from './ui/types';

  let { schools, terms, overview }: { schools: School[]; terms: string[]; overview: Extract<PageData['content'], { kind: 'overview' }> } = $props();

  // Keep the actual search text private on the shared home screen.
  let resume = $state<LastSearch | null>(null);
  let destination = $state('');
  let resumeLabel = $derived.by(() => {
    if (!resume) return '';
    const term = new URLSearchParams(resume.href.slice(2)).get('term');
    return [resume.savedAt && savedAtLabel(resume.savedAt), term === 'all' ? '全部學期' : term,
      `第 ${resume.page} 頁`, destination].filter(Boolean).join('・');
  });
  onMount(() => {
    const last = lastSearch();
    const recent = recentSearch();
    const list = page.data.shortlist;
    const saved = list?.source === 'local' && list.ids.length ? recentSearch(list.ids) : null;
    // Prefer the exact reading position in this tab. In a new tab only use a
    // candidate from the most recent query, never a different search.
    resume = last ?? (saved && saved.href === recent?.href ? saved : recent);
    if (resume?.anchor) destination = last ? '上次閱讀的班次' : '已加入的班次';
  });

  let trendTerms = $derived.by(() => {
    const slots = terms.filter((term) => /^\d{3,4}-[12]$/.test(term)).map((term) => {
      const [year, semester] = term.split('-').map(Number);
      return year * 2 + semester - 1;
    });
    if (!slots.length) return [];
    const last = Math.max(...slots);
    const first = Math.max(Math.min(...slots), last - 20);
    return Array.from({ length: last - first + 1 }, (_, index) => {
      const slot = first + index;
      return `${Math.floor(slot / 2)}-${slot % 2 + 1}`;
    });
  });
  let rows = $derived.by(() => {
    let rank = 0;
    return (overview.rankings ?? []).map((course) => {
      const published = course.trend.filter(({ enrolled }) => enrolled != null)
        .sort((left, right) => right.term.localeCompare(left.term, 'zh-TW', { numeric: true }));
      const [latest, previous] = published;
      const partial = partialTerms(Object.entries(course.sectionsByTerm));
      const change = latest?.enrolled != null && previous?.enrolled != null && !partial.has(latest.term) && !partial.has(previous.term)
        ? latest.enrolled - previous.enrolled : null;
      return { ...course, rank: course.enrolledTotal != null ? ++rank : null, latest, previous, publishedCount: published.length, partial, change };
    });
  });
  type RankedCourse = (typeof rows)[number];
  let hasEnrollment = $derived(rows.some((course) => course.enrolledTotal != null));
  let hasCapacity = $derived(rows.some((course) => course.enrolledTotal == null && course.capacityTotal != null));
  let unranked = $derived(rows.length > 0 && !hasEnrollment);
  let rankingTitle = $derived(unranked ? (hasCapacity ? '累計開課名額' : '開課紀錄')
    : overview.diverse ? '累計修課人數排行｜每校最多 2 門' : '累計修課人數排行');
  let columns = $derived<TableColumn<RankedCourse>[]>([
    { id: 'rank', label: '名次', numeric: true, width: '4.5rem' },
    { id: 'course', label: '課程', width: '28%' },
    { id: 'school', label: '學校' },
    { id: 'terms', label: '學期數', numeric: true, width: '4.5rem' },
    { id: 'enrollment', label: unranked ? '累計名額（名）' : hasCapacity ? '累計人次／名額' : '累計修課人次', numeric: true, width: '13rem' },
    { id: 'latest', label: '最近公布（人）', numeric: true, width: '8rem' },
    { id: 'change', label: '較前次公布（人）', numeric: true, width: '9rem' }
  ].filter(({ id }) => !unranked || ['course', 'school', 'terms', 'enrollment'].includes(id)));
  // Mixed lists show seats as text only. A seat count never sets the scale for enrollment.
  let maximum = $derived(Math.max(0, ...rows.map((course) => (unranked ? course.capacityTotal : course.enrolledTotal) ?? 0)));
  let compactRanking = $derived(overview.diverse && !overview.expanded && rows.length > 5);
  let defaultTerm = $derived(overview.defaultTerm ?? terms[0]);
  let recentPeriod = $derived(coveragePeriod(overview.recentTerms));
  let nchuOnly = $derived(overview.rankSchool === 'nchu');
  let includesNchu = $derived(nchuOnly || rows.some((course) => course.school === 'nchu'));
  let rankingDescription = $derived.by(() => {
    if (unranked) {
      const notice = '這些課程未公布修課人數，不列名次。';
      if (!hasCapacity) return notice + '名額也尚未公布。';
      if (!includesNchu) return notice + '名額是各學期開放名額的總和。';
      return notice + (nchuOnly ? '' : '固定課號的名額跨學期加總，') + '中興大學的名額分學期計算。';
    }
    if (nchuOnly) return '中興大學分學期計算，依各課程當學期的修課人次排序。';
    const order = overview.diverse && recentPeriod
      ? `優先列出 ${recentPeriod} 有開課的課程，再按累計人次排序。`
      : includesNchu ? '依同校同課號的累計修課人次排序。' : '依同校同課號跨學期加總的修課人次排序。';
    return order + (includesNchu ? '中興大學分學期計算。' : '');
  });
  let hasPartialTrend = $derived(rows.some((course) => course.partial.size > 0));
  let rankedSchools = $derived(new Set(rows.filter((course) => course.rank !== null).map((course) => course.school)).size);
  let leadingSchool = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const course of rows) if (course.rank !== null) counts.set(course.schoolName, (counts.get(course.schoolName) ?? 0) + 1);
    const [first, second] = [...counts.entries()].sort((left, right) => right[1] - left[1]);
    return first && first[1] > (second?.[1] ?? 0) ? first : null;
  });
  let latest = $derived(overview.latest);
  let period = $derived(coveragePeriod(overview.totals?.terms ?? []));
  /** Neither menu loaded: the catalog itself is down, so do not promise that searching still works. */
  let down = $derived(!schools.length && !terms.length && !overview.institutions);
  let hasDemo = $derived(rows.some((course) => course.isDemo));
  let coveredSchools = $derived((overview.institutions ?? []).filter(hasImportedOfferings)
    .sort((left, right) => right.offerings - left.offerings || left.code.localeCompare(right.code)));
  let deepCoverage = $derived(coveredSchools.filter(({ terms }) => terms.length > 3));
  let recentCoverage = $derived(coveredSchools.filter(({ terms }) => terms.length <= 3));
  let years = $derived(coverageYears(overview.institutions ?? []));
  const coverageLegend = [
    { value: 0, label: '未收錄' },
    { value: 1, label: '1 學期' },
    { value: 2, label: '2 學期' }
  ];
  let coverageColumns = $derived<TableColumn<(typeof deepCoverage)[number]>[]>([
    { id: 'school', label: '學校', value: (row) => row.name },
    { id: 'years', label: '學年覆蓋', width: 'var(--coverage-year-width)' },
    { id: 'offerings', label: '班次', value: (row) => row.offerings, numeric: true, width: '8rem' }
  ]);
  let rankHref = $derived(rankingHref(overview.rankSchool, !overview.expanded, overview.includeNonAcademic, !overview.overall));
  let rankRetry = $derived(rankingHref(overview.rankSchool, overview.expanded, overview.includeNonAcademic, !overview.overall));
  let scopeHref = $derived(rankingHref('', overview.expanded, overview.includeNonAcademic, !overview.diverse));
  let rankingPending = $derived(navigating.to?.url.pathname === '/' && navigating.to.url.hash === '#ranking');

  function href(course: CourseRanking) { return `/courses/${course.latestOfferingId}`; }
  function metricValue(course: CourseRanking) { return course.enrolledTotal ?? course.capacityTotal ?? null; }
  function applySchool(event: Event) { (event.currentTarget as HTMLFormElement).requestSubmit(); }
  function englishTitle(title: string) {
    if (title !== title.toUpperCase()) return title;
    return title.toLowerCase().replace(/\b[a-z]+\b/g, (word, index) => {
      if (/^[ivx]+$/.test(word)) return word.toUpperCase();
      if (index > 0 && ['a', 'an', 'and', 'as', 'at', 'for', 'in', 'of', 'the', 'to'].includes(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    });
  }

</script>

<header class="hero">
  <img src="/unicourse.png" width="56" height="56" alt="" />
  <div>
    <p class="eyebrow">UniCourse <span>／</span> 大學課程觀測站</p>
    <h1>跨校查課，看歷年修課人數。</h1>
    <p class="dek">{#if period && overview.totals}已收錄 {displayValue(overview.totals.schools)} 校、{overview.totals.terms.length} 個學期（{period}）。{:else}比較各校班次、教師與歷年修課人數。{/if}</p>
    <p class="metadata">
      {#if latest}<span>更新於 <time datetime={latest} title={importedAt(latest)}>{shortImportedAt(latest)}</time>・臺北時間</span>{:else}<span>{overview.institutions ? '更新時間未公布' : '暫時無法取得更新時間'}</span>{/if}
      <a href="#coverage">各校收錄範圍</a>
    </p>
  </div>
</header>

<section class="search-panel" aria-labelledby="find-courses">
  <h2 id="find-courses" class="visually-hidden">搜尋課程</h2>
  <OverviewSearchForm {schools} {terms} {defaultTerm} compact />
  <div class="search-shortcuts">
    {#if defaultTerm}<p class="metadata">預設查 {defaultTerm}</p>{/if}
    {#if resume}<a class="button text-action" aria-describedby="resume-info" href={resume.href} onclick={() => {
      if (resume) { rememberSearch(resume); requestRestore(); }
    }}>接續上次搜尋</a>{/if}
    <button class="button text-action" form="course-search" name="all_terms" value="1">查全部學期</button>
    {#if resume}<span id="resume-info" class="metadata">{resumeLabel}</span>{/if}
  </div>
  <nav class="popular" aria-label="跨學期搜尋範例">
    <span>跨學期搜尋範例</span>
    {#each searchExamples as query (query)}<a href={overviewSearchHref({ query, term: 'all' })}>{query}</a>{/each}
  </nav>
</section>

<section class="home-section snapshot" aria-labelledby="snapshot-title">
  <div class="snapshot-heading">
    <SectionHeader id="snapshot-title" title="目前收錄" />
    {#if period}<p class="snapshot-period"><span class="ui-tabular">{period}</span> 學期{#if hasDemo} <Badge label="含示範資料" tone="demo" />{/if}</p>{/if}
    <a class="summary-jump" href="#ranking">{unranked ? rankingTitle : '看累計修課排行'} ↓</a>
  </div>
  <StatRow>
    <StatTile label="開課班次" value={overview.totals?.offerings ?? null} note="可搜尋的班次" />
    <StatTile label="跨學期課程" value={overview.totals?.courses ?? null} note="同校同課號合併" />
    <StatTile label="已收錄大專校院" value={overview.totals && overview.institutions ? `${displayValue(overview.totals.schools)} / ${displayValue(overview.institutions.length)}` : overview.totals?.schools ?? null} note={overview.institutions ? '已收錄／全臺校院' : undefined} />
    <StatTile label="已收錄學期" value={overview.totals?.terms.length ?? null} note={overview.totals?.terms[0] ? `最新學期 ${overview.totals.terms[0]}` : overview.totals ? '最新學期未公布' : undefined} />
  </StatRow>
  {#if !overview.totals}<p class="metadata">{down ? '課程資料庫暫時無法連線，搜尋與統計請稍後再試。' : '暫時無法取得統計，仍可使用搜尋。'}</p>{/if}
</section>

{#snippet courseTitle(course: RankedCourse)}
  <a class="course-title" href={href(course)}>{course.title}</a>
  {#if course.titleEn}<small lang="en">{englishTitle(course.titleEn)}</small>{/if}
{/snippet}

{#snippet metric(course: RankedCourse)}
  {@const value = metricValue(course)}
  {#if !unranked && course.enrolledTotal == null && value !== null}
    <span class="capacity-label">名額 {displayValue(value)} 名</span>
  {:else if value !== null}
    <span class="metric" data-estimate={course.enrolledTotal == null}>
      <BarCell {value} max={maximum} emphasis={course.enrolledTotal != null} />
    </span>
  {:else}
    <span class="unpublished"><span aria-hidden="true">—</span><span class="visually-hidden">人數與名額未公布</span></span>
  {/if}
{/snippet}

{#snippet latestValue(course: RankedCourse)}
  <strong>{displayValue(course.latest?.enrolled)}</strong>
  {#if course.latest && course.partial.has(course.latest.term)}<abbr title={partialTermLabel} aria-label={partialTermLabel}>＊</abbr>{/if}
{/snippet}

{#snippet changeValue(course: RankedCourse)}
  <strong class:up={course.change !== null && course.change > 0} class:down={course.change !== null && course.change < 0}>{course.change !== null && course.change > 0 ? '+' : ''}{displayValue(course.change)}</strong>
{/snippet}

<section class="home-section" id="ranking" aria-labelledby="ranking-title" aria-busy={rankingPending}>
  <SectionHeader id="ranking-title" title={rankingTitle} description={rankingDescription}>
    {#snippet actions()}
      <form id="ranking-filters" method="GET" action="/#ranking" class="rank-form" onchange={applySchool}>
        {#if overview.expanded}<input type="hidden" name="rank_limit" value="50" />{/if}
        {#if overview.overall}<input type="hidden" name="rank_view" value="overall" />{/if}
        <FilterSelect name="rank_school" label="排行範圍" allLabel="所有學校" value={overview.rankSchool}
          options={schools.map((school) => ({ value: school.slug, label: school.name }))} />
        <noscript><button class="button secondary">套用</button></noscript>
      </form>
    {/snippet}
  </SectionHeader>
  <div class="ranking-tools">
    {#if !overview.rankSchool}<nav class="ranking-views" aria-label="排行檢視">
      <span>排行檢視</span>
      <a class="button secondary" href={overview.diverse ? rankRetry : scopeHref} aria-current={overview.diverse ? 'true' : undefined}>跨校排行</a>
      <a class="button secondary" href={overview.diverse ? scopeHref : rankRetry} aria-current={!overview.diverse ? 'true' : undefined}>整體排行</a>
    </nav>{/if}
    <details class="ranking-method">
      <summary>ⓘ <span>計算方式</span></summary>
      {#if includesNchu}
        <p>{#if !nchuOnly}有固定課號的課程按同校同課號跨學期彙整。{/if}中興大學的選課號碼在不同學期可能代表不同課程，因此只合計同一學期、同一選課號碼的班次。</p>
      {/if}
      {#if unranked}
        <p>{#if !includesNchu}同校同課號跨學期彙整，{/if}僅計已公布的數字。未公布不視為零。</p>
      {:else}
        <p>{#if !nchuOnly}各校收錄期數與公布程度不同，開設多年或多班的課更容易上榜。{#if leadingSchool && !overview.rankSchool && !overview.diverse}本榜以{leadingSchool[0]}（{displayValue(leadingSchool[1])} 門）最多。{/if}{#if overview.diverse}從累計人次前 100 門中，每校最多取 2 門。本榜有 {displayValue(rows.length)} 門課、{displayValue(rankedSchools)} 校。{/if}各課最多顯示最近 10 個開課學期的數值。任一學期只收錄部分班次時，略過增減比較。{/if}排行目前{overview.includeNonAcademic ? '納入' : '排除'}零學分及行政活動。只公布名額的課另列在有修課人數的課之後。</p>
      {/if}
      <label class="rank-toggle"><input form="ranking-filters" type="checkbox" name="include_non_academic" value="true" checked={overview.includeNonAcademic} onchange={(event) => event.currentTarget.form?.requestSubmit()} />納入零學分及行政活動</label>
      <noscript><button type="submit" form="ranking-filters" class="button secondary">套用計算方式</button></noscript>
    </details>
    <span class="visually-hidden" role="status">{rankingPending ? '更新排行中…' : ''}</span>
  </div>

  {#if overview.rankings === null}
    <ErrorState title="暫時無法取得排行" retryHref={rankRetry} />
  {:else if !rows.length}
    <EmptyState title="還沒有可排行的課程" description="收錄開課資料後，這裡會顯示各課程的累計修課人數。">
      {#snippet action()}<a class="button secondary" href="/schools">看各校收錄狀態</a>{/snippet}
    </EmptyState>
  {:else}
    <p class="metadata rank-chart-key">{#if maximum > 0}累計條 0–{displayValue(maximum)} {unranked ? '名' : '人次'}。{/if}{#if hasCapacity && hasEnrollment}名額另標，不列入人次排行。{/if}{#if hasEnrollment && hasPartialTrend}＊＝{partialTermLabel}。{/if}—＝未公布或無法比較。</p>
    <div class="desktop-ranking">
      <DataTable caption={unranked ? rankingTitle : '累計修課人次與最近公布人數'} {columns} {rows}
        rowKey={(course) => course.latestOfferingId} rowHeaderColumn="course" pageStickyHead minWidth="42rem" maxHeight="none" scrollHint={false} showCaption={false}>
        {#snippet cell(course, column)}
          {#if column.id === 'rank'}<span class="rank-number">{displayValue(course.rank)}</span>
          {:else if column.id === 'course'}<div class="rank-title">{@render courseTitle(course)}</div>
          {:else if column.id === 'school'}<span class="school-meta">{course.schoolName} <small>{course.courseCode}</small></span>{#if course.lastOffered && course.lastOffered !== defaultTerm}<small class="rank-period">最近開課 {course.lastOffered}</small>{/if}{#if course.isDemo}<Badge label="示範" tone="demo" />{/if}
          {:else if column.id === 'terms'}{displayValue(course.terms)}
            {#if course.publishedCount < course.terms}<small class="rank-period">{course.publishedCount} 期有數值</small>{/if}
          {:else if column.id === 'enrollment'}{@render metric(course)}
          {:else if column.id === 'latest'}
            {@render latestValue(course)}
            {#if course.latest}<small class="rank-period">{course.latest.term}</small>{/if}
          {:else if column.id === 'change'}
            {@render changeValue(course)}
            <small class="rank-period">
              {#if course.change !== null && course.previous}<span>較 {course.previous.term}</span>{/if}
            </small>
          {/if}
        {/snippet}
      </DataTable>
    </div>
    <div class="rank-frame">
      {#snippet mobileRows(courses: RankedCourse[], start: number)}
      <ol class="mobile-ranking" start={start} aria-label={start === 1 ? rankingTitle : rankingTitle + '（續）'} role="list">
        {#each courses as course (course.latestOfferingId)}
          <li>
            {#if !unranked}<span class="rank-number" aria-label={course.rank === null ? '不列名次' : `第 ${course.rank} 名`}>{displayValue(course.rank)}</span>{/if}
            <div class="mobile-course">{@render courseTitle(course)}</div>
            <div class="rank-meta">
              <span>{course.schoolName}</span><code>{course.courseCode}</code><span>{course.terms} 學期</span>
              {#if course.lastOffered && course.lastOffered !== defaultTerm}<span>最近開課 {course.lastOffered}</span>{/if}
              {#if course.isDemo}<Badge label="示範" tone="demo" />{/if}
            </div>
            <div class="mobile-figures ui-tabular">
              <span class="mobile-total">
                {#if metricValue(course) !== null}
                  <span><small>{course.enrolledTotal == null ? '名額' : '累計'}</small> <strong>{displayValue(metricValue(course))}</strong> <small>{course.enrolledTotal == null ? '名' : '人次'}</small></span>
                  {#if unranked || course.enrolledTotal != null}<span class="mobile-metric" aria-hidden="true">{@render metric(course)}</span>{/if}
                {:else}<small class="unpublished">人數與名額未公布</small>{/if}
              </span>
              {#if hasEnrollment}
                <span class="mobile-latest">
                  <span><small>{course.latest?.term ?? '最近公布'}</small> {@render latestValue(course)}{#if course.latest} <small>人</small>{/if}</span>
                  {#if course.change !== null && course.previous}<small>較 {course.previous.term} {@render changeValue(course)}</small>{/if}
                </span>
              {/if}
            </div>
          </li>
        {/each}
      </ol>
      {/snippet}
      {@render mobileRows(compactRanking ? rows.slice(0, 5) : rows, 1)}
      {#if compactRanking}
        <details class="more-ranking">
          <summary><span class="show-ranking">展開前 {rows.length} 名</span><span class="hide-ranking">收合至前 5 名</span></summary>
          {@render mobileRows(rows.slice(5), 6)}
        </details>
      {/if}
      <div class="rank-footer">
        {#if hasEnrollment}<OverviewRankingValues courses={rows.filter((course) => course.enrolledTotal != null)} terms={trendTerms} />{/if}
        {#if rows.length >= 10 || overview.expanded}
          <a class="button text-action" href={rankHref}>{overview.expanded ? '顯示前 10 筆' : overview.diverse ? '多看各校課程' : '查看前 50 筆'} <span aria-hidden="true">→</span></a>
        {/if}
      </div>
    </div>
    {#if hasDemo}<p class="metadata">「示範」為合成資料，並非校方實際開課紀錄。</p>{/if}
  {/if}
</section>

<section class="home-section" id="coverage" aria-labelledby="coverage-title">
  <SectionHeader id="coverage-title" title="各校收錄摘要" />
  <p class="metadata">依匯入的學期統計，尚未收錄不代表沒有開課。<a href="/schools#sources">查看資料來源與統計口徑</a></p>
  {#if overview.institutions === null}
    <ErrorState title="暫時無法取得收錄狀態" retryHref="/#coverage" />
  {:else if coveredSchools.length}
    <p class="coverage-summary"><strong>{displayValue(deepCoverage.length)} 所</strong>涵蓋 4 個學期以上，<strong>{displayValue(recentCoverage.length)} 所</strong>收錄 1–3 個學期。</p>
    {#if recentCoverage.length}
      <details class="recent-coverage">
        <summary>查看收錄 1–3 個學期的學校（{displayValue(recentCoverage.length)} 所）</summary>
        <ul>
          {#each recentCoverage as school (school.slug)}
            <li><a href={schoolHref(school.slug)}>{school.name}</a> <span class="ui-tabular">{school.terms.join('、')}</span></li>
          {/each}
        </ul>
      </details>
    {/if}
    {#if deepCoverage.length}
      <div class="coverage-schools" style:--coverage-year-count={years.length}>
        <div class="coverage-key" role="group" aria-label="學年覆蓋圖例">
          <strong>收錄至少 4 學期</strong><span>每格一學年</span>
          {#each coverageLegend as { value, label } (value)}
            <span><span aria-hidden="true"><Heatstrip cells={[{ period: '學年', value }]} hatchPartial /></span>{label}</span>
          {/each}
        </div>
        <DataTable caption="收錄至少 4 學期的學校" columns={coverageColumns} rows={deepCoverage} rowKey={(school) => school.slug} rowHref={(school) => schoolHref(school.slug)} minWidth="0" maxHeight="none" scrollHint={false} showCaption={false}>
          {#snippet header(column)}
            {column.label}
            {#if column.id === 'years'}<Heatstrip cells={yearCoverage([], years)} yearTicks="only" />{/if}
          {/snippet}
          {#snippet cell(school, column)}
            {#if column.id === 'years'}
              <details class="coverage-terms">
                <summary aria-label={`查看${school.name}收錄學期，共 ${school.terms.length} 期`}><Heatstrip cells={yearCoverage(school.terms, years)} label={school.name} hatchPartial /></summary>
                <p><strong>{displayValue(school.offerings)} 班次</strong>，共 {school.terms.length} 期</p>
                <ul>{#each school.terms as term (term)}<li>{term}</li>{/each}</ul>
              </details>
            {:else if column.id === 'school'}
              <span class="coverage-name">{school.name}</span>
              {#if school.terms[0] !== overview.totals?.terms[0]}<small class="coverage-recent">截至 {school.terms[0]}</small>{/if}
            {:else}{displayValue(column.value?.(school))}{/if}
          {/snippet}
        </DataTable>
      </div>
    {/if}
    <a class="button secondary coverage-all" href="/schools?view=all#directory">查看全部 {displayValue(overview.institutions.length)} 所學校 →</a>
  {:else}
    <EmptyState title="尚未收錄學校課程" />
  {/if}
</section>

<style>
  .hero { display: flex; align-items: flex-start; gap: var(--space-4); }
  .hero img { flex: none; border-radius: var(--radius-panel); }
  .eyebrow { margin: 0 0 var(--space-1); color: var(--muted); font-size: var(--t-sm); font-weight: 500; }
  .eyebrow span { color: var(--brand-ink); }
  h1 { margin: 0; font-size: var(--t-hero); line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); text-wrap: balance; }
  .dek { margin: var(--space-2) 0 0; color: var(--ink-2); }
  .metadata a { position: relative; }
  .metadata a::after { content: ''; position: absolute; inset: 50% 0 auto; min-block-size: var(--target-min); transform: translateY(-50%); }
  .metadata { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); margin: var(--space-1) 0 0; color: var(--muted); font-size: var(--t-sm); }
  .search-panel { margin-block-start: var(--space-5); padding: var(--space-4); background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-panel); }
  .popular { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); align-items: center; margin-block-start: var(--space-2); color: var(--muted); font-size: var(--t-sm); }
  .popular a { display: inline-flex; align-items: center; min-height: var(--target-min); padding-inline: var(--space-3); border-radius: var(--radius-pill); background: var(--panel-raised); border: 1px solid var(--line); color: var(--brand-ink); font-weight: 500; text-decoration: none; }
  .popular a:hover { background: var(--brand-wash); }
  .home-section { display: grid; gap: var(--section-content-gap); margin-block-start: var(--section-gap); }
  .snapshot { margin-block-start: var(--space-5); }
  .snapshot-heading { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); }
  .snapshot-period { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1); margin: 0; color: var(--muted); font-size: var(--t-sm); }
  .rank-form { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); }
  .rank-toggle { display: inline-flex; align-items: center; gap: var(--space-1); min-height: var(--target-min); font-size: var(--t-sm); cursor: pointer; }
  .rank-toggle input { accent-color: var(--brand); }
  .rank-toggle:has(input:focus-visible) { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .ranking-tools { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .ranking-views { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-1); }
  .ranking-views > span { color: var(--muted); font-size: var(--t-sm); }
  .ranking-views [aria-current] { border-color: var(--brand-ring); background: var(--brand-wash); }
  .ranking-method summary { width: fit-content; align-content: center; min-height: var(--target-min); color: var(--brand-ink); cursor: pointer; font-size: var(--t-base); }
  .ranking-method p { max-width: 46rem; margin: 0; color: var(--muted); font-size: var(--t-base); }
  .button { display: inline-flex; justify-content: center; align-items: center; gap: var(--space-1); min-height: var(--target-min); padding-inline: var(--space-2); border: 1px solid transparent; border-radius: var(--radius-control); background: transparent; color: var(--brand-ink); font: 500 var(--t-base) / var(--leading-table) var(--font-sans); text-decoration: none; cursor: pointer; }
  .secondary { border-color: var(--control-line); }
  .button:hover { background: var(--brand-wash); }
  .mobile-ranking, .more-ranking { display: none; }
  .rank-chart-key { display: block; margin: 0; text-wrap: pretty; }
  .desktop-ranking { --table-pad-block: 0.25rem; }
  .rank-title { display: grid; min-width: 0; }
  .course-title { overflow-wrap: anywhere; }
  small, .rank-meta { color: var(--muted); font-size: var(--t-sm); font-weight: 450; }
  .rank-title small { overflow-wrap: anywhere; }
  .school-meta small { margin-inline: var(--space-1); font-family: var(--font-mono); }
  .rank-number { color: var(--muted); font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
  .rank-period { display: block; }
  .up { color: var(--up); }
  .down { color: var(--down); }
  abbr { text-decoration: none; }
  .metric { display: flex; align-items: center; justify-content: end; gap: var(--space-2); white-space: nowrap; }
  .metric :global(.bar-cell) { --bar-cell-track-size: clamp(2rem, 7vw, 5.5rem); width: min(100%, 9rem); }
  .capacity-label { color: var(--muted); font-size: var(--t-xs); }
  .metric[data-estimate='true'] :global(.fill) { background: repeating-linear-gradient(125deg, var(--brand) 0 2px, transparent 2px 4px); }
  .unpublished { color: var(--muted); }
  .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .recent-coverage summary, .recent-coverage a { min-block-size: var(--target-min); align-content: center; color: var(--brand-ink); font-weight: 500; }
  .recent-coverage summary { cursor: pointer; }
  .recent-coverage a { display: inline-block; }
  .recent-coverage ul { list-style: none; padding: 0; margin: 0; }
  .recent-coverage li { display: flex; align-items: center; flex-wrap: wrap; gap: 0 var(--space-3); border-block-start: 1px solid var(--line); color: var(--ink-2); }
  .coverage-summary { margin: 0; color: var(--ink-2); text-wrap: pretty; }
  .coverage-key { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin-block-end: var(--space-1); color: var(--ink-2); font-size: var(--t-sm); }
  @media (min-width: 45.01rem) { .coverage-key { justify-content: end; } }
  .coverage-key > span { display: inline-flex; align-items: center; gap: var(--space-1); }
  .coverage-schools { --table-pad-block: 0; --heatstrip-cell-size: clamp(.75rem, 2.2vw, 1.75rem); --heatstrip-gap: 3px; --coverage-year-width: calc(var(--coverage-year-count) * (var(--heatstrip-cell-size) + var(--heatstrip-gap)) + 3rem); }
  .coverage-key > span > span { --heatstrip-cell-size: .75rem; }
  .coverage-schools :global(.ticks) { margin-inline-start: 1.25rem; margin-block: .125rem .25rem; }
  .coverage-schools :global(.row-link) { display: flex; align-items: start; flex-direction: column; justify-content: center; gap: 0; }
  .coverage-terms summary { min-block-size: var(--target-min); align-content: center; color: var(--brand-ink); cursor: pointer; }
  .coverage-terms summary :global(.strip) { display: inline-flex; vertical-align: middle; }
  .coverage-terms p { margin: 0 0 var(--space-1); color: var(--ink-2); }
  .coverage-terms ul { display: flex; flex-wrap: wrap; gap: var(--space-1); margin: 0 0 var(--space-2); padding: 0; list-style: none; font-size: var(--t-sm); }
  .coverage-terms li { padding-inline: var(--space-1); border-radius: var(--radius-control); background: var(--chip); }
  .coverage-schools :global(tbody tr) { position: relative; }
  .coverage-schools :global(tbody th.sticky) { position: static; box-shadow: none; }
  .coverage-name { text-wrap: balance; }
  .coverage-recent { display: block; }
  .rank-frame { min-width: 0; }
  .rank-footer { display: grid; align-items: start; grid-template-columns: minmax(0, 1fr) auto; gap: 0 var(--space-1); }
  .rank-footer :global(details) { margin: 0; min-width: 0; }
  .rank-footer :global(details[open]) { grid-column: 1 / -1; }
  .rank-footer > a { grid-column: 2; }
  .summary-jump { display: inline-flex; align-items: center; min-block-size: var(--target-min); margin-inline-start: auto; font-size: var(--t-sm); }
  .coverage-all { justify-self: start; }
  .search-shortcuts { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-1) var(--space-3); }
  .search-shortcuts .metadata { margin: 0; }
  .search-shortcuts button { cursor: pointer; }
  @media (max-width: 45rem) {
    .desktop-ranking { display: none; }
    .mobile-course small { display: none; }
    .mobile-ranking { display: grid; margin: 0; padding: 0; list-style: none; }
    .rank-frame { border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel-raised); }
    .rank-footer { border-block-start: 1px solid var(--line); padding: 0 var(--space-2); }
    .mobile-ranking li { position: relative; display: grid; grid-template-columns: 1rem minmax(0, 1fr); column-gap: var(--space-2); align-items: center; padding: 2px var(--space-3); }
    .mobile-ranking li + li { border-top: 1px solid var(--line); }
    .more-ranking { display: block; border-block-start: 1px solid var(--line); }
    .more-ranking summary { width: fit-content; min-height: var(--target-min); padding-inline: var(--space-3); align-content: center; color: var(--brand-ink); font-size: var(--t-base); font-weight: 500; cursor: pointer; }
    .more-ranking[open] .show-ranking, .more-ranking:not([open]) .hide-ranking { display: none; }
    .mobile-ranking li:not(:has(.rank-number)) { grid-template-columns: 0 minmax(0, 1fr); column-gap: 0; }
    .mobile-ranking li:not(:has(.rank-number)) .mobile-course { grid-column: 2; }
    .mobile-figures:not(:has(.mobile-latest)) { grid-template-columns: 1fr; }
    .mobile-ranking .rank-number { justify-self: end; font-size: var(--t-base); }
    .mobile-course { font-size: var(--t-md); font-weight: 650; line-height: var(--leading-tight); }
    .mobile-course { padding-block: var(--space-1); }
    .mobile-course a::after { content: ''; position: absolute; inset: 0; }
    .mobile-course a:focus-visible { outline: none; }
    .mobile-course a:focus-visible::after { inset: calc(var(--focus-offset) * 2); outline: var(--focus-ring); outline-offset: var(--focus-offset); }
    .mobile-ranking li:has(a:is(:hover, :focus-visible)) { background: var(--hover-row); }
    .mobile-figures { grid-column: 2; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); padding-block: var(--space-1); line-height: 1.25; }
    .mobile-total, .mobile-latest { display: grid; align-content: start; justify-items: end; text-align: end; }
    .rank-meta { grid-column: 2 / -1; display: flex; flex-wrap: wrap; column-gap: var(--space-2); overflow-wrap: anywhere; line-height: 1.35; }
    .rank-meta code { font-family: var(--font-mono); }
    .mobile-metric { display: block; width: 3.25rem; margin-block-start: .3rem; }
    .mobile-metric :global(.bar-cell > .ui-tabular) { display: none; }
    .mobile-metric .metric :global(.bar-cell) { --bar-cell-track-size: 100%; width: 100%; }
    .mobile-metric .metric :global(.track) { block-size: 4px; }
    .coverage-schools { --heatstrip-cell-size: min(10px, calc((100vw - 10.5rem) / var(--coverage-year-count) - 1px)); --heatstrip-gap: 1px; --heatstrip-empty-line: var(--muted); }
    .coverage-schools :global(.numeric) { display: none; }
    .coverage-name { font-size: var(--t-sm); }
  }
  @media (max-width: 37rem) {
    .hero { gap: var(--space-2); }
    .hero img { width: 36px; height: 36px; }
    h1 { font-size: var(--t-2xl); text-wrap: initial; }
    .search-panel { padding: var(--space-3); }
    .search-shortcuts { column-gap: var(--space-1); }
    .popular { gap: var(--space-1); }
    .popular a { padding-inline: var(--space-2); }
    .snapshot { gap: var(--space-2); }
    .snapshot :global(.tile) { padding: var(--space-2); }
    .snapshot :global(.tile dd) { margin-block-start: 0; font-size: var(--t-xl); }
    .snapshot :global(.tile p) { min-block-size: 1lh; }
    .snapshot-heading { column-gap: var(--space-2); }
  }
  @container page (max-width: 18rem) {
    .home-section { grid-template-columns: minmax(0, 1fr); }
    .rank-form { min-inline-size: 0; max-inline-size: 100%; }
  }
</style>
