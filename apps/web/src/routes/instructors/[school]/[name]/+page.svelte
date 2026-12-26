<script lang="ts">
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { importedAt, shortImportedAt } from '$lib/format';
  import { departmentHref, instructorHref, overviewSearchHref, schoolHref } from '$lib/overview-paths';
  import { meanRating, publishedEnrollment } from '$lib/schools-offerings';
  import SchoolsOfferingTable from '$lib/schools-offering-table.svelte';
  import SchoolsInstructorDiscussions from '$lib/schools-instructor-discussions.svelte';
  import SchoolsTeachingHistory from '$lib/schools-teaching-history.svelte';
  import SchoolsSectionLinks from '$lib/schools-section-links.svelte';
  import SearchReturnLink from '$lib/search-return-link.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import FilterChip from '$lib/ui/FilterChip.svelte';
  import FilterBar from '$lib/ui/FilterBar.svelte';
  import FilterSelect from '$lib/ui/FilterSelect.svelte';
  import Pagination from '$lib/ui/Pagination.svelte';
  import SectionHeader from '$lib/ui/SectionHeader.svelte';
  import StatRow from '$lib/ui/StatRow.svelte';
  import StatTile from '$lib/ui/StatTile.svelte';
  import { changeQuery, displayValue } from '$lib/ui/format';
  import '$lib/schools-browse.css';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let instructor = $derived(data.instructor);
  let summary = $derived(instructor.summary);
  let base = $derived(instructorHref(instructor.school, instructor.name));
  let filtered = $derived(Boolean(data.term || data.year || data.courseCode));
  let truncated = $derived(data.listed < summary.offerings);
  let enrollment = $derived(publishedEnrollment(data.trends));
  let rating = $derived(meanRating(data.summaryRatings));
  let checkedCourses = $derived([...data.summaryRatings.values()].filter((value) => value !== null).length);
  let ratingNote = $derived(checkedCourses
    ? `${displayValue(checkedCourses)} 門中，${displayValue(data.ratedCourses.length)} 門有評價`
    : '暫未取得課評');
  const sortOptions = [{ value: 'newest', label: '新學期優先' }, { value: 'oldest', label: '舊學期優先' }];
  let span = $derived(summary.terms.length > 1 ? `${summary.terms.at(-1)} 至 ${summary.terms[0]}` : summary.terms[0]);
  let termOptions = $derived([...new Set([...data.listedTerms, ...(data.term ? [data.term] : [])])].map((value) => ({ value, label: value })));
  let courseOptions = $derived(data.courseCode && !data.courses.some(({ value }) => value === data.courseCode)
    ? [...data.courses, { value: data.courseCode, label: data.courseCode }]
    : data.courses);
  let ratedCourses = $state<HTMLDetailsElement>();
  let enhancedFilters = $state(false);
  let openedAt = 0;
  onMount(() => { enhancedFilters = true; openedAt = history.length; });

  /** History back keeps the course page's scroll position when it is the previous page; otherwise the
   *  link opens the section like any link (and works without JavaScript or after a reload). */
  function backToCourse(event: MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const previous = document.referrer ? new URL(document.referrer, location.href) : null;
    // Any step taken on this page since (a filter, a jump link) means「上一頁」 is no longer the course.
    if (history.length < 2 || history.length !== openedAt || !data.from || previous?.pathname !== `/courses/${data.from.id}` || previous.origin !== location.origin) return;
    event.preventDefault();
    history.back();
  }

  /** Every filter applies as soon as it changes, on every viewport; without JavaScript the <noscript> button submits. */
  function submitFilter(event: Event & { currentTarget: HTMLSelectElement }) {
    event.currentTarget.form?.requestSubmit();
  }

  /** Narrowing the list keeps the way back to the course or comparison this page was opened from. */
  let fromId = $derived(data.from?.id ?? data.compare?.historyId);
  let origin = $derived<Record<string, string>>({ ...(fromId ? { from: fromId } : {}), ...data.compare?.fields });
  function listHref(params: Record<string, string> = {}) {
    const query = new URLSearchParams({ ...params, ...origin }).toString();
    return `${base}${query ? `?${query}` : ''}#offerings`;
  }
  const ratedCourseHref = (code: string) => listHref({ course: code });
  const yearOfferingsHref = (course: string, year: string) => listHref({ course, year });
  let chipUrl = $derived(new URL(changeQuery(new URL('#offerings', page.url), (params) => params.delete('page')), page.url));
