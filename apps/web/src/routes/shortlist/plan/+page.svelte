<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { compareFields, compareHref, readCompareOrigin } from '$lib/compare-return';
  import { overviewSearchHref } from '$lib/overview-paths';
  import { lastSearch } from '$lib/search-return';
  import SearchReturnLink from '$lib/search-return-link.svelte';
  import { sectionCode } from '$lib/shortlist-format';
  import { recallSections } from '$lib/offline-cache';
  import OfflineList from '$lib/offline-list.svelte';
  import ErrorState from '$lib/ui/ErrorState.svelte';
  import Planner from './planner.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let origin = $derived(readCompareOrigin(page.url.searchParams));
  let retryHref = $derived.by(() => {
    const requested = page.url.searchParams.getAll('term');
    const params = new URLSearchParams(origin ? compareFields(origin) : {});
    if (requested.length === 1) params.set('term', requested[0]);
    return `/shortlist/plan${params.size ? '?' + params : ''}`;
  });
  /** What this browser last read about the saved sections, shown while the catalog cannot be read. */
  let offline = $state<ReturnType<typeof recallSections>>(null);
  $effect(() => {
    offline = data.unavailable === 'offerings' ? recallSections(data.shortlist.ids, data.shortlist.ids) : null;
  });
  let previous = $state<{ query: string; term?: string }>();
  onMount(() => {
    const last = lastSearch();
    if (!last) return;
    const params = new URLSearchParams(last.href.slice(2));
    previous = { query: last.query, term: params.get('all_terms') === '1' ? 'all' : params.get('term') || undefined };
  });

  function reasons({ offering }: (typeof data.skipped)[number]) {
    if (!offering) return '找不到班次資料，可到候選清單重新讀取或移出。';
    return [
      offering.school !== 'nthu' && offering.school !== 'nycu' && '目前只支援清大與陽明交大。',
      !offering.active && '已不在校方最新開課資料中（已下架）。'
    ].filter(Boolean).join('');
  }
</script>

<svelte:head>
  <title>清交智慧排課｜UniCourse</title>
  <meta name="robots" content="noindex" />
</svelte:head>

