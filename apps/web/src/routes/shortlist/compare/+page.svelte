<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { shortlistUi } from '$lib/shortlist-ui.svelte';
  import type { CompareItem } from '@unicourse/api-client';
  import { averageScore } from '$lib/community-format';
  import { compareTerms } from '$lib/course-history';
  import { isHttpUrl, requirement } from '$lib/format';
  import { instructorHref, schoolHref } from '$lib/overview-paths';
  import SearchReturnLink from '$lib/search-return-link.svelte';
  import SeatFigure from '$lib/seat-figure.svelte';
  import { legendNames, letters, meetingLines, noteText, noteTone, offeringLabel } from '$lib/shortlist-format';
  import Badge from '$lib/ui/Badge.svelte';
  import ErrorState from '$lib/ui/ErrorState.svelte';
  import { displayValue } from '$lib/ui/format';
  import { eligibleForPlanner, meetingLabels } from '../offerings';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let items = $derived(data.comparison?.items ?? []);
  let notes = $derived(data.comparison?.notes ?? []);
  let frameWidth = $state(0);
  let tableWidth = $state(0);
  let warnings = $derived(notes.filter((note) => noteTone(note) === 'warn'));
  let info = $derived(notes.filter((note) => noteTone(note) === 'info'));
  let notesOpen = $state(false);
  onMount(() => { notesOpen = !candList?.offsetWidth; });
  let missing = $derived(data.comparison ? data.ids.length - items.length : 0);
  let unsaved = $derived(items.flatMap(({ offering }, index) => data.shortlist.ids.includes(offering.id) ? [] : [letters[index]]));
  let canPlan = $derived(items.some(({ offering }) => eligibleForPlanner(offering)
    && data.shortlist.ids.includes(offering.id)));
  /** Notes come before the columns, so they name each one by letter and short name: 「C（臺師大 線性代數）」. */
  let named = $derived((id: string) => {
    const index = items.findIndex((item) => item.offering.id === id);
    return index < 0 ? id : `${letters[index]}（${legend[index]}）`;
  });
  // Different units never share a row or a scale. Keep the capacity fallback for schools
  // that publish no enrollment figures, and show the comparable values for the other columns.
  let showCapacity = $derived(items.some(({ course }) => course.enrolledTotal == null && course.capacityTotal != null));
  function maximum(metric: 'enrolled' | 'capacity') {
    return Math.max(1, ...items.flatMap(({ course }) => course.series.map((point) => point[metric] ?? 0)));
  }
  let enrolledMax = $derived(maximum('enrolled'));
  let capacityMax = $derived(maximum('capacity'));
  let terms = $derived([...new Set(items.map((item) => item.offering.term))]);
  let legend = $derived(legendNames(items.map((item) => item.offering)));

  let schools = $derived(new Set(items.map((item) => item.offering.school)).size);
  function without(id: string) {
    const rest = items.map((item) => item.offering.id).filter((other) => other !== id);
    return `/shortlist/compare?ids=${rest.join('.')}`;
  }

  function scheduleValue(item: CompareItem) {
    return meetingLines(item.offering).join('；') || '—';
  }

  /** Both numbers unpublished is 「no data」 ('—'), which never counts as the same value as another column. */
  function seatsValue(item: CompareItem) {
    const { enrolled, capacity } = item.seats;
    return enrolled == null && capacity == null ? '—' : `${enrolled ?? '—'}/${capacity ?? '—'}`;
  }

  type Point = CompareItem['course']['series'][number];
  /** 「111-1 至 115-1 共 9 期，每期 140–170 人」 */
  function barsLabel(points: Point[], pick: (point: Point) => number | null | undefined, unit: string) {
    const known = points.map(pick).filter((value): value is number => value != null);
    const span = points.length > 1 ? `${points[0].term} 至 ${points.at(-1)?.term} 共 ${points.length} 期` : `${points[0]?.term ?? ''} 1 期`;
    if (!known.length) return `${span}，都未公布`;
    const low = Math.min(...known);
    const high = Math.max(...known);
    const missingCount = points.length - known.length;
    return `${span}，每期 ${low === high ? displayValue(low) : `${displayValue(low)}–${displayValue(high)}`} ${unit}${missingCount ? `，${missingCount} 期未公布` : ''}`;
  }

  function newerTerm(item: CompareItem) {
    const latest = item.course.latestActiveTerm;
    return latest && compareTerms(latest, item.offering.term) > 0 ? latest : null;
  }

  interface Row {
    key: string;
    label: string;
    cell: Snippet<[CompareItem]>;
    /** Comparable text per item; equal everywhere means the row says 「相同」. */
    value?: (item: CompareItem) => string;
    /** Tag for columns sharing a value, e.g. 「同一門課」 for course-wide rows (default 「相同」). */
    matchLabel?: string;
    /** A short caveat under the row name. */
    hint?: string;
  }
  /** Course-wide rows are equal for sections of the same course (same school and 課號). */
  const sameCourse = (item: CompareItem) => `${item.offering.school}|${item.offering.courseCode}`;
  interface Group { key: string; title: string; note: string; rows: Row[] }

  let groups = $derived<Group[]>([
    {
      key: 'offering', title: terms.length === 1 ? `${terms[0]} 學期的班次` : '各自學期的班次', note: '某學期的一個班；數字是這一班的',
      rows: [
        // Teachers and rooms belong to a school (instructor pages are /instructors/<school>/<name>), so the
        // same name or room at two schools is not 「相同」.
        { key: 'teacher', label: '教師', cell: teacherCell, value: (item) => item.offering.instructors.length ? `${item.offering.school}|${item.offering.instructors.join('、')}` : '—' },
        // 節次 are numbered per school (第 3 節 is not the same clock time everywhere), so equal period
        // numbers at two schools are never tagged as the same time.
        { key: 'schedule', label: '上課時間地點', hint: schools > 1 ? '各校節次的鐘點不同，跨校不標同時段' : undefined, cell: scheduleCell, value: (item) => { const text = scheduleValue(item); return text === '—' ? text : `${item.offering.school}|${text}`; } },
        { key: 'credits', label: '學分', cell: creditsCell, value: (item) => String(item.offering.credits ?? '—') },
        { key: 'requirement', label: '必選修', cell: requirementCell, value: (item) => requirement(item.offering) ?? '—' },
        { key: 'language', label: '授課語言', cell: languageCell, value: (item) => item.offering.language ?? '—' },
        { key: 'seats', label: '修課人數／名額', cell: seatsCell, value: seatsValue }
      ]
    },
    {
      key: 'course', title: '這門課的歷年資料', note: '同校同課號，所有已收錄學期',
      rows: [
        { key: 'history', label: '開課紀錄', cell: historyCell, value: sameCourse, matchLabel: '同一門課' },
        { key: 'trend', label: '歷年修課人數', cell: trendCell, value: sameCourse, matchLabel: '同一門課' },
        ...(showCapacity ? [{ key: 'capacity', label: '歷年名額', hint: '名額是開放選課的上限，與實際修課人數分開計算', cell: capacityCell, value: sameCourse, matchLabel: '同一門課' }] : []),
        // The latest term is course-wide, but the link to a newer section depends on this offering.
        { key: 'latest', label: '最新學期', cell: latestCell, value: (item) => `${sameCourse(item)}|${newerTerm(item)}|${item.offering.active}`, matchLabel: '同一門課' }
      ]
    },
    {
      key: 'reviews', title: '評價來源', note: '評價屬於整門課（跨學期），外站文章另標本班教師',
      rows: [
        { key: 'ratings', label: '站內評價', cell: ratingsCell, value: sameCourse, matchLabel: '同一門課' },
        { key: 'external', label: '外站討論', cell: externalCell },
        { key: 'links', label: '校方資料', cell: linksCell }
      ]
    }
  ]);

  /**
   * Columns that share a value when not all do, e.g.「A、C 相同」 for two sections meeting at the same
   * time. Unpublished values ('—') never count as a match.
   */
  function matches(row: Row) {
    if (!row.value || items.length < 3) return [] as string[];
    const byValue = new Map<string, string[]>();
    items.forEach((item, index) => {
      const value = row.value!(item);
      if (value === '—') return;
      byValue.set(value, [...(byValue.get(value) ?? []), letters[index]]);
    });
    return [...byValue.values()].filter((group) => group.length > 1 && group.length < items.length).map((group) => group.join('、'));
  }

  /** 「同一門課」 is said once per group (in its header), not on every course-wide row. */
  function courseTag(rows: Row[]) {
    const row = rows.find((candidate) => candidate.matchLabel);
    if (!row || items.length < 2) return null;
    if (same(row)) return `全部${row.matchLabel}`;
    const pairs = matches(row);
    return pairs.length ? pairs.map((group) => `${group} ${row.matchLabel}`).join('；') : null;
  }

  /** Phone cells: columns with the same value share one cell (「A B」), in first-appearance order. */
  function cells(row: Row) {
    const shared = new Map<string, number[]>();
    const result: number[][] = [];
    items.forEach((item, index) => {
      const value = row.value?.(item);
      if (value === undefined || value === '—') return result.push([index]);
      const group = shared.get(value);
      if (group) group.push(index);
      else { const fresh = [index]; shared.set(value, fresh); result.push(fresh); }
    });
    return result;
  }

  /** 「不比這班」 changes only this view: say so, and offer the previous set back. */
  function dropped(index: number) {
    const previous = page.url.pathname + page.url.search;
    // An undo notice: it stays until closed or the reader leaves the comparison (no 8-second timeout).
    const saved = data.shortlist.ids.includes(items[index].offering.id);
    shortlistUi.notify({ text: `已從這次比較拿掉 ${letters[index]}${saved ? '，它仍在候選清單' : ''}`, tone: 'done', undo: { label: '復原', run: () => { shortlistUi.dismiss(); void goto(previous); } } });
  }
  let heading = $state<HTMLHeadingElement>();
  afterNavigate(({ from, type }) => {
    // The columns were re-lettered: start reading again at the heading instead of a link that is gone.
    if ((type === 'link' || type === 'goto') && from?.url.pathname === '/shortlist/compare'
        && from.url.search !== page.url.search) heading?.focus();
  });

  function same(row: Row) {
    if (!row.value || items.length < 2) return false;
    const first = row.value(items[0]);
    // Nothing published anywhere is not a match either.
    if (first === '—') return false;
    return items.every((item) => row.value!(item) === first);
  }

  /**
   * Differences first: a plain row (no 「同一門課」 meaning) that is identical in every column folds into one
   * 「全部相同」 line at the end of its group, so the rows that decide lead. Course-wide rows shared by every
   * column stay as rows (their content is a chart, not a word).
   */
  function split(rows: Row[]) {
    const folded = rows.filter((row) => !row.matchLabel && same(row));
    return { shown: rows.filter((row) => !folded.includes(row)), folded };
  }

  // Use the same split as the rows below so a shortcut never points to a folded row.
  const shortcuts = new Map([['schedule', '時間'], ['teacher', '教師'], ['credits', '學分'], ['seats', '名額']]);
  let highlights = $derived(split(groups[0].rows).shown.filter((row) => shortcuts.has(row.key)));

  /** Phone: the floating letter legend appears only once the candidate list has scrolled away. */
  let candList = $state<HTMLElement>();
  let pastCands = $state(false);
  let hasLegend = $state(false);
  $effect(() => {
    if (!candList || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      pastCands = !entry.isIntersecting && entry.boundingClientRect.top < 0;
    });
    observer.observe(candList);
    hasLegend = true;
    return () => observer.disconnect();
  });