</script>

<svelte:head><title>{instructor.name} · {instructor.schoolName}｜UniCourse</title></svelte:head>

<div class="browse-page instructor-page">
  <div class="crumbs-row">
  <nav class="browse-crumbs" aria-label="所在位置">
    <a href="/">查課</a><span aria-hidden="true">/</span><a href="/schools">學校</a><span aria-hidden="true">/</span><a href={schoolHref(instructor.school)}>{instructor.schoolName}</a><span aria-hidden="true">/</span><span aria-current="page">{instructor.name}</span>
  </nav>
    <span class="return-links">
      {@render compareLink()}
      {#if data.from}<a class="back-course" href={`/courses/${data.from.id}${data.compare?.course ?? ''}`} onclick={backToCourse}><span aria-hidden="true">←</span> 回到 {data.from.title}<span class="back-meta">（{data.from.term}{#if data.from.classCode}{` 班次 ${data.from.classCode}`}{/if}）</span></a>
      {:else if data.compare?.historyId}<a class="back-course" href={`/courses/${data.compare.historyId}${data.compare.course}`}><span aria-hidden="true">←</span> 回到原班次</a>{/if}
      <SearchReturnLink fallback={{ href: overviewSearchHref({ query: instructor.name, school: instructor.school, term: 'all' }), label: `搜尋${instructor.name}的課` }} />
    </span>
  </div>
  <header class="browse-head" id="instructor-top" tabindex="-1">
    <div class="browse-stack">
      <h1>{instructor.name}</h1>
      <p class="browse-dek"><span>{instructor.schoolName}・同校同名教師合併顯示</span>{#if span}<span>{span} 授課</span>{/if}
        {#if data.updatedAt}<span>更新於 <time datetime={data.updatedAt} title={importedAt(data.updatedAt)}>{shortImportedAt(data.updatedAt)}</time>・臺北時間</span>{/if}</p>
    </div>
  </header>
  <SchoolsSectionLinks sections={[
    { id: 'history', label: '歷年授課' },
    { id: 'offerings', label: '開課列表' },
    { id: 'discussions', label: data.externalReviews?.posts.length ? '外站討論' : '外站搜尋' }
  ]} />

  <div class="browse-compact-stats instructor-stats">
    <StatRow label="歷年授課與課程評價">
      <StatTile label="歷年開課" value={summary.offerings} unit="班">
        {#snippet detail()}<span class="course-count">{displayValue(summary.courses)} 門課</span>{/snippet}
      </StatTile>
      <StatTile label="授課學期" value={summary.terms.length} unit="期" />
      <StatTile label="累計修課" value={enrollment} unit="人次" note={enrollment !== null ? '僅計已公布' : data.trends === null ? '暫未取得' : '未公布人數'} />
      {#if data.ratedCourses.length === 1}
        {@const course = data.ratedCourses[0]}
        <a class="rating-tile" href={ratedCourseHref(course.courseCode)} title={`查看「${course.title}」班次與課程評價`}>
          {@render ratingTile()}
        </a>
      {:else if data.ratedCourses.length > 1}
        <a class="rating-tile" href="#rated-courses" onclick={() => { if (ratedCourses) ratedCourses.open = true; }}>
          {@render ratingTile()}
        </a>
      {:else}
        {@render ratingTile()}
      {/if}
    </StatRow>
    {#if summary.departments.length}
      <details class="instructor-units">
        <summary>查看 {displayValue(summary.departments.length)} 個開課單位</summary>
        <p class="browse-inline browse-note">{#each summary.departments as department (department)}<a href={departmentHref(instructor.school, department)}>{department}</a>{/each}</p>
      </details>
    {/if}
  </div>
  <section class="browse-stack instructor-section history-section" aria-labelledby="history">
    <SectionHeader title="歷年授課" id="history" />
    {#if truncated}<p class="browse-note">各課程的學年統計僅計入最近 {displayValue(data.listed)} 班；下方可查看完整的各學期總數。</p>{/if}
    <SchoolsTeachingHistory periods={data.matrix.periods} rows={data.matrix.rows} trends={data.trends} {yearOfferingsHref} />
  </section>

  <section class="browse-stack instructor-section offering-section" aria-labelledby="offerings">
    <SectionHeader title={data.year ? `${data.year} 學年開課列表（${displayValue(data.matched)} 班）` : `開課列表（${displayValue(data.listed)} 班）`} id="offerings" />
    {@render offeringFilters()}
    <!-- Again where the filters leave the reader, far below the top of the page. -->
    {@render compareLink()}
    {#if data.ratedCourses.length > 1}
      <details class="rating-courses" id="rated-courses" bind:this={ratedCourses}>
        <summary>查看有評價的課程</summary>
        <ul>{#each data.ratedCourses as course (course.id)}
          <li><a href={ratedCourseHref(course.courseCode)}>{course.title} · <span class="rating-tail">{course.average.toFixed(1)} 分／{displayValue(course.count)} 則 →</span></a></li>
        {/each}</ul>
      </details>
    {/if}
    {#if truncated}<p class="browse-note">這裡可篩選最近 {displayValue(data.listed)} 班（共 {displayValue(summary.offerings)} 班）。<a href={`/?${new URLSearchParams({ school: instructor.school, term: 'all', q: instructor.name })}`}>按教師姓名查找較早班次</a></p>{/if}
    {#if data.rows.length}
      {#if data.totalPages > 1 || filtered}<p class="browse-note">{#if data.totalPages > 1}第 {displayValue(data.firstRow)}–{displayValue(data.firstRow + data.rows.length - 1)} 班，{/if}{filtered ? '符合' : '共'} {displayValue(data.matched)} 班</p>{/if}
      <div class="offering-list">
      <!-- One set of column names for the whole list; each row keeps its own for screen readers. -->
      <div class="list-head" aria-hidden="true"><span>班次</span><div><span>時間地點</span><span>學分</span><span>修課／名額</span></div></div>
      <SchoolsOfferingTable offerings={data.rows} groupTerms={data.termsByCourse} ratings={data.summaryRatings} mode="instructor" caption="授課班次" oldestFirst={data.oldestFirst} showTerm saveable selfName={instructor.name} />
      </div>
      <Pagination url={new URL('#offerings', page.url)} page={data.page} totalPages={data.totalPages} label="授課班次分頁" />
    {:else}
      <EmptyState title="沒有符合條件的開課班次" description={truncated ? '這個條件在已列出的班次中沒有結果。' : '試試其他學期或課程。'}>
        {#snippet action()}<a href={listHref()}>清除篩選</a>{/snippet}
      </EmptyState>
    {/if}
  </section>

  <div class="instructor-section discussion-section">
    <SchoolsInstructorDiscussions reviews={data.externalReviews} courseReviews={data.courseReviews} searchQuery={`${instructor.name} ${instructor.schoolName}`} retryHref={`${page.url.pathname}${page.url.search}#discussions`} />
  </div>
  <a class="back-to-top" href="#instructor-top">↑ 回到頂端</a>
</div>

{#snippet compareLink()}
  {#if data.compare}<a class="back-course" href={data.compare.href}><span aria-hidden="true">←</span> 回到並排比較<span class="back-meta">（{data.compare.label}）</span></a>{/if}
{/snippet}

{#snippet ratingTile()}
  <StatTile label={data.ratedCourses.length ? '課程評價（跨班） →' : '課程評價（跨班）'} value={checkedCourses ? rating.count : null} unit="則"
    note={rating.count === 0 && checkedCourses ? `已查 ${displayValue(checkedCourses)} 門課` : ratingNote}>
    {#snippet detail()}
      {#if rating.count}<span class="rating-value">★ {rating.mean} 分{#if rating.count < 3} · 樣本少{/if}</span>{/if}
    {/snippet}
  </StatTile>
{/snippet}

{#snippet appliedFilters()}
  {#if data.year}<FilterChip url={chipUrl} name="year" label={`${data.year} 學年`} />{/if}
  {#if data.term}<FilterChip url={chipUrl} name="term" label={`${data.term} 學期`} />{/if}
  {#if data.courseCode}<FilterChip url={chipUrl} name="course" label={courseOptions.find(({ value }) => value === data.courseCode)?.label ?? data.courseCode} />{/if}
{/snippet}

{#snippet offeringFilters()}
  <div class="instructor-filters" data-sveltekit-keepfocus>
    <FilterBar action={`${base}#offerings`} label="開課列表篩選" hidden={{ ...(data.year ? { year: data.year } : {}), ...origin }} clearHref={filtered || data.oldestFirst ? listHref() : undefined} chips={filtered ? appliedFilters : undefined}>
      <FilterSelect name="term" label="學期" value={data.term} options={termOptions} onchange={submitFilter} />
      <FilterSelect name="course" label="課程" value={data.courseCode} options={courseOptions} onchange={submitFilter} />
      <FilterSelect name="sort" label="分組排序" allLabel={null} value={data.oldestFirst ? 'oldest' : 'newest'} options={sortOptions} onchange={submitFilter} />
      {#if enhancedFilters}<p class="browse-note filter-hint">變更選項後更新班次</p>{/if}
      <noscript><button class="noscript-apply" type="submit">套用</button></noscript>
    </FilterBar>
  </div>
{/snippet}

<style>
  .instructor-page { --t-sm: max(13px, .75rem); --t-xs: max(13px, .6875rem); gap: var(--space-3); margin-block-start: calc(-1 * var(--space-3)); }
  .browse-head .browse-stack { gap: var(--space-1); }
  .instructor-stats :global(.tile) { min-block-size: 100%; padding-block: var(--space-2); }
  .rating-tile { display: grid; color: inherit; text-decoration: none; border-radius: var(--radius-panel); }
  .rating-tile :global(dt) { color: var(--brand-ink); }
  .rating-tile:is(:hover, :focus-visible) :global(.tile) { border-color: var(--brand); }
  .course-count, .rating-value { color: var(--ink-2); font-variant-numeric: tabular-nums; }
  .rating-value { white-space: normal; }
  .rating-courses summary, .rating-courses a { min-block-size: var(--target-min); align-content: center; color: var(--brand-ink); }
  .rating-courses summary { width: fit-content; cursor: pointer; }
  .rating-courses a { display: inline-block; }
  .rating-tail { white-space: nowrap; }
  .rating-courses ul { margin: 0; padding-inline-start: var(--space-5); }
  .return-links { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); }
  .offering-section > .back-course { justify-self: start; }
  .back-meta { color: var(--ink-2); font-weight: 500; }
  /* One inline run, so the underline is one piece; the padding keeps a 44 px target. */
  .back-course { display: inline-block; padding-block: calc((var(--target-min) - 1.45em) / 2); color: var(--brand-ink); font-size: var(--t-sm); font-weight: 500; line-height: 1.45; }
  /* The way back to the course sits directly under the breadcrumb on every viewport. */
  .crumbs-row { display: grid; justify-items: start; gap: 0; min-width: 0; }
  .instructor-page .crumbs-row + .browse-head { margin-block-start: calc(-1 * var(--space-2)); }
  .instructor-page :global(:is(#instructor-top, #history, #offerings, #discussions, #rated-courses)) { scroll-margin-block-start: 4.5rem; }
  .instructor-section { margin-block-start: var(--space-3); padding-block-start: var(--space-4); border-block-start: 1px solid var(--line); }
  .instructor-page :global(.browse-note) { text-wrap: pretty; }
  .instructor-page :global(.state .action a) { display: inline-flex; align-items: center; min-block-size: var(--target-min); min-inline-size: var(--target-min); }
  .instructor-page :global(.section-header p) { text-wrap: balance; }
  .back-to-top { display: inline-grid; align-items: center; justify-self: start; min-block-size: var(--target-min); }
  .instructor-units p { margin-block-end: var(--space-2); }
  .instructor-units summary { min-block-size: var(--target-min); cursor: pointer; align-content: center; width: fit-content; color: var(--brand-ink); font-size: var(--t-base); font-weight: 500; }
  .instructor-units a { display: inline-grid; align-items: center; min-block-size: var(--target-min); min-inline-size: var(--target-min); }
  .filter-hint { align-self: center; margin: 0; }
  /* FilterBar's own 套用 button is replaced by auto-apply plus the <noscript> button. */
  .instructor-filters :global(.actions button) { display: none; }
  .instructor-filters :global(.actions:not(:has(a))) { display: none; }
  .noscript-apply {
    display: inline-flex; align-items: center; justify-content: center; min-block-size: var(--target-min); padding: 0 var(--space-3);
    border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--ink);
    font: inherit; font-weight: 500; cursor: pointer;
  }
  .noscript-apply:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .instructor-filters :global(.field) { flex: 0 1 auto; }
  .instructor-filters :global(select[name='course']) { min-inline-size: 0; max-inline-size: min(40vw, 14rem); }
  .offering-list { container: offerings / inline-size; display: grid; grid-template-columns: minmax(0, 1fr); }
  .list-head { display: none; }
  /* Wide: one pinned header names the columns and each section is a single row under it. */
  @container offerings (min-width: 56rem) {
    .list-head, .offering-list :global(.section-summary) { grid-template-columns: minmax(12rem, 1fr) minmax(0, 2.6fr) 8rem; gap: 0 var(--space-4); }
    .list-head { order: 1; position: sticky; inset-block-start: var(--shell-height); z-index: 2; display: grid; padding: var(--space-1) calc(var(--space-3) + 1px); border: 1px solid var(--line); border-radius: var(--radius-card) var(--radius-card) 0 0; background: var(--table-head); color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
    .list-head > div, .offering-list :global(.section-summary .facts) { display: grid; grid-template-columns: minmax(11rem, 1.8fr) minmax(6.5rem, .8fr) minmax(8.5rem, 1fr); gap: 0 var(--space-4); }
    .offering-list :global(.instructor-list) { order: 2; border-block-start: 0; border-radius: 0 0 var(--radius-card) var(--radius-card); }
    .offering-list :global(.section-summary .facts) { grid-area: 1 / 2; padding-block-start: var(--space-1); }
    .offering-list :global(.section-summary .actions) { grid-area: 1 / 3; }
    .offering-list :global(.section-summary .fact > dt) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
  :global(html[data-large-text]) .list-head { position: static; }
  @media (min-width: 40.0625rem) {
    .filter-hint { order: 1; }

    .instructor-page { grid-template-areas: 'crumbs crumbs' 'heading links' 'stats stats' 'history history' 'offerings offerings' 'discussions discussions' 'top top'; grid-template-columns: minmax(0, 1fr) auto; }
    .crumbs-row { grid-area: crumbs; }
    .browse-head { grid-area: heading; }
    .instructor-stats { grid-area: stats; }
    .instructor-section { margin-block-start: var(--space-1); }
    .history-section { grid-area: history; }
    .offering-section { grid-area: offerings; }
    .discussion-section { grid-area: discussions; }
    .back-to-top { grid-area: top; }
  }
  @media (max-width: 40rem) {
    .browse-crumbs a { min-inline-size: var(--target-min); justify-content: center; }
    .browse-head { gap: var(--space-1); }
    .instructor-stats :global(.stat-row) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .instructor-stats :global(.detail) { margin-inline-start: 0; }
    .instructor-filters :global(form) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start; }
    .instructor-filters :global(.field) { min-inline-size: 0; }
    .instructor-filters :global(.field select) { min-inline-size: 0; max-inline-size: 100%; }
    .instructor-filters :global(.actions:has(a)) { display: contents; }
    .instructor-filters :global(.actions a), .filter-hint, .noscript-apply { grid-column: 1 / -1; justify-self: start; }
  }
  @media (max-width: 39rem) {
    .instructor-page :global(:is(#instructor-top, #history, #offerings, #discussions, #rated-courses)) { scroll-margin-block-start: 3rem; }
  }
  @media (39rem < width <= 40rem) {
    .instructor-page :global(:is(#instructor-top, #history, #offerings, #discussions, #rated-courses)) { scroll-margin-block-start: 7.5rem; }
  }
</style>