{#snippet skipped()}
  <ul class="skipped-list">
    {#each data.skipped as item (item.id)}
      <li>
        {#if item.offering}
          <a href={`/courses/${item.id}`}>{item.offering.title}</a>
          <span>{item.offering.schoolName} · {item.offering.term} · {sectionCode(item.offering)}</span>
        {:else}
          <a href="/shortlist">班次 ID {item.id}</a>
        {/if}
        <span><strong>原因：</strong>{reasons(item)}</span>
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet latest()}
  {#if data.latest}
    <p class="latest">本站最新匯入學期
      {#each data.latest as { school, term }}
        {@const name = school === 'nthu' ? '清大' : '陽明交大'}
        {#if term}<a href={`/?school=${school}&term=${encodeURIComponent(term)}`}>{name} {term}</a>{:else}<span>{name}尚無資料</span>{/if}
      {/each}
      <span>尚未匯入的學期暫時無法排課。</span>
    </p>
  {:else if !data.unavailable}
    <p class="latest">暫時無法查詢兩校最新匯入學期，請核對候選班次的學期。</p>
  {/if}
{/snippet}

<header>
  <nav aria-label="返回課程">
    <a href="/shortlist">← 候選清單</a>
    {#if origin}
      <a href={`${compareHref(origin.ids, origin.differences)}#compare-plan`}>回到並排比較（{origin.ids.length} 班{origin.differences ? '・只看差異' : ''}）</a>
    {/if}
    <SearchReturnLink />
  </nav>
  <h1>清交智慧排課</h1>
  <p>最多產生五份同學期週課表。試排不代表選課成功。</p>
  {#if !data.offerings.length}{@render latest()}{/if}
</header>

{#if data.unavailable}
  {@const terms = data.latest ? '' : '兩校最新匯入學期也暫時查不到。'}
  {#if data.unavailable === 'shortlist'}
    <ErrorState level={2} title="暫時無法讀取帳號的候選清單" description={`目前無法確認存了哪些班次，所以不能排課。${terms}請稍後再試一次。`} {retryHref} />
  {:else}
    <ErrorState level={2} title="暫時無法讀取候選班次資料" description={`已讀到清單中的 ${data.saved} 個班次編號，但讀不到課名、學分與上課時間，所以不能排課。${terms}請稍後再試一次。`} {retryHref} />
    {#if offline}
      <div class="kept"><OfflineList list={offline} title={`上次讀到的班次摘要（${offline.items.length}／${data.saved} 班）`}
        note="恢復前只能查看教師與上課時間，不能排課或匯出。資料可能已變動，請以恢復後的內容為準。" /></div>
    {/if}
  {/if}
{:else if !data.offerings.length}
  <section>
    <h2>先加入清大或陽明交大的班次</h2>
    {#if data.skipped.length}
      <p>目前候選的 {data.skipped.length} 班都無法排課，原因如下。</p>
      {@render skipped()}
    {/if}
    <p>在查課結果按「加入候選」，再回來安排課表。</p>
    {#if previous?.query || previous?.term}
      <p class="scope">換校搜尋{previous.query ? `「${previous.query}」` : ''}（{previous.term === 'all' ? '全部學期' : previous.term || '預設學期'}）</p>
    {/if}
    <a href={overviewSearchHref({ ...previous, school: 'nthu' })}>查清大課程 →</a>
    <a href={overviewSearchHref({ ...previous, school: 'nycu' })}>查陽明交大課程 →</a>

  </section>
{:else}
  {#if data.skipped.length}
    <details>
      <summary>另有 {data.skipped.length} 班未納入排課，查看課程與原因</summary>
      {@render skipped()}
    </details>
  {/if}
  <noscript>請啟用 JavaScript，才能編輯條件、產生課表與下載行事曆。</noscript>
  {#key JSON.stringify([data.user?.username, data.linkedTerm, data.offerings.map((o) => [o.id, o.importedAt])])}
    <Planner offerings={data.offerings} terms={data.terms} linkedTerm={data.linkedTerm} owner={data.user?.username ?? null} {latest} />
  {/key}
{/if}

<style>
  header { margin-block-end: var(--space-4); }
  h1, h2, p { margin: 0; }
  h1 { font-size: var(--t-2xl); line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); }
  h2 { font-size: var(--t-lg); }
  p { margin-block-start: var(--space-1); color: var(--ink-2); font-size: var(--t-base); }
  .latest { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--space-2); color: var(--muted); font-size: var(--t-sm); }
  .scope { overflow-wrap: anywhere; }
  .kept { margin-block-start: var(--space-4); }
  .latest a { display: inline-flex; align-items: center; min-block-size: var(--target-min); }
  @media (min-width: 60rem) {
    header { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--space-4); }
    header nav, h1 { flex: 0 1 auto; }
    h1 { margin-inline-end: auto; }
  }
  @media (max-width: 40rem) { header { margin-block-end: var(--space-2); } }
  noscript { display: block; margin-block: var(--space-3); padding: var(--space-2) var(--space-3); background: var(--warn-wash); border-radius: var(--radius-control); }
  summary { display: list-item; padding-block: var(--space-3); min-block-size: var(--target-min); color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; cursor: pointer; }
  .skipped-list { margin: 0 0 var(--space-3); padding: 0; list-style: none; overflow-wrap: anywhere; }
  .skipped-list li { padding-block: var(--space-1) var(--space-2); border-block-start: 1px solid var(--line); }
  .skipped-list a { display: inline-flex; align-items: center; min-block-size: var(--target-min); font-weight: 500; }
  .skipped-list span { display: block; color: var(--ink-2); font-size: var(--t-sm); }
  section { padding: var(--space-5); border-radius: var(--radius-panel); background: var(--panel); border: 1px solid var(--line); }
  header nav { display: flex; align-items: center; flex-wrap: wrap; gap: 0 var(--space-3); }
  header nav a, section a { display: inline-flex; align-items: center; min-height: var(--target-min); margin-inline-end: var(--space-4); font-weight: 500; }
</style>
