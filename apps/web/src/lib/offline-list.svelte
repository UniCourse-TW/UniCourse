<script lang="ts">
  import { compareTerms } from './course-history';
  import { savedAtLabel, searchKnown, type CachedList, type CachedOffering } from './offline-cache';
  import { isHttpUrl } from './format';
  import { offeringLabel } from './shortlist-format';
  import type { ComponentProps } from 'svelte';
  import SectionSummary from './section-summary.svelte';
  import ShortlistToggle from './shortlist-toggle.svelte';

  interface Props {
    /** A course or comparison can combine sections saved at different times. */
    list: CachedList | { ids: string[]; items: CachedOffering[]; savedAt: Map<string, string> };
    /** Heading text, e.g. 「上次查到的班次」. */
    title: string;
    /** One sentence on what this is and what still works. */
    note: string;
    level?: 2 | 3;
    /** Per row: save it to the shortlist (search) or remove it (shortlist). */
    action?: 'add' | 'remove';
    /** Offer a box to search every section this browser has read (the catalog is down). */
    searchable?: string;
    /** Group rows by term and let 2–4 of them be put side by side (shortlist). */
    comparable?: boolean;
  }

  let { list, title, note, level = 2, action, searchable, comparable = false }: Props = $props();
  const uid = $props.id();
  const LIMIT = 4;
  const letters = ['A', 'B', 'C', 'D'];

  let query = $state<string | null>(null);
  let shown = $derived.by(() => (query === null || !query.trim() ? list : searchKnown(query) ?? { ...list, items: [] }));
  let groups = $derived.by(() => {
    if (!comparable) return [['', shown.items]] as [string, CachedOffering[]][];
    const byTerm = new Map<string, CachedOffering[]>();
    for (const item of shown.items) byTerm.set(item.term, [...(byTerm.get(item.term) ?? []), item]);
    return [...byTerm].sort(([left], [right]) => compareTerms(right, left));
  });
  let picked = $state<string[] | null>(null);
  let chosen = $derived((picked ?? groups[0]?.[1].slice(0, LIMIT).map((item) => item.id) ?? []).filter((id) => shown.items.some((item) => item.id === id)));
  let side = $derived(chosen.map((id) => shown.items.find((item) => item.id === id)!).filter(Boolean));

  function pick(id: string, on: boolean) {
    const rest = chosen.filter((value) => value !== id);
    picked = on ? [...rest, id].slice(0, LIMIT) : rest;
  }
  /** A kept summary in the shape of a section row; credits, 必選修 and seats are not kept, so they stay out. */
  function asOffering(item: CachedOffering): ComponentProps<typeof SectionSummary>['offering'] {
    return {
      id: item.id, title: item.title, school: item.school ?? '', schoolName: item.schoolName, term: item.term, classCode: item.classCode, courseCode: item.courseCode,
      instructors: item.instructors, credits: null, requirement: null, requirementText: null, schedule: null, scheduleText: null, isDemo: item.isDemo ?? false
    };
  }
  const label = (item: CachedOffering) => offeringLabel({ title: item.title, schoolName: item.schoolName, term: item.term, classCode: item.classCode });
</script>