</script>

{#snippet foldedLine(rows: Row[])}
  <ul class="folded">
    {#each rows as row (row.key)}<li><span class="folded-label">{row.label}</span> {@render row.cell(items[0])}</li>{/each}
  </ul>
{/snippet}

{#snippet missingText(text = '未公布')}<span class="missing">{text}</span>{/snippet}

{#snippet teacherCell(item: CompareItem)}
  {#each item.offering.instructors as name, index (name)}{#if index > 0}、{/if}<a href={instructorHref(item.offering.school, name)}>{name}</a>{:else}{@render missingText('校方未公布教師')}{/each}
{/snippet}

{#snippet scheduleCell(item: CompareItem)}
  {@const lines = meetingLabels(item.offering)}
  {#if lines.length}<ul class="lines">{#each lines as line, index (index)}<li>{line}</li>{/each}</ul>
  {:else}{@render missingText('校方未公布上課時間')}{/if}
{/snippet}

{#snippet creditsCell(item: CompareItem)}
  {#if item.offering.credits != null}<span class="num">{displayValue(item.offering.credits)}</span> 學分{:else}{@render missingText()}{/if}
{/snippet}

{#snippet requirementCell(item: CompareItem)}
  {requirement(item.offering) ?? ''}{#if !requirement(item.offering)}{@render missingText()}{/if}
{/snippet}

{#snippet languageCell(item: CompareItem)}
  {item.offering.language ?? ''}{#if !item.offering.language}{@render missingText()}{/if}
{/snippet}

{#snippet seatsCell(item: CompareItem)}
  <!-- The same figure as search and the shortlist: 修課 / 名額 人, percent or a status word, and a bar to the quota. -->
  <SeatFigure enrolled={item.seats.enrolled} capacity={item.seats.capacity} />
{/snippet}

{#snippet historyCell(item: CompareItem)}
  {@const course = item.course}
  <span class="num">{course.terms}</span> 期{#if course.terms > 1}<span class="sub mono">{course.firstTerm}–{course.lastTerm}</span>{:else}<span class="sub mono">{course.firstTerm}</span>{/if}
  <span class="sub">共 {displayValue(course.offerings)} 班・<span class="mono">{course.courseCode}</span></span>
{/snippet}

{#snippet bars(points: Point[], pick: (point: Point) => number | null | undefined, unit: string, capacity = false)}
  <!-- The axis is exactly as wide as the bars, so the last term label sits under the last bar. -->
  <span class="trend" style:--n={points.length}>
    <span class="bars" class:capacity role="img" aria-label={barsLabel(points, pick, unit)}>
      {#each points as point (point.term)}
        {@const value = pick(point)}
        <span class="bar" class:none={value == null} class:zero={value === 0} style:block-size={value == null ? '100%' : `${(100 * value) / (capacity ? capacityMax : enrolledMax)}%`}
          title={`${point.term}：${value == null ? '未公布' : `${displayValue(value)} ${unit}`}`}></span>
      {/each}
    </span>
    {#if points.length > 1}<span class="bar-axis mono" aria-hidden="true"><span>{points[0].term}</span><span>{points.at(-1)?.term}</span></span>
    {:else if points.length}<span class="bar-axis mono" aria-hidden="true"><span>{points[0].term}</span></span>{/if}
  </span>
  <!-- The exact value of every term, for touch and keyboard readers (the bars' titles need a mouse). -->
  {#if points.length > 1}
    <details class="series-data">
      <summary>逐期數值</summary>
      <ul class="ui-tabular">
        {#each points as point (point.term)}{@const value = pick(point)}<li><span class="mono">{point.term}</span> {value == null ? '未公布' : `${displayValue(value)} ${unit}`}</li>{/each}
      </ul>
    </details>
  {/if}
{/snippet}

{#snippet trendCell(item: CompareItem)}
  {@const course = item.course}
  {#if course.enrolledTotal != null}
    {@render bars(course.series, (point) => point.enrolled, '人')}
    <span class="sub">累計 <span class="num">{displayValue(course.enrolledTotal)}</span> 人次・{course.enrolledTerms}/{course.terms} 期有公布</span>
  {:else}{@render missingText(course.capacityTotal != null ? '未公布人數，名額見下列' : '歷年人數與名額都未公布')}{/if}
{/snippet}

{#snippet capacityCell(item: CompareItem)}
  {@const course = item.course}
  {#if course.capacityTotal != null}
    {@render bars(course.series, (point) => point.capacity, '個名額', true)}
    <span class="sub">累計 <span class="num">{displayValue(course.capacityTotal)}</span> 個名額・{course.capacityTerms}/{course.terms} 期有公布</span>
  {:else}{@render missingText('歷年名額未公布')}{/if}
{/snippet}

{#snippet latestCell(item: CompareItem)}
  {@const course = item.course}
  {@const newer = newerTerm(item)}
  {#if !course.latestActiveTerm}{@render missingText('目前沒有開課中的班次')}
  {:else if newer && course.latestActiveOfferingId}
    <span class="mono">{newer}</span> 有 {course.latestActiveSections} 班<a class="sub-link" href={`/courses/${course.latestActiveOfferingId}`}>看最新班次 →</a>
  {:else}<span class="mono">{course.latestActiveTerm}</span>・該學期共 {course.latestActiveSections} 班{#if !item.offering.active}<span class="sub">本班已下架</span>{/if}{/if}
{/snippet}

{#snippet ratingsCell(item: CompareItem)}
  {#if item.ratings.count > 0}
    <span class="num">★ {averageScore(item.ratings.average)}</span><span class="sub">{item.ratings.count} 則評價（整門課）</span>
    <a class="sub-link" href={`/courses/${item.offering.id}#ratings`}>看評價 →</a>
  {:else}{@render missingText('還沒有站內評價')}{/if}
{/snippet}

{#snippet externalCell(item: CompareItem)}
  {@const total = item.external.sources.reduce((sum, source) => sum + source.count, 0)}
  {#if total > 0}
    {#each item.external.sources as source (source.source)}<span class="num">{source.count}</span> 篇 {source.sourceLabel.replace(/\s*批踢踢$/u, '')}{/each}
    {#if item.offering.instructors.length}<span class="sub">其中 {item.external.teacherPosts} 篇提到本班教師</span>{/if}
    <a class="sub-link" href={`/courses/${item.offering.id}#external-reviews`}>看文章 →</a>
  {:else if item.external.indexed}{@render missingText('已收錄該校看板，沒有找到這門課的文章')}
  {:else}{@render missingText('沒有收錄這所學校的評價看板')}{/if}
{/snippet}

{#snippet linksCell(item: CompareItem)}
  <span class="links">
    {#if !isHttpUrl(item.offering.sourceUrl) && !(item.offering.syllabusUrl && isHttpUrl(item.offering.syllabusUrl))}
      {@render missingText('未提供校方連結')}
    {/if}
    {#if isHttpUrl(item.offering.sourceUrl)}<a href={item.offering.sourceUrl} target="_blank" rel="noopener noreferrer">校方課程頁<span aria-hidden="true"> ↗</span><span class="sr-only">（外部網站）</span></a>{/if}
    {#if item.offering.syllabusUrl && isHttpUrl(item.offering.syllabusUrl)}<a href={item.offering.syllabusUrl} target="_blank" rel="noopener noreferrer">課綱<span aria-hidden="true"> ↗</span><span class="sr-only">（外部網站）</span></a>{/if}
  </span>
{/snippet}

{#snippet candidate(item: CompareItem, index: number)}
  <div class="cand-box">
  <span class="letter" aria-hidden="true">{letters[index]}</span>
  <span class="cand-text">
    <a class="cand-title" href={`/courses/${item.offering.id}`}><span class="sr-only">{letters[index]}：</span>{item.offering.title}</a>
    <span class="cand-school"><a href={schoolHref(item.offering.school)}>{item.offering.schoolName}</a></span>
    <span class="cand-code"><span class="mono token">{item.offering.term}</span>・<span class="mono token">{item.offering.courseCode}</span>{#if item.offering.classCode}・<span class="token">班次 <span class="mono">{item.offering.classCode}</span></span>{/if}</span>
    {#if item.offering.isDemo || !item.offering.active}
      <span class="badges">{#if item.offering.isDemo}<Badge label="示範" tone="demo" />{/if}{#if !item.offering.active}<Badge label="已下架" tone="inactive" />{/if}</span>
    {/if}
  </span>
  <!-- Only the view is changed here; the shortlist itself is managed on /shortlist. -->
  {#if items.length > 2}
    <span class="cand-actions">
      <a class="drop" href={without(item.offering.id)} onclick={() => dropped(index)} aria-label={`不比這班：${letters[index]}（${offeringLabel(item.offering)}），不會更動候選清單`}>不比這班</a>
    </span>
  {/if}
  </div>
{/snippet}

<svelte:head>
  <title>{items.length ? `比較 ${items.length} 個班次` : '比較候選班次'}｜UniCourse</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<div class="compare-page">
  <nav class="back" aria-label="返回">
    <a href="/shortlist"><span aria-hidden="true">←</span> 候選清單</a>
    <SearchReturnLink fallback={items.length >= 2 ? { href: '/#course-search', label: '去查課' } : undefined} />
  </nav>
  <header class="head">
    <h1 tabindex="-1" bind:this={heading}>{items.length >= 2 ? `並排比較 ${items.length} 個班次` : '比較候選班次'}</h1>
    <p class="dek">班次看當學期，歷年資料彙整同校同課號的所有學期。</p>
    <p class="stored">{data.shortlist.source === 'account' ? `候選清單存在帳號 @${data.user?.username ?? ''}` : '候選清單存在這個瀏覽器（未登入）'}</p>
  </header>

  {#if data.error}
    <ErrorState level={2} title="暫時無法取得比較資料" description="候選清單沒有遺失，請稍後再試。" retryHref={`/shortlist/compare?ids=${data.ids.join('.')}`} />
  {:else if items.length < 2}
    <div class="empty">
      <h2>{items.length === 1 ? '再選一班才能比較' : '選 2–4 班來比較'}</h2>
      <p>{missing > 0 ? `有 ${missing} 個班次已找不到。` : ''}到候選清單勾選 2–4 個班次，或在搜尋結果按「加入候選」。</p>
      <div class="empty-actions"><a class="button primary" href="/shortlist">到候選清單</a><a class="button" href="/#course-search">去查課</a></div>
    </div>
  {:else}
    <nav class="p-jump" id="compare-jumps" tabindex="-1" aria-label="跳到比較項目">
      {#each groups as group (group.key)}<a href={`#p-${group.key}`}>{group.key === 'offering' ? '班次' : group.key === 'course' ? '歷年' : '評價'}</a>{/each}
      {#if highlights.length}
        <div class="highlights">
          {#each highlights as row (row.key)}<a href={`#p-${row.key}`} aria-label={row.label}>{shortcuts.get(row.key)}</a>{/each}
        </div>
      {/if}
    </nav>
    {#if data.shortlist.unavailable}
      <p class="limit-note">暫時無法確認哪些班次已存到帳號，仍可查看這次比較。</p>
    {:else if unsaved.length}
      <p class="limit-note">其中 {unsaved.length} 班未加入候選（{unsaved.join('、')}）。點課名到班次頁即可加入。</p>
    {/if}
    {#if data.requested > items.length + missing || missing > 0}
      <p class="limit-note">{data.requested > data.ids.length ? `一次最多比較 ${data.ids.length} 班，只顯示前 ${data.ids.length} 班。` : ''}{missing > 0 ? `有 ${missing} 個班次已找不到，沒有列出。` : ''}</p>
    {/if}
    {#if notes.length}
      <!-- Conflicts and withdrawn sections always stay visible, even if other notes are folded. -->
      <section class="notes" aria-label="比較前先看：資料口徑不同的地方">
        {#if warnings.length}
          <ul>
            {#each warnings as note}<li class="warn">{noteText(note, named, items.length)}</li>{/each}
          </ul>
        {/if}
        {#if info.length}
          <details bind:open={notesOpen}>
            <summary><h2>比較資料說明<span class="notes-count">（{info.length} 項）</span></h2></summary>
            <ul>
              {#each info as note}<li>{noteText(note, named, items.length)}</li>{/each}
            </ul>
          </details>
        {/if}
      </section>
    {/if}

    <div class="desktop" class:four={items.length === 4} class:three={items.length === 3}>
      <p class="scroll-hint">左右捲動表格可查看其他班次。</p>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Native keyboard scrolling when the table exceeds its frame.) -->
      <div class="table-scroll" role="region" aria-label="班次比較表" bind:clientWidth={frameWidth}
        tabindex={!frameWidth || tableWidth > frameWidth ? 0 : undefined}>
        <table class="grid" style:--cols={items.length} bind:clientWidth={tableWidth}>
          <caption class="sr-only">並排比較 {items.length} 個班次；欄是班次，列是比較項目</caption>
          <thead>
            <tr>
              <th scope="col" class="corner">比較項目</th>
              {#each items as item, index (item.offering.id)}<th scope="col" class="cand">{@render candidate(item, index)}</th>{/each}
            </tr>
          </thead>
          {#each groups as group (group.key)}
            {@const parts = split(group.rows)}
            <tbody>
              <tr class="group"><th scope="rowgroup" colspan={items.length + 1}>{group.title}{#if courseTag(group.rows)}<span class="match-tag">{courseTag(group.rows)}</span>{/if}<span class="group-note">{group.note}</span></th></tr>
              {#each parts.shown as row (row.key)}
                {@const allSame = same(row)}
                {@const pairs = matches(row)}
                <tr class:same={allSame}>
                  <th scope="row">{row.label}{#if !row.matchLabel}{#if allSame}<span class="same-tag">全部{row.matchLabel ?? '相同'}</span>{/if}{#each pairs as group (group)}<span class="match-tag">{group} {row.matchLabel ?? '相同'}</span>{/each}{/if}{#if row.hint}<span class="row-hint">{row.hint}</span>{/if}</th>
                  {#each items as item (item.offering.id)}<td>{@render row.cell(item)}</td>{/each}
                </tr>
              {/each}
              {#if parts.folded.length}
                <tr class="same-line">
                  <th scope="row">全部相同<span class="row-hint">{parts.folded.length} 項，各班一樣</span></th>
                  <td colspan={items.length}>{@render foldedLine(parts.folded)}</td>
                </tr>
              {/if}
            </tbody>
          {/each}
        </table>
      </div>
    </div>

    <div class="phone" class:inline-labels={!hasLegend || legend.some((name) => name.length > 18)}>
      <!-- Floats only after the candidate list below has scrolled away (never both at once); needs JavaScript. -->
      {#if pastCands}
        <div class="legend floating" aria-hidden="true">
          {#each items as item, index (item.offering.id)}<span title={offeringLabel(item.offering)}><span class="letter tiny">{letters[index]}</span><span class="legend-name">{legend[index]}</span></span>{/each}
        </div>
      {/if}
      <ol class="cands" aria-label="比較的班次" bind:this={candList}>
        {#each items as item, index (item.offering.id)}<li class="cand">{@render candidate(item, index)}</li>{/each}
      </ol>
      {#each groups as group (group.key)}
        {@const parts = split(group.rows)}
        <section class="p-group" aria-labelledby={`p-${group.key}`}>
          <h2 tabindex="-1" id={`p-${group.key}`}>{group.title}{#if courseTag(group.rows)}<span class="match-tag">{courseTag(group.rows)}</span>{/if}<span class="group-note">{group.note}</span></h2>
          {#each parts.shown as row (row.key)}
            {@const allSame = same(row)}
            {@const pairs = matches(row)}
            <div class="p-row" class:same={allSame} id={`p-${row.key}`} tabindex="-1">
              {#if shortcuts.has(row.key)}<a class="jump-back" href="#compare-jumps">回目錄 ↑</a>{/if}
              <h3>{row.label}{#if !row.matchLabel}{#if allSame}<span class="same-tag">全部{row.matchLabel ?? '相同'}</span>{/if}{#each pairs as group (group)}<span class="match-tag">{group} {row.matchLabel ?? '相同'}</span>{/each}{/if}{#if row.hint}<span class="row-hint">{row.hint}</span>{/if}</h3>
              {#if allSame}
                <div class="p-cell only">{@render row.cell(items[0])}</div>
              {:else}
                <dl>
                  {#each cells(row) as group (group.join())}
                    <div class="p-cell"><dt>{#each group as index (index)}<span class="letter small">{letters[index]}</span><span class="cell-name" aria-hidden="true">{legend[index]}</span><span class="sr-only">{offeringLabel(items[index].offering)}</span>{/each}</dt><dd>{@render row.cell(items[group[0]])}</dd></div>
                  {/each}
                </dl>
              {/if}
            </div>
          {/each}
          {#if parts.folded.length}
            <div class="p-row p-same">
              <h3>全部相同<span class="row-hint">{parts.folded.length} 項，各班一樣</span></h3>
              {@render foldedLine(parts.folded)}
            </div>
          {/if}
          <a class="jump-back" href="#compare-jumps">回比較目錄 ↑</a>
        </section>
      {/each}
    </div>
    <!-- After a long comparison (phones especially) the next steps are here too, not only at the top. -->
    <nav class="back bottom" aria-label="比較完之後">
      <a href="/shortlist"><span aria-hidden="true">←</span> 回候選清單換班</a>
      {#if canPlan}<a href="/shortlist/plan">用候選清單排課 →</a>{/if}
      <SearchReturnLink fallback={{ href: '/#course-search', label: '去查課' }} />
    </nav>
  {/if}
</div>

<style>
  .compare-page { container: comparison / inline-size; display: grid; grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; gap: var(--space-4); min-width: 0; }
  .back { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); }
  .back > a { display: inline-flex; align-items: center; gap: var(--space-1); min-block-size: var(--target-min); font-size: var(--t-base); font-weight: 650; text-decoration: none; }
  .back > a:hover { text-decoration: underline; }
  .back.bottom { padding-block-start: var(--space-3); border-block-start: 1px solid var(--line); }
  .head h1 { margin: 0; font-size: var(--t-2xl); line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); }
  .dek { margin: var(--space-1) 0 0; color: var(--ink-2); font-size: var(--t-base); }
  .limit-note { margin: 0; padding-inline-start: var(--space-3); border-inline-start: 3px solid var(--warn); color: var(--ink-2); font-size: var(--t-base); }
  .notes { padding: var(--space-1) var(--space-4); border: 1px solid color-mix(in srgb, var(--info) 30%, var(--line)); border-radius: var(--radius-panel); background: color-mix(in srgb, var(--info) 5%, var(--panel-raised)); }
  .notes h2 { display: inline; margin: 0; font-size: var(--t-base); }
  .notes summary { display: flex; align-items: center; gap: var(--space-2); min-block-size: var(--target-min); cursor: pointer; list-style: none; }
  .notes summary::-webkit-details-marker { display: none; }
  .notes summary::before { content: '▸'; color: var(--muted); transition: transform 120ms; }
  .notes details[open] summary::before { transform: rotate(90deg); }
  .notes summary:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .notes-count { color: var(--muted); font-weight: 450; }
  .notes details[open] ul { margin-block-end: var(--space-1); }
  .notes ul { display: grid; gap: var(--space-1); margin: 0; padding-inline-start: var(--space-5); color: var(--ink-2); font-size: var(--t-base); }
  .notes li.warn { color: var(--ink); font-weight: 600; }
  .notes li.warn::marker { color: var(--warn); }
  .empty { padding: var(--space-8) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); text-align: center; }
  .empty h2 { margin: 0; font-size: var(--t-lg); }
  .empty p { margin: var(--space-2) 0 var(--space-4); color: var(--ink-2); font-size: var(--t-base); }
  .empty-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-2); }
  .button { display: inline-flex; align-items: center; justify-content: center; min-block-size: var(--target-min); padding-inline: var(--space-3); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--brand-ink); font-weight: 650; text-decoration: none; }
  .button.primary { border-color: var(--brand); background: var(--brand); color: var(--on-brand); }

  .letter { display: inline-grid; place-items: center; flex: none; inline-size: 1.75rem; block-size: 1.75rem; border-radius: 50%; background: var(--brand); color: var(--on-brand); font-weight: 750; font-size: var(--t-base); }
  .letter.small { inline-size: 1.5rem; block-size: 1.5rem; font-size: var(--t-sm); }
  .cand-box { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-1) var(--space-2); align-items: start; }
  .cand-box .cand-actions { grid-column: 2; }
  .cand-text { display: grid; gap: 2px; min-width: 0; }
  .cand-title, .cand-school a { display: inline-flex; align-items: center; min-block-size: max(24px, 1.5rem); }
  .cand-title { font-size: var(--t-md); font-weight: 700; line-height: var(--leading-tight); text-decoration: none; }
  .cand-title:hover { text-decoration: underline; }
  .cand-school a { color: var(--ink); font-weight: 600; text-decoration: none; }
  .cand-school a:hover { text-decoration: underline; }
  .cand-code { color: var(--muted); font-size: var(--t-sm); font-weight: 450; }
  .badges { display: flex; flex-wrap: wrap; gap: var(--space-1); }
  .cand-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); }
  .drop { display: inline-flex; align-items: center; min-block-size: var(--target-min); padding-inline: var(--space-1); color: var(--ink-2); font-size: var(--t-sm); font-weight: 600; }
  .mono { font-family: var(--font-mono); }
  .num { font-weight: 700; font-variant-numeric: tabular-nums; }
  .missing { color: var(--muted); font-size: var(--t-sm); }
  .sub { display: block; color: var(--muted); font-size: var(--t-sm); }
  .sub-link { display: inline-flex; align-items: center; min-block-size: 2rem; font-size: var(--t-sm); font-weight: 600; }
  .sub + .sub-link { display: flex; }
  .lines { margin: 0; padding: 0; list-style: none; }
  .folded { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: 0; padding: 0; list-style: none; color: var(--ink); font-size: var(--t-base); }
  .folded li { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-1); }
  .folded :global(ul.lines) { display: inline; }
  .folded :global(ul.lines li) { display: inline; }
  .folded :global(ul.lines li + li)::before { content: '；'; }
  .folded-label { color: var(--muted); font-size: var(--t-sm); font-weight: 650; }
  .grid tr.same-line th, .grid tr.same-line td { background: var(--panel); }
  .series-data { margin-block-start: var(--space-1); font-size: var(--t-sm); }
  .series-data summary { display: inline-flex; align-items: center; min-block-size: var(--target-min); color: var(--brand-ink); font-weight: 600; cursor: pointer; }
  .series-data ul { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin: 0; padding: 0; list-style: none; color: var(--ink-2); }
  .series-data li { white-space: nowrap; }
  .trend { display: block; inline-size: min(100%, 12rem, calc(var(--n) * 1.25rem + (var(--n) - 1) * 2px)); min-inline-size: 5.5rem; }
  .bars { display: flex; align-items: end; gap: 2px; block-size: 2.5rem; padding-block-end: 1px; border-block-end: 1px solid var(--axis); }
  .bar { flex: 1 1 0; border-radius: 2px 2px 0 0; background: var(--series-1); }
  .bar.zero { box-shadow: 0 0 0 0.5px var(--series-1); }
  .bar.none { background: transparent; border: 1px dashed var(--axis); border-block-end: 0; }
  /* Capacity drawn in place of enrolment: outlined, so it never reads as students. */
  .bars.capacity .bar:not(.none, .zero) { border: 1.5px solid var(--series-1); border-block-end: 0; background: color-mix(in srgb, var(--series-1) 14%, transparent); }
  .bar-axis { display: flex; justify-content: space-between; gap: var(--space-1); color: var(--muted); font-size: var(--t-xs); white-space: nowrap; }
  .stored { margin: var(--space-1) 0 0; color: var(--muted); font-size: var(--t-sm); }
  .links { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); }
  .links a { display: inline-flex; align-items: center; min-block-size: 2rem; font-size: var(--t-sm); font-weight: 600; }
  .token { display: inline-block; max-inline-size: 100%; overflow-wrap: anywhere; }
  .match-tag { display: inline-block; max-inline-size: 100%; margin-inline-start: var(--space-1); padding-inline: .35rem; border-radius: var(--radius-pill); background: var(--brand-wash); color: var(--brand-ink); font-size: var(--t-xs); font-weight: 650; }
  .grid th .match-tag, .grid th .same-tag { margin: 2px 0 0; }
  .group .match-tag, .p-group h2 .match-tag { background: var(--panel-raised); }
  .row-hint { display: block; margin-block-start: 2px; color: var(--muted); font-size: var(--t-xs); font-weight: 450; }
  .same-tag { display: inline-block; margin-inline-start: var(--space-1); padding-inline: .35rem; border-radius: var(--radius-pill); background: var(--chip); color: var(--muted); font-size: var(--t-xs); font-weight: 600; white-space: nowrap; }
  .group-note { display: block; color: var(--muted); font-size: var(--t-sm); font-weight: 450; }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

  .table-scroll { border: 1px solid var(--line); border-radius: var(--radius-panel); }
  .scroll-hint { display: none; margin: 0 0 var(--space-1); font-size: var(--t-sm); color: var(--muted); }
  .grid { inline-size: 100%; min-inline-size: calc(10rem + var(--cols) * 13rem); border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: var(--t-base); line-height: var(--leading-table); overflow-wrap: anywhere; }
  /* CJK names and rooms break at 、／spaces, not inside 「劉測試」 or 「綜合教學大樓」. */
  .grid td, .p-cell dd { word-break: keep-all; overflow-wrap: break-word; }
  .grid :is(th, td) { padding: var(--space-2) var(--space-3); border-block-end: 1px solid var(--line); text-align: start; vertical-align: top; }
  .grid thead th, .grid .corner { position: sticky; inset-block-start: var(--shell-height); z-index: 2; background: var(--table-head); border-block-end: 2px solid var(--line); }
  .grid .corner { inline-size: 10rem; vertical-align: bottom; font-size: var(--t-sm); color: var(--muted); }
  .grid tbody :is(a, summary) { scroll-margin-block-start: 13rem; }
  .grid tbody tr:not(.group):hover > :is(th, td) { background: var(--hover-row); }
  :global(html[data-large-text]) .grid thead th { position: static; }
  @container comparison (max-width: 62.25rem) {
    .four .table-scroll { overflow-x: auto; }
    .four .scroll-hint { display: block; }
    .four .grid thead th { position: static; }
  }
  @container comparison (max-width: 49.25rem) {
    .three .table-scroll { overflow-x: auto; }
    .three .scroll-hint { display: block; }
    .three .grid thead th { position: static; }
  }
  .grid thead .cand { font-weight: 450; }
  .grid .cand :global(.shortlist-toggle) { margin-block-start: var(--space-1); }
  .grid tbody th[scope='row'] { overflow-wrap: normal; position: sticky; inset-inline-start: 0; z-index: 1; background: var(--panel); color: var(--ink-2); font-size: var(--t-sm); font-weight: 650; }
  .grid tr.group th { padding-block: var(--space-2) var(--space-1); background: var(--brand-wash); color: var(--brand-ink); font-size: var(--t-base); font-weight: 750; }
  .grid tr.group .group-note { display: inline; margin-inline-start: var(--space-2); }
  .grid tr.same td { color: var(--ink-2); }
  .grid td { background: var(--panel-raised); }
  .grid tbody:last-child tr:last-child :is(th, td) { border-block-end: 0; }
  .phone, .p-jump { display: none; }
  @media (max-width: 48rem) {
    .compare-page { gap: var(--space-2); }
  }

  @container comparison (max-width: 47.99rem) {
    .desktop, .dek { display: none; }
    .phone { display: grid; gap: var(--space-3); }
    .notes { padding: 0 var(--space-2); }
    .notes ul { padding-block: var(--space-1); }
    .p-cell dd { word-break: normal; overflow-wrap: anywhere; }
    /* One compact row per candidate (full name, school, section, 不比這班): the sticky legend below
       carries the short names while scrolling, so the cards need not repeat it at full size. */
    .cands { display: grid; gap: 0; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel-raised); list-style: none; }
    .cands .cand { padding: var(--space-1) var(--space-2); overflow-wrap: anywhere; }
    .cands .cand + .cand { border-block-start: 1px solid var(--line); }
    .p-group { display: grid; gap: 0; border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel-raised); overflow: hidden; }
    .p-group h2 { margin: 0; padding: var(--space-2) var(--space-3); background: var(--brand-wash); color: var(--brand-ink); font-size: var(--t-base); }
    .p-row { padding: var(--space-2) var(--space-3); border-block-start: 1px solid var(--line); }
    .p-row h3 { margin: 0 0 var(--space-1); color: var(--ink-2); font-size: var(--t-sm); }
    .p-row dl { display: grid; gap: var(--space-2); margin: 0; }
    .p-cell dt { display: flex; flex-wrap: wrap; align-content: start; gap: 2px; max-inline-size: 5.5rem; }
    .p-cell { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-2); align-items: start; font-size: var(--t-base); overflow-wrap: anywhere; }
    .p-cell.only { display: block; }
    .p-cell dd { margin: 0; min-width: 0; }
    .p-jump { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: var(--space-2); }
    .p-jump a, .jump-back { display: inline-flex; align-items: center; justify-content: center; min-block-size: var(--target-min); font-size: var(--t-sm); font-weight: 650; }
    .p-jump > a { border: 1px solid var(--line); border-radius: var(--radius-pill); background: var(--panel-raised); text-decoration: none; }
    .highlights { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 0 var(--space-2); }
    .highlights a { min-inline-size: var(--target-min); }
    .p-group > .jump-back { border-block-start: 1px solid var(--line); }
    .p-row .jump-back { display: none; }
    .p-row:target { box-shadow: inset 3px 0 var(--brand); }
    .p-row:target .jump-back { display: inline-flex; float: right; margin-inline-start: var(--space-1); }
    .p-row:target dl { clear: both; }
    .p-group h2, .p-row, .p-row :is(summary, a) { scroll-margin-block-start: 6rem; }
    .p-row:focus-visible, .p-group h2:focus-visible { outline-offset: -3px; }
    .p-row :is(.links a, .sub-link) { min-block-size: var(--target-min); }
    .legend { position: fixed; inset-block-start: var(--shell-height, 0px); inset-inline: var(--space-4); z-index: 6; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px var(--space-2); margin-block-end: calc(-1 * var(--space-2)); padding: var(--space-1) var(--space-2); border: 1px solid var(--line); border-radius: var(--radius-card); background: color-mix(in srgb, var(--bg) 94%, transparent); font-size: var(--t-sm); font-weight: 600; }
    .legend > span { display: flex; align-items: start; gap: var(--space-1); min-width: 0; }
    .legend-name { min-width: 0; }
    .letter.tiny { inline-size: 1.25rem; block-size: 1.25rem; font-size: var(--t-xs); }
    .cands .cand-box { grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; }
    .cands .cand-box .cand-actions { grid-column: 3; }
    .cands .cand-text { display: block; font-size: var(--t-sm); line-height: 1.45; }
    .cands .cand-text > * { display: inline; }
    .cands .cand-title { display: inline-flex; max-inline-size: 100%; margin-inline-end: var(--space-1); font-size: var(--t-base); }
    .cands .cand-school { margin-inline-end: var(--space-1); }
    .cands .badges { margin-inline-start: var(--space-1); }
    .cands .letter { inline-size: 1.5rem; block-size: 1.5rem; font-size: var(--t-sm); }
  }
  /* Short answers can sit beside their labels. Longer values wrap onto their own line. */
  @container comparison (max-width: 18rem) {
    .highlights a { min-inline-size: 44px; }
    .p-group h2, .p-row, .p-row :is(summary, a) { scroll-margin-block-start: var(--space-1); }
    .cands .cand-box { grid-template-columns: auto minmax(0, 1fr); }
    .cands .cand-box .cand-actions { grid-column: 2; }
    /* Four full-width rows would cover too much of the screen: no floating legend at large text. */
    .legend.floating { display: none; }
    .p-row { padding: var(--space-2); }
    .p-row dl { gap: var(--space-1); }
    .p-cell { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-2); }
    .p-cell dd { max-inline-size: 100%; }
    .p-cell :global(.nums) { white-space: normal; }
    .p-cell dt { max-inline-size: none; align-items: center; gap: 2px var(--space-2); }
    .p-cell .cell-name { display: inline; color: var(--ink-2); font-size: var(--t-sm); font-weight: 650; }
  }
  :global(html[data-large-text]) .legend.floating, .inline-labels .legend { display: none; }
  /* Without a floating legend, keep each short name beside its column letter. */
  .cell-name { display: none; }
  :global(html[data-large-text]) .p-cell:not(.only), .inline-labels .p-cell:not(.only) { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-2); }
  :global(html[data-large-text]) .p-cell dt, .inline-labels .p-cell dt { max-inline-size: none; align-items: center; gap: 2px var(--space-2); }
  :global(html[data-large-text]) .cell-name, .inline-labels .cell-name { display: inline; color: var(--ink-2); font-size: var(--t-sm); font-weight: 650; }
</style>
