<script lang="ts">
  import type { Offering, RatingStats } from '@unicourse/api-client';
  import { isHttpUrl, requirement, weekday } from '$lib/format';
  import { instructorHref } from '$lib/overview-paths';
  import ClockText from '$lib/clock-text.svelte';
  import { meetings, periodTimes, scheduleSlots, sharedRoom } from '$lib/schedule';
  import { nearlyFull } from '$lib/course-history';
  import SeatFigure from '$lib/seat-figure.svelte';
  import { reportedCapacity } from '$lib/schools-offerings';
  import Badge from '$lib/ui/Badge.svelte';
  import DataTable from '$lib/ui/DataTable.svelte';
  import { displayValue } from '$lib/ui/format';
  import { offeringLabel } from '$lib/shortlist-format';
  import ShortlistToggle from '$lib/shortlist-toggle.svelte';
  import SectionSummary from '$lib/section-summary.svelte';
  import type { TableColumn } from '$lib/ui/types';

  interface Props {
    offerings: Offering[];
    mode: 'department' | 'instructor';
    caption: string;
    ratings: ReadonlyMap<string, RatingStats | null>;
    showTerm: boolean;
    oldestFirst?: boolean;
    order?: { column: string; direction: 'ascending' | 'descending' };
    groupTerms?: ReadonlyMap<string, readonly (readonly [string, number])[]>;
    /** A compact 加入候選 toggle per section, like the search results (instructor lists: newest term only). */
    saveable?: boolean;
    /** The instructor whose page this is: their name is not linked (co-teachers are). */
    selfName?: string;
  }

  let { offerings, mode, caption, ratings, showTerm, oldestFirst = false, order, groupTerms, saveable = false, selfName }: Props = $props();
  /** Only sections of the newest listed term get 加入 here; older ones are history (their course page still can). */
  let latestTerm = $derived(offerings.reduce((latest, { term }) => (term > latest ? term : latest), ''));
  const courseHref = (row: Offering) => `/courses/${row.id}`;
  const termColumn: TableColumn<Offering> = { id: 'term', label: '學期', value: (row) => row.term, sortable: true, width: '4.5rem' };
  const gradeColumn: TableColumn<Offering> = { id: 'grade', label: '年級', value: (row) => row.grade, align: 'center', width: '3.5rem' };
  let groups = $derived.by(() => {
    const grouped = new Map<string, Offering[]>();
    for (const row of offerings) {
      const key = row.courseCode;
      const group = grouped.get(key);
      if (group) group.push(row);
      else grouped.set(key, [row]);
    }
    return [...grouped.values()];
  });
  /** Long groups show their first two sections; the rest sit behind 「另 N 班」 — the same on every viewport. */
  const previewSize = (group: Offering[]) => group.length > 5 ? 2 : group.length;
  const listId = $props.id();
  /** Said once above the list instead of on every row. */
  let allDemo = $derived(offerings.length > 1 && offerings.every(({ isDemo }) => isDemo));

  let mostlyUnpublishedCapacity = $derived(
    offerings.length >= 4 && offerings.filter((row) => reportedCapacity(row) === null).length > offerings.length * .75
  );
  const credits = (row: Offering) => row.credits == null ? null : `${row.credits} 學分`;
  const category = (row: Offering) => requirement({ ...row, requirementText: null }) ?? requirement(row);
  const sourceCode = (row: Offering) => row.sourceId !== row.courseCode && row.sourceId !== row.classCode ? row.sourceId : null;
  let hasSourceCodes = $derived(mode === 'department' && offerings.some(sourceCode));
  function officialSourceHref(row: Offering) {
    const capacity = reportedCapacity(row);
    if (capacity != null && capacity > 0 && row.enrolled != null && row.enrolled >= capacity * nearlyFull && isHttpUrl(row.sourceUrl)) {
      return row.sourceUrl;
    }
  }
  /** Department table columns; the instructor list uses SectionSummary rows instead. */
  let columns = $derived<TableColumn<Offering>[]>([
    { id: 'course', label: '課程', width: 'min(30%, 18rem)', value: (row) => row.title, sortable: true },
    ...(showTerm ? [termColumn] : []),
    { id: 'teachers', label: '授課教師', width: saveable ? '9rem' : '12rem' },
    ...(offerings.some(({ grade }) => grade) ? [gradeColumn] : []),
    { id: 'category', label: '學分／類別', width: '8.75rem' },
    { id: 'enrollment', label: '修課／名額', sortable: true, sortValue: (row) => row.enrolled, numeric: true, width: '13.5rem' },
    { id: 'schedule', label: '時間地點' },
    ...(saveable ? [{ id: 'save', label: '候選', align: 'end' as const, width: '6rem' }] : [])
  ]);

  /** A past section in one line: weekdays and periods, and the room once. Its full times are on its own page. */
  function pastSchedule(row: Offering) {
    const slots = meetings(row);
    if (!slots.length || slots.some((slot) => typeof slot === 'string')) return undefined;
    const known = slots.filter((slot) => typeof slot !== 'string');
    const rooms = [...new Set(known.map(({ location }) => location ?? ''))];
    if (rooms.length > 1) return undefined;
    return [[known.map(({ day, periods }) => `${weekday(day)} 第 ${periodTimes(row.school, row.term, periods).periods.join('、')} 節`).join('，'), rooms[0]].filter(Boolean).join(' · ')];
  }

  function groupLabel(group: Offering[]) {
    const row = group[0];
    const terms = groupTerms?.get(row.courseCode);
    if (!terms || group.length < 2) return undefined;
    const sorted = group.map(({ term }) => term).sort();
    const total = terms.reduce((sum, [, count]) => sum + count, 0);
    const range = sorted[0] !== sorted.at(-1) ? `${sorted[0]} 至 ${sorted.at(-1)}` : sorted[0];
    const departments = [...new Set(group.map(({ department }) => department).filter(Boolean))];
    const facts = new Set(group.map((row) => JSON.stringify([row.credits, requirement(row)])));
    const unit = departments.length > 1 ? `${departments[0]}等 ${displayValue(departments.length)} 個單位` : departments[0];
    return {
      title: row.title,
      code: row.courseCode,
      unit,
      count: group.length < total ? `本頁 ${displayValue(group.length)}／共 ${displayValue(total)} 班` : `${displayValue(group.length)} 班`,
      range,
      /** Said in the heading when every section agrees, and then not again on each row. */
      facts: group.length === total && facts.size === 1 ? [credits(row) ?? '學分未公布', requirement(row)].filter(Boolean).join('・') : '',
      oneUnit: departments.length < 2
    };
  }