<!-- Shown only while the catalog is unreachable: the copy this browser kept from its last successful reads. -->
<section class="offline" class:recovered={'ids' in list} aria-labelledby={`${uid}-title`}>
  <svelte:element this={`h${level}`} id={`${uid}-title`} class="title">{title}</svelte:element>
  <p class="note">{note}{#if !('ids' in list)}<span class="saved">（這個瀏覽器在 <time datetime={list.savedAt}>{savedAtLabel(list.savedAt)}</time> 保存）</span>{/if}</p>

  {#if searchable !== undefined}
    <div class="find" role="search" aria-label="在看過的班次裡找">
      <label for={`${uid}-q`}>在這個瀏覽器看過的班次裡找（不需連線）</label>
      <input id={`${uid}-q`} type="search" value={query ?? searchable} placeholder="課名、課號、學校或教師" maxlength="100"
        oninput={(event) => (query = event.currentTarget.value)} aria-describedby={`${uid}-count`} />
      <p class="count" id={`${uid}-count`} role="status">{query === null ? `上次搜尋的 ${shown.items.length} 個班次` : `找到 ${shown.items.length} 個班次（只含看過的）`}</p>
    </div>
  {/if}


  {#if comparable}<p class="count" id={`${uid}-cap`}>已勾 <span class="ui-tabular">{chosen.length}</span>／{LIMIT} 班並排；最多 {LIMIT} 班，取消一班才能換</p>{/if}
  {#each groups as [term, rows] (term)}
    {#if term}<h3 class="term"><span class="mono">{term}</span> 學期</h3>{/if}
    <ul>
      {#each rows as item (item.id)}
        {@const capped = !chosen.includes(item.id) && chosen.length >= LIMIT}
        <li>
          {#if 'ids' in list}
            {@const date = list.savedAt.get(item.id)!}
            <p class="count">{#if list.ids.length > 1}第 {list.ids.indexOf(item.id) + 1} 筆 · {/if}這個瀏覽器於 <time datetime={date}>{savedAtLabel(date)}</time> 保存</p>
          {/if}
          <!-- The same row as the live lists, minus what only the catalog can say (course page, credits, seats). -->
          <SectionSummary offering={asOffering(item)} lines={item.schedule} href={null} seats={false} showCredits={false} linkTeachers={false} heading={comparable || level === 3 ? 'h4' : 'h3'} hideTerm={comparable}>
            {#snippet lead()}
              {#if comparable}
                <label class="pick"><input type="checkbox" checked={chosen.includes(item.id)} disabled={capped}
                  aria-describedby={capped ? `${uid}-cap` : undefined}
                  onchange={(event) => pick(item.id, event.currentTarget.checked)} /><span class="sr-only">並排看 {label(item)}</span></label>
              {/if}
            {/snippet}
            {#snippet actions()}
              <div class="acts">
                {#if action}<ShortlistToggle id={item.id} label={label(item)} size="compact" removeOnly={action === 'remove'} />{/if}
                {#if item.sourceUrl && isHttpUrl(item.sourceUrl)}<a class="source" href={item.sourceUrl} target="_blank" rel="noopener noreferrer">校方課程頁<span aria-hidden="true"> ↗</span><span class="sr-only">：{label(item)}（外部網站）</span></a>{/if}
              </div>
            {/snippet}
          </SectionSummary>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="none">沒有符合的班次；資料庫恢復後可以搜尋全部班次。</p>
  {/each}
  {#if comparable && side.length >= 2}
    <!-- What is known side by side: teacher, time and room. Seats and history wait for the catalog. After the
         list, so the reader meets the sections before the comparison of the ticked ones. -->
    <section class="side-wrap" aria-labelledby={`${uid}-side`}>
      <h3 class="side-title" id={`${uid}-side`}>並排看勾選的 {side.length} 班<span class="saved">（舊摘要；人數與歷年要等資料庫恢復）</span></h3>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (The region scrolls sideways and supports keyboard scrolling.) -->
      <div class="side" role="region" aria-labelledby={`${uid}-side`} tabindex="0">
        <table>
          <thead><tr><td></td>{#each side as item, index (item.id)}<th scope="col"><span class="letter" aria-hidden="true">{letters[index]}</span>{item.title}<span class="sub">{item.schoolName}・{item.term}{#if item.classCode}・班次 {item.classCode}{/if}</span></th>{/each}</tr></thead>
          <tbody>
            <tr><th scope="row">教師</th>{#each side as item (item.id)}<td>{item.instructors.join('、') || '未公布'}</td>{/each}</tr>
            <tr><th scope="row">時間地點</th>{#each side as item (item.id)}<td>{#each item.schedule as line, index (index)}<span class="line">{line}</span>{:else}未公布{/each}</td>{/each}</tr>
          </tbody>
        </table>
      </div>
      <!-- Phones: one block per row, the ticked sections lettered inside it (as on the live comparison). -->
      <div class="side-stack">
        <ol class="side-legend">{#each side as item, index (item.id)}<li><span class="letter" aria-hidden="true">{letters[index]}</span>{item.title}<span class="sub-inline">{item.schoolName}・{item.term}{#if item.classCode}・班次 {item.classCode}{/if}</span></li>{/each}</ol>
        {#each [['教師', (item: CachedOffering) => [item.instructors.join('、') || '未公布']], ['時間地點', (item: CachedOffering) => item.schedule.length ? item.schedule : ['未公布']]] as [name, values] (name)}
          {@const read = values as (item: CachedOffering) => string[]}
          <div class="srow">
            <h4>{name}</h4>
            <dl>{#each side as item, index (item.id)}<div><dt><span class="letter" aria-hidden="true">{letters[index]}</span><span class="sr-only">{label(item)}</span></dt><dd>{#each read(item) as line, at (at)}<span class="line">{line}</span>{/each}</dd></div>{/each}</dl>
          </div>
        {/each}
      </div>
    </section>
  {/if}
</section>

<style>
  /* min-inline-size: 0 so the side-by-side table scrolls inside its box instead of widening the page. */
  .offline { min-inline-size: 0; margin-block-start: var(--space-4); padding: var(--space-3) var(--space-4); border: 1px solid var(--control-line); border-radius: var(--radius-panel); background: var(--panel); }
  .title { margin: 0; font-size: var(--t-md); }
  .recovered { margin-block-start: 0; --summary-cols: 1fr 2fr; }
  .recovered li > .count { margin-block-end: var(--space-1); }
  @media (min-width: 60rem) {
    .recovered ul:has(li + li) { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--space-5); }
  }
  .note { margin: var(--space-1) 0 var(--space-2); color: var(--ink-2); font-size: var(--t-base); }
  .saved { color: var(--muted); }
  .find { display: grid; gap: var(--space-1); margin-block-end: var(--space-2); }
  .find label { color: var(--ink-2); font-size: var(--t-sm); font-weight: 650; }
  .find input { min-block-size: var(--target-min); padding: 0 var(--space-2); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--ink); font: inherit; font-size: 1rem; }
  .count { margin: 0; color: var(--muted); font-size: var(--t-sm); }
  .side-wrap { margin-block-start: var(--space-3); }
  .side-title { margin: 0; font-size: var(--t-base); }
  .side:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .letter { display: inline-grid; place-items: center; inline-size: 1.4rem; block-size: 1.4rem; margin-inline-end: var(--space-1); border-radius: 50%; background: var(--brand); color: var(--on-brand); font-size: var(--t-xs); font-weight: 750; vertical-align: middle; }
  .side-stack { display: none; }
  .side-legend { display: grid; gap: var(--space-1); margin: var(--space-2) 0; padding: 0; list-style: none; font-size: var(--t-sm); font-weight: 650; }
  .sub-inline { margin-inline-start: var(--space-1); color: var(--ink-2); font-weight: 450; }
  .srow { padding-block: var(--space-2); border-block-start: 1px solid var(--line); }
  .srow h4 { margin: 0 0 var(--space-1); color: var(--ink-2); font-size: var(--t-sm); }
  .srow dl { display: grid; gap: var(--space-1); margin: 0; }
  .srow dl > div { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-2); font-size: var(--t-sm); }
  .srow dd { margin: 0; word-break: keep-all; overflow-wrap: break-word; }
  .side { margin-block: var(--space-2); overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel-raised); }
  .side table { inline-size: 100%; border-collapse: collapse; font-size: var(--t-sm); }
  .side td { word-break: keep-all; overflow-wrap: break-word; }
  .side th, .side td { padding: var(--space-2); border-block-start: 1px solid var(--line); text-align: start; vertical-align: top; }
  .side thead th { min-inline-size: 8rem; color: var(--ink); }
  .side tbody th { color: var(--muted); white-space: nowrap; }
  .sub, .line { display: block; }
  .sub { color: var(--ink-2); font-weight: 500; }
  .term { margin: var(--space-3) 0 0; font-size: var(--t-base); }
  ul { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
  li { padding-block: var(--space-2); border-block-start: 1px solid var(--line); }
  /* Credits are not in the kept copy: leave the fact out rather than call it 「未公布」. */
  .pick { display: grid; place-items: center; min-inline-size: var(--target-min); min-block-size: var(--target-min); margin-block-start: calc(-1 * var(--space-2)); }
  .pick input { inline-size: 1.15rem; block-size: 1.15rem; accent-color: var(--brand); }
  .pick input:disabled { opacity: 1; }
  .mono { font-family: var(--font-mono); }
  .acts { display: flex; flex-wrap: wrap; align-items: center; justify-content: end; gap: var(--space-1) var(--space-2); }
  .source { display: inline-flex; align-items: center; min-block-size: var(--target-min); padding-inline: var(--space-1); color: var(--brand-ink); font-size: var(--t-sm); font-weight: 600; white-space: nowrap; }
  .none { margin: var(--space-2) 0 0; color: var(--ink-2); font-size: var(--t-base); }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (max-width: 40rem) {
    .side { display: none; }
    .side-stack { display: block; }
    /* Phones: 加入／移出 and 校方課程頁 go under the facts, so the title and school keep the full width. */
    .offline :global(.section-summary .actions) { grid-row: 3; grid-column: 1 / -1; }
    .offline :global(.section-summary.with-lead .actions) { grid-column: 2 / -1; }
    .acts { justify-content: start; }
  }
</style>
