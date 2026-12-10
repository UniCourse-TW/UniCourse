<script lang="ts">
  import { compareTerms } from './course-history';
  import { savedAtLabel, searchKnown, type CachedList, type CachedOffering } from './offline-cache';
  import { offeringLabel } from './shortlist-format';
  import ShortlistToggle from './shortlist-toggle.svelte';

  interface Props {
    list: CachedList;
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
  const label = (item: CachedOffering) => offeringLabel({ title: item.title, schoolName: item.schoolName, term: item.term, classCode: item.classCode });
</script>

<!-- Shown only while the catalog is unreachable: the copy this browser kept from its last successful reads. -->
<section class="offline" aria-labelledby={`${uid}-title`}>
  <svelte:element this={`h${level}`} id={`${uid}-title`} class="title">{title}</svelte:element>
  <p class="note">{note}<span class="saved">（這個瀏覽器在 <time datetime={list.savedAt}>{savedAtLabel(list.savedAt)}</time> 保存）</span></p>

  {#if searchable !== undefined}
    <div class="find" role="search" aria-label="在看過的班次裡找">
      <label for={`${uid}-q`}>在這個瀏覽器看過的班次裡找</label>
      <input id={`${uid}-q`} type="search" value={query ?? searchable} placeholder="課名、課號、學校或教師" maxlength="100"
        oninput={(event) => (query = event.currentTarget.value)} aria-describedby={`${uid}-count`} />
      <p class="count" id={`${uid}-count`} role="status">{query === null ? `上次搜尋的 ${shown.items.length} 班` : `找到 ${shown.items.length} 班（只含看過的班次）`}</p>
    </div>
  {/if}

  {#if comparable && side.length >= 2}
    <!-- What is known side by side: teacher, time and room. Seats and history wait for the catalog. -->
    <div class="side">
      <table>
        <caption>並排看舊摘要：{side.length} 班（人數與歷年要等資料庫恢復）</caption>
        <thead><tr><td></td>{#each side as item (item.id)}<th scope="col">{item.title}<span class="sub">{item.schoolName}・{item.term}{#if item.classCode}・班次 {item.classCode}{/if}</span></th>{/each}</tr></thead>
        <tbody>
          <tr><th scope="row">教師</th>{#each side as item (item.id)}<td>{item.instructors.join('、') || '未公布'}</td>{/each}</tr>
          <tr><th scope="row">時間地點</th>{#each side as item (item.id)}<td>{#each item.schedule as line, index (index)}<span class="line">{line}</span>{:else}未公布{/each}</td>{/each}</tr>
        </tbody>
      </table>
    </div>
  {/if}

  {#each groups as [term, rows] (term)}
    {#if term}<h3 class="term"><span class="mono">{term}</span> 學期</h3>{/if}
    <ul>
      {#each rows as item (item.id)}
        <li>
          {#if comparable}
            <label class="pick"><input type="checkbox" checked={chosen.includes(item.id)} disabled={!chosen.includes(item.id) && chosen.length >= LIMIT}
              onchange={(event) => pick(item.id, event.currentTarget.checked)} /><span class="sr-only">並排看 {label(item)}</span></label>
          {/if}
          <div class="body">
            <p class="name"><strong>{item.title}</strong><span class="meta">{item.schoolName}・<span class="mono">{item.term}</span>{#if item.classCode}・班次 <span class="mono">{item.classCode}</span>{/if}</span></p>
            <p class="facts">
              <span>{item.instructors.length ? item.instructors.join('、') : '教師未公布'}</span>
              {#each item.schedule as line, index (index)}<span>{line}</span>{:else}<span>時間未公布</span>{/each}
            </p>
          </div>
          <div class="acts">
            {#if action}<ShortlistToggle id={item.id} label={label(item)} size="compact" removeOnly={action === 'remove'} />{/if}
            {#if item.sourceUrl}<a class="source" href={item.sourceUrl} target="_blank" rel="noopener noreferrer">校方課程頁<span aria-hidden="true"> ↗</span><span class="sr-only">：{label(item)}（外部網站）</span></a>{/if}
          </div>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="none">沒有符合的班次；資料庫恢復後可以搜尋全部班次。</p>
  {/each}
</section>

<style>
  /* min-inline-size: 0 so the side-by-side table scrolls inside its box instead of widening the page. */
  .offline { min-inline-size: 0; margin-block-start: var(--space-4); padding: var(--space-3) var(--space-4); border: 1px dashed var(--control-line); border-radius: var(--radius-panel); background: var(--panel); }
  .title { margin: 0; font-size: var(--t-md); }
  .note { margin: var(--space-1) 0 var(--space-2); color: var(--ink-2); font-size: var(--t-base); }
  .saved { color: var(--muted); }
  .find { display: grid; gap: var(--space-1); margin-block-end: var(--space-2); }
  .find label { color: var(--ink-2); font-size: var(--t-sm); font-weight: 650; }
  .find input { min-block-size: var(--target-min); padding: 0 var(--space-2); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--ink); font: inherit; font-size: 1rem; }
  .count { margin: 0; color: var(--muted); font-size: var(--t-sm); }
  .side { margin-block: var(--space-2); overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel-raised); }
  .side table { inline-size: 100%; border-collapse: collapse; font-size: var(--t-sm); }
  .side caption { padding: var(--space-2); color: var(--ink-2); font-weight: 650; text-align: start; }
  .side th, .side td { padding: var(--space-2); border-block-start: 1px solid var(--line); text-align: start; vertical-align: top; }
  .side thead th { min-inline-size: 8rem; color: var(--ink); }
  .side tbody th { color: var(--muted); white-space: nowrap; }
  .sub, .line { display: block; }
  .sub { color: var(--ink-2); font-weight: 500; }
  .term { margin: var(--space-3) 0 0; font-size: var(--t-base); }
  ul { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 var(--space-3); align-items: center; padding-block: var(--space-2); border-block-start: 1px solid var(--line); }
  li:has(.pick) { grid-template-columns: auto minmax(0, 1fr) auto; }
  .pick { display: grid; place-items: center; min-inline-size: var(--target-min); min-block-size: var(--target-min); }
  .pick input { inline-size: 1.15rem; block-size: 1.15rem; accent-color: var(--brand); }
  .name, .facts { margin: 0; }
  .name { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); align-items: baseline; }
  .meta { color: var(--ink-2); font-size: var(--t-sm); }
  .facts { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); color: var(--ink-2); font-size: var(--t-sm); }
  .mono { font-family: var(--font-mono); }
  .acts { display: flex; flex-wrap: wrap; align-items: center; justify-content: end; gap: var(--space-1) var(--space-2); }
  .source { display: inline-flex; align-items: center; min-block-size: var(--target-min); padding-inline: var(--space-1); color: var(--brand-ink); font-size: var(--t-sm); font-weight: 600; white-space: nowrap; }
  .none { margin: var(--space-2) 0 0; color: var(--ink-2); font-size: var(--t-base); }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (max-width: 40rem) {
    li, li:has(.pick) { grid-template-columns: auto minmax(0, 1fr); }
    li:not(:has(.pick)) { grid-template-columns: 1fr; }
    .acts { grid-column: 1 / -1; justify-content: start; }
    li:has(.pick) .acts { grid-column: 2; }
  }
</style>