</script>

{#snippet classIds(row: Offering, showClass = true, showSource = true)}
  {#if showClass && row.classCode}<span>{row.classCode} 班</span>{/if}
  {#if showSource && sourceCode(row)}
    <span>選課 <span class="ui-tabular">{sourceCode(row)}</span></span>
  {/if}
{/snippet}

{#snippet teacherNames(school: string, names: string[])}
  {#each names as name, index (index)}
    <a class="teacher-link" href={instructorHref(school, name)} aria-label={name.trim()}><span>{name.trim()}</span>{#if index < names.length - 1}<span class="teacher-separator" aria-hidden="true">、</span>{/if}</a>
  {/each}
{/snippet}

{#snippet teachers(row: Offering)}
  {#if row.instructors.length}
    <div class="teacher-list">{@render teacherNames(row.school, row.instructors.slice(0, 2))}</div>
    {#if row.instructors.length > 2}<details class="teachers"><summary>另 {row.instructors.length - 2} 位</summary><div class="teacher-list">{@render teacherNames(row.school, row.instructors.slice(2))}</div></details>{/if}
  {:else}<span class="publication-note" title="校方未列教師">校方未列教師</span>{/if}
{/snippet}


{#snippet enrollment(row: Offering, source = false)}
  {@const capacity = reportedCapacity(row)}
  <span class="enrollment">
    <SeatFigure enrolled={row.enrolled} {capacity} />
    {#if capacity != null && row.enrolled != null && capacity > row.enrolled && row.enrolled >= capacity * nearlyFull}
      <small class="publication-note">匯入時餘 {displayValue(capacity - row.enrolled)} 名</small>
    {/if}
    {#if source}{@render officialSource(row)}{/if}
  </span>
{/snippet}

{#snippet officialSource(row: Offering)}
  {@const url = officialSourceHref(row)}
  {#if url}
    <a class="official-source" href={url} rel="external" aria-label={`查校方名額：${row.title} ${row.classCode ?? row.courseCode}（外部網站）`}>查校方名額<span aria-hidden="true">↗</span></a>
  {/if}
{/snippet}

{#snippet rating(row: Offering, acrossSections = false)}
  {@const stats = ratings.get(row.courseCode)}
  {#if stats?.average != null}
    {@const text = `★ ${stats.average.toFixed(1)} · ${displayValue(stats.count)} 則${acrossSections ? '跨班評價' : ''}`}
    <a class="rating-sample ui-tabular" href={`${courseHref(row)}#ratings`} aria-label={`${text}，${row.title}的跨班課程評價`}>{text}</a>
  {/if}
{/snippet}

{#snippet schedule(row: Offering)}
  {@const slots = scheduleSlots(row)}
  {@const room = sharedRoom(slots)}
  {#if room}
    <div class="same-room">
      <div>{#each slots as { time }, index (index)}<span class="slot"><ClockText text={time} /></span>{/each}</div>
      <span>{room}</span>
    </div>
  {:else}
    {#each slots as { time, location }, index (index)}
      <span class="slot"><ClockText text={time} />{#if location} · {location}{/if}</span>
    {:else}<span class="publication-note">時地未公布</span>{/each}
  {/if}
{/snippet}

{#if mostlyUnpublishedCapacity}<p class="browse-note">本頁多數班次的名額未公布。</p>{/if}
{#if mode === 'department'}
  <p class="browse-note seat-key">
    {#if allDemo}<Badge label="以下皆為示範資料" tone="demo" />{/if}
    <span>修課／名額為匯入時資料，非即時</span>
    {#if offerings.some(({ credits }) => credits === 0)}<span>0 學分依校方資料</span>{/if}
  </p>
  {#if hasSourceCodes}
    <details class="source-codes phone-only">
      <summary aria-controls={`${listId}-cards`}><span class="closed-label">顯示選課代碼</span><span class="open-label">收合選課代碼</span></summary>
    </details>
  {/if}
  <div class="table-view department-table">
    <DataTable {caption} rows={offerings} {columns} rowKey={(row) => row.id} {order} minWidth={saveable ? '53rem' : '47rem'} maxHeight="none" scrollHint={false}>
      {#snippet cell(row, column)}{@render cellContent(row, column)}{/snippet}
    </DataTable>
  </div>
{:else}
  {#if offerings.length > 1}<p class="browse-note seat-key">{#if allDemo}<Badge label="以下皆為示範資料" tone="demo" />{/if}<span>依各課程{oldestFirst ? '最早' : '最新'}班次的學期排序，組內同序。</span></p>{/if}
  <!-- One list on every viewport: the same rows, the same grouping, the same 「另 N 班」. -->
  <ul class="instructor-list" aria-label={caption} role="list">
    {#each groups as group (group[0].id)}
      {@const heading = groupLabel(group)}
      {#if heading}
        {@const count = previewSize(group)}
        <li class="course-group">
          <div class="group-header">
            <h3 class="group-title">{heading.title} <span class="offer-code">{heading.code}</span></h3>
            <p class="group-meta">
              {#if heading.unit}<span>{heading.unit}</span>{/if}
              <span>{heading.count}</span>
              <span class="ui-tabular">{heading.range}</span>
              {#if heading.facts}<span>{heading.facts}</span>{/if}
              {@render rating(group[0], true)}
            </p>
          </div>
          <ul class="sections" role="list" aria-label={`${heading.title}的班次`}>
            {#each group.slice(0, count) as row (row.id)}<li class:older={row.term !== group[0].term}>{@render summary(row, heading)}</li>{/each}
          </ul>
          {#if count < group.length}
            <details class="more-sections">
              <summary><span class="closed-label">另 {displayValue(group.length - count)} 班</span><span class="open-label">收合班次</span><span class="visually-hidden">（{heading.title}）</span></summary>
              <ul class="sections" role="list" aria-label={`${heading.title}其餘班次`}>
                {#each group.slice(count) as row (row.id)}<li class:older={row.term !== group[0].term}>{@render summary(row, heading)}</li>{/each}
              </ul>
            </details>
          {/if}
        </li>
      {:else}
        {#each group as row (row.id)}<li class="single">{@render summary(row)}</li>{/each}
      {/if}
    {/each}
  </ul>
{/if}

{#snippet summary(row: Offering, grouped?: ReturnType<typeof groupLabel>)}
  {@const stats = ratings.get(row.courseCode)}
  {@const section = `${row.term} 學期${row.classCode ? `・${row.classCode} 班` : ''}`}
  {#snippet title()}{grouped ? section : row.title}{/snippet}
  {#snippet ratingTag()}{@render rating(row)}{/snippet}
  {#snippet save()}<ShortlistToggle id={row.id} label={offeringLabel(row)} size="compact" />{/snippet}
  <!-- The teacher is this page's subject, so names stay plain text (no link back to the same page). -->
  <SectionSummary offering={row} hideSchool hideTerm={!showTerm || Boolean(grouped)} hideClass={Boolean(grouped)} hideCode={Boolean(grouped)} hideDepartment={grouped?.oneUnit} hideDemo={allDemo} creditsStated={Boolean(grouped?.facts)}
    lines={grouped && row.term !== latestTerm ? pastSchedule(row) : undefined} heading={grouped ? 'h4' : 'h3'} {selfName}
    linkLabel={grouped ? `${section}，${row.title}（${row.courseCode}）${selfName ?? ''}` : undefined}
    seats={{ enrolled: row.enrolled, capacity: reportedCapacity(row) }} titleText={title}
    tags={!grouped && stats?.average != null ? ratingTag : undefined} actions={saveable && row.term === latestTerm ? save : undefined} />
{/snippet}

{#snippet cellContent(row: Offering, column: TableColumn<Offering>)}
  {#if column.id === 'course'}
    <div class="course-entry">
      <span class="browse-course-cell">
        <a class="course-link" href={courseHref(row)}><strong>{row.title}</strong></a>
        <span class="offering-ids">
          <span class="offer-code">{row.courseCode}</span>{@render classIds(row)}
          {#if row.isDemo && !allDemo}<Badge label="示範" tone="demo" />{/if}
        </span>
      </span>
    </div>
  {:else if column.id === 'teachers'}{@render teachers(row)}
  {:else if column.id === 'enrollment'}{@render enrollment(row, true)}
  {:else if column.id === 'schedule'}{@render schedule(row)}
  {:else if column.id === 'save'}<ShortlistToggle id={row.id} label={offeringLabel(row)} size="compact" />
  {:else if column.id === 'category'}
    <span title={row.credits === 0 ? '校方列為 0 學分' : requirement(row)}>
      {#if credits(row)}<span class="credit-value">{credits(row)}{#if category(row)} · {/if}</span>{/if}{category(row) ?? (credits(row) ? '' : '—')}
    </span>
  {:else if column.id === 'term'}<span class="term-cell">{row.term}</span>
  {:else}{displayValue(column.value?.(row))}{/if}
{/snippet}

{#if mode === 'department'}
  <ul class="card-view department" aria-label={caption} role="list" id={`${listId}-cards`}>
    {#each offerings as row (row.id)}<li>{@render card(row)}</li>{/each}
  </ul>
{/if}

{#snippet card(row: Offering)}
  <div class="card-body">
    <div class="card-title">
      <div class="card-name">
        <a class="card-course" href={courseHref(row)} aria-describedby={`${listId}-ids-${row.id}`}>{row.title}</a>
        <span class="card-ids" id={`${listId}-ids-${row.id}`}>
          {#if showTerm}<span class="card-semester offer-code">{row.term}</span>{/if}
          <span class="offer-code">{row.courseCode}</span>{@render classIds(row, true, false)}
        </span>
      </div>
      {@render enrollment(row)}
    </div>
    <div class="people">
      {@render teachers(row)}
      <div class="card-meta">
        {#if credits(row)}<span title={row.credits === 0 ? '校方列為 0 學分' : undefined}>{credits(row)}</span>{/if}
        {#if category(row)}<span>{category(row)}</span>{/if}
        {#if row.grade}<span>{row.grade} 年級</span>{/if}
        {#if row.isDemo && !allDemo}<Badge label="示範" tone="demo" />{/if}
      </div>
      {@render officialSource(row)}
    </div>
    {#if sourceCode(row)}
      <span class="source-code">選課代碼 <span class="ui-tabular">{sourceCode(row)}</span></span>
    {/if}
    <div class="meeting">{@render schedule(row)}</div>
    <div class="card-actions">
      {#if saveable}<div class="card-save"><ShortlistToggle id={row.id} label={offeringLabel(row)} size="compact" /></div>{/if}
    </div>
  </div>
{/snippet}

<style>
  .table-view { --table-pad-block: .25rem; }
  .table-view :global(caption), .visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .table-view .browse-course-cell { gap: .08rem; padding-block: .15rem; }
  .course-link { display: grid; justify-items: start; color: var(--brand-ink); text-decoration: none; }
  .course-link:hover strong, .course-link:focus-visible strong { text-decoration: underline; text-underline-offset: .2em; }
  .offer-code { font: 500 var(--t-sm) / var(--leading-table) var(--font-mono); overflow-wrap: anywhere; }
  .offering-ids { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 0 var(--space-2); color: var(--ink-2); font-size: var(--t-sm); font-weight: 450; }
  .department-table .browse-course-cell { max-inline-size: 18em; }
  .course-entry { display: grid; }
  /* Full width for the numbers and their bar; what is left and where to check it share the line below. */
  .table-view .enrollment { display: flex; flex-wrap: wrap; align-items: center; justify-content: end; gap: 0 var(--space-2); }
  .table-view .enrollment > :global(.seat-figure) { flex: 1 0 100%; }
  .table-view .official-source { min-block-size: var(--target-min); margin-block: -.4rem; padding-inline: 0; }
  .teacher-list { display: flex; flex-wrap: wrap; align-items: center; }
  .teacher-link { display: inline-flex; align-items: center; text-decoration: none; white-space: nowrap; }
  .teacher-link > span:first-child { overflow-wrap: anywhere; white-space: normal; text-decoration: underline; text-underline-offset: .2em; }
  .teacher-separator { color: var(--ink-2); }
  .department-table :global(.scroll:focus-visible) { outline-offset: var(--focus-offset); }
  .rating-sample { display: inline-flex; align-items: center; font-size: var(--t-sm); font-weight: 500; }
  .offering-ids:empty { display: none; }
  .teachers { color: var(--ink-2); font-size: var(--t-sm); }
  details > summary { width: fit-content; min-height: var(--target-min); align-content: center; cursor: pointer; color: var(--brand-ink); }
  .table-view :is(.course-link, .teacher-link) { align-items: center; min-block-size: var(--target-min); min-inline-size: var(--target-min); }
  .table-view .course-link strong { font-weight: 650; }
  .card-view, .open-label, .phone-only { display: none; }
  .credit-value, .term-cell { white-space: nowrap; }
  .seat-key { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); }
  .enrollment { display: grid; min-inline-size: 0; gap: var(--space-1); }
  .enrollment :global(.text) { justify-content: end; gap: 0 var(--space-1); }
  .enrollment :global(.meter) { justify-self: end; max-inline-size: none; }
  .official-source {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-block-size: var(--target-min);
    padding-inline: var(--space-1);
    border-radius: var(--radius-control);
    font-size: var(--t-sm);
    white-space: nowrap;
  }
  .official-source:hover { background: var(--brand-wash); }
  .publication-note { color: var(--ink-2); font-size: var(--t-sm); }
  .slot { display: block; overflow-wrap: anywhere; }

  details[open] > summary .closed-label { display: none; }
  details[open] > summary .open-label { display: inline; }

  /* Instructor list: SectionSummary rows, grouped by course, identical on every viewport. */
  .instructor-list, .sections { margin: 0; padding: 0; list-style: none; }
  .instructor-list { display: grid; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel-raised); overflow: hidden; }
  .instructor-list > li + li { border-block-start: 1px solid var(--line); }
  .single, .sections > li { padding: var(--space-1) var(--space-3) var(--space-2); }
  .sections > li { border-block-start: 1px solid var(--line); }
  .sections > li:hover, .single:hover { background: var(--hover-row); }
  .group-header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); padding: var(--space-2) var(--space-3); background: var(--panel); }
  .group-title { margin: 0; color: var(--ink); font-size: var(--t-md); font-weight: 700; line-height: var(--leading-tight); text-wrap: pretty; }
  .group-title .offer-code { color: var(--ink-2); }
  .group-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: .12rem .65rem; margin: 0; color: var(--ink-2); font-size: var(--t-sm); }
  /* The section link is a full touch target; the row's own padding gives back part of the added height. */
  .instructor-list :global(.section-summary .title a) { display: inline-flex; align-items: center; min-block-size: var(--target-min); min-inline-size: var(--target-min); }
  .instructor-list .rating-sample { min-block-size: var(--target-min); }
  .more-sections > summary { inline-size: 100%; padding-inline: var(--space-3); border-block-start: 1px solid var(--line); font-weight: 500; }
  .more-sections > summary:hover { background: var(--brand-wash); }
  @media (max-width: 40rem) {
    .table-view { display: none; }
    .phone-only { display: block; }
    .card-view { display: grid; list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel-raised); }
    .card-view li { position: relative; min-inline-size: 0; padding: .25rem var(--space-3); overflow-wrap: anywhere; }
    .department > li { padding-block: var(--space-1) var(--space-2); }
    .card-view li + li { border-block-start: 1px solid var(--line); }
    .card-body { position: relative; font-size: var(--t-base); color: var(--ink-2); line-height: var(--leading-table); }
    .card-title { display: grid; grid-template-columns: minmax(0, 1fr) min(10.5rem, 50%); align-items: center; gap: var(--space-2); }
    .card-name { display: grid; align-content: center; justify-items: start; gap: var(--space-1); min-block-size: var(--target-min); text-decoration: none; }
    .card-course { font-size: var(--t-md); font-weight: 650; line-height: var(--leading-tight); text-decoration: underline; }
    .card-course::after { content: ''; position: absolute; inset: 0; }
    .card-body:has(.card-course:focus-visible) { outline: var(--focus-ring); outline-offset: var(--focus-offset); z-index: 1; }
    .card-view li:has(.card-course:hover) { background: var(--hover-row); }
    .card-semester { padding: .15rem .3rem; border-radius: var(--radius-control); background: var(--chip); }
    .card-meta, .card-ids, .people, .card-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-2); }
    .card-meta { font-size: var(--t-sm); row-gap: var(--space-1); }
    .card-ids { gap: 0 var(--space-1); color: var(--ink-2); font-size: var(--t-sm); font-variant-numeric: tabular-nums; }
    .card-ids .offer-code { color: var(--ink); }
    .enrollment { text-align: end; font-size: var(--t-sm); line-height: 1.3; }
    .seat-key { flex: 1 1 11rem; }
    .source-codes { font-size: var(--t-base); }
    .people { min-block-size: var(--target-min); }
    .same-room { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-2); }
    .same-room > span { border-inline-start: 1px solid var(--line); padding-inline-start: var(--space-2); }
    .card-actions { margin-block-start: var(--space-1); }
    @container page (min-width: 21rem) {
      .card-body { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0 var(--space-2); }
      .card-title, .source-code, .people { grid-column: 1 / -1; }
      .card-actions { margin-block-start: 0; }
    }
    @container page (max-width: 17rem) {
      .card-title { grid-template-columns: minmax(0, 1fr); }
      .enrollment :global(.nums) { white-space: normal; }
    }
    .card-save { position: relative; margin-inline-start: auto; }
    .card-view :is(.people a, .people summary, .official-source) { position: relative; min-block-size: var(--target-min); min-inline-size: var(--target-min); }
    .official-source { margin-inline-start: auto; }
    .source-code { display: none; }
    .source-codes[open] ~ .card-view .source-code { display: inline; }
  }
</style>
