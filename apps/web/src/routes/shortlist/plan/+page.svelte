<script lang="ts">
  import ErrorState from '$lib/ui/ErrorState.svelte';
  import Planner from './planner.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>清交智慧排課｜UniCourse</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<header>
  <a href="/shortlist">← 候選清單</a>
  <h1>清交智慧排課</h1>
  <p>同學期最多產生五份週課表，可匯出行事曆。排課結果不代表選課成功。</p>
  {#if data.latest}
    <p>本站最新匯入學期為
      {#each data.latest as { school, term }, index}
        {#if index}、{/if}{school === 'nthu' ? '清大' : '陽明交大'}
        {#if term}<a href={`/?school=${school}&term=${encodeURIComponent(term)}`}>{term}</a>{:else}尚無資料{/if}
      {/each}。尚未匯入的學期暫時無法排課。</p>
  {:else}
    <p>暫時無法查詢兩校最新匯入學期，請核對候選班次的學期。</p>
  {/if}
</header>

{#if data.unavailable}
  <ErrorState level={2} title="暫時無法讀取候選清單" description="請稍後再試。" retryHref="/shortlist/plan" />
{:else if !data.offerings.length}
  <section>
    <h2>先加入清大或陽明交大的班次</h2>
    {#if data.shortlist.ids.length}
      <p>目前候選的 {data.shortlist.ids.length} 班來自其他學校、已下架或找不到。仍可回候選清單查看。</p>
    {/if}
    <p>在查課結果按「加入候選」，再回來安排課表。</p>
    <a href="/?school=nthu">查清大課程 →</a>
    <a href="/?school=nycu">查陽明交大課程 →</a>
  </section>
{:else}
  {#if data.shortlist.ids.length > data.offerings.length}
    <p class="skipped">另有 {data.shortlist.ids.length - data.offerings.length} 班來自其他學校、已下架或找不到，未納入排課。</p>
  {/if}
  <noscript>請啟用 JavaScript，才能編輯條件、產生課表與下載行事曆。</noscript>
  {#key JSON.stringify([data.user?.username, data.offerings.map((o) => [o.id, o.importedAt])])}
    <Planner offerings={data.offerings} terms={data.terms} owner={data.user?.username ?? null} />
  {/key}
{/if}

<style>
  header { margin-block-end: var(--space-4); }
  h1, h2, p { margin: 0; }
  h1 { font-size: var(--t-2xl); line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); }
  h2 { font-size: var(--t-lg); }
  p { margin-block-start: var(--space-1); color: var(--ink-2); font-size: var(--t-base); }
  header p + p { color: var(--muted); font-size: var(--t-sm); }
  @media (max-width: 40rem) { header { margin-block-end: var(--space-2); } }
  .skipped, noscript { display: block; margin-block: var(--space-3); padding: var(--space-2) var(--space-3); background: var(--warn-wash); border-radius: var(--radius-control); }
  section { padding: var(--space-5); border-radius: var(--radius-panel); background: var(--panel); border: 1px solid var(--line); }
  header > a, section a { display: inline-flex; align-items: center; min-height: var(--target-min); margin-inline-end: var(--space-4); font-weight: 650; }
</style>
