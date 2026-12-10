<script lang="ts">
  import { enhance } from '$app/forms';
  import { goto, invalidate } from '$app/navigation';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import type { CompareItem } from '@unicourse/api-client';
  import { loginHref } from '$lib/community-paths';
  import { compareTerms } from '$lib/course-history';
  import { credits, requirement } from '$lib/format';
  import { instructorHref } from '$lib/overview-paths';
  import SearchReturnLink from '$lib/search-return-link.svelte';
  import { meetingLines, offeringLabel, percent, sectionCode } from '$lib/shortlist-format';
  import ShortlistToggle from '$lib/shortlist-toggle.svelte';
  import { messageOf, shortlistUi } from '$lib/shortlist-ui.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import ErrorState from '$lib/ui/ErrorState.svelte';
  import { recall, remember, type CachedList } from '$lib/offline-cache';
  import OfflineList from '$lib/offline-list.svelte';
  import { displayValue } from '$lib/ui/format';
  import type { PageProps } from './$types';

  const COMPARE_LIMIT = 4;
  let { data, form }: PageProps = $props();
  let shortlist = $derived(data.shortlist);
  let items = $derived(data.items);
  let signedIn = $derived(Boolean(data.user));
  /** Newest term first; within a term, the order the items were saved (newest first). */
  let groups = $derived.by(() => {
    const byTerm = new Map<string, CompareItem[]>();
    for (const item of items) {
      const list = byTerm.get(item.offering.term) ?? [];
      list.push(item);
      byTerm.set(item.offering.term, list);
    }
    return [...byTerm].sort(([left], [right]) => compareTerms(right, left));
  });
  /** Pre-ticked: the first offerings of the newest term, up to the comparison limit. */
  let defaultPicked = $derived((groups[0]?.[1] ?? []).slice(0, COMPARE_LIMIT).map((item) => item.offering.id));
  let picked = $state<string[] | null>(null);
  let chosen = $derived((picked ?? defaultPicked).filter((id) => items.some((item) => item.offering.id === id)));
  let full = $derived(chosen.length >= COMPARE_LIMIT);
  let here = $derived(page.url.pathname + page.url.search);
  let importing = $state(false);
  /** The 4-班 cap and the 2-班 minimum are only enforced once JavaScript runs: a plain form post can
   *  tick any boxes, and the compare page keeps the first four (and explains a short pick). */
  let enhanced = $state(false);
  onMount(() => {
    enhanced = true;
    // Coming back from a comparison keeps the boxes the student ticked (this tab only).
    try {
      const kept = JSON.parse(sessionStorage.getItem(PICKED_KEY) ?? 'null');
      if (Array.isArray(kept)) picked = kept.filter((id): id is string => typeof id === 'string');
    } catch { /* storage unavailable */ }
  });

  /** The summaries last read here, shown (for the saved IDs only) while the catalog is unreachable. */
  let offline = $state<CachedList | null>(null);
  $effect(() => {
    if (items.length) {
      remember('shortlist', '候選清單', items.map((item) => item.offering));
      offline = null;
    } else if (data.listError && shortlist.ids.length) {
      const kept = recall('shortlist');
      const saved = new Set(shortlist.ids);
      offline = kept ? { ...kept, items: kept.items.filter((item) => saved.has(item.id)) } : null;
    }
  });

  const PICKED_KEY = 'uc:compare-picked';
  function toggle(id: string, checked: boolean) {
    const current = chosen.filter((value) => value !== id);
    picked = checked ? [...current, id].slice(0, COMPARE_LIMIT) : current;
    try { sessionStorage.setItem(PICKED_KEY, JSON.stringify(picked)); } catch { /* the default pick is fine */ }
  }

  function compare(event: SubmitEvent) {
    event.preventDefault();
    if (chosen.length < 2) return;
    // Keep the list's order, so columns match what the reader sees here.
    const ordered = groups.flatMap(([, list]) => list.map((item) => item.offering.id)).filter((id) => chosen.includes(id));
    goto(`/shortlist/compare?ids=${ordered.join('.')}`);
  }

  /** The item that takes a removed item's place (the next one, else the previous one). */
  function neighbour(id: string) {
    const order = groups.flatMap(([, list]) => list.map((item) => item.offering.id));
    const index = order.indexOf(id);
    return order[index + 1] ?? order[index - 1] ?? null;
  }

  /** The removed row is gone, so keyboard focus moves to its neighbour's title (or the page heading). */
  function focusAfterRemoval(next: string | null) {
    requestAnimationFrame(() => {
      const target = (next && document.querySelector<HTMLElement>(`#item-${next} h3 a`)) || document.querySelector<HTMLElement>('.shortlist-page h1');
      target?.focus();
    });
  }

  function newer(item: CompareItem) {
    const latest = item.course.latestActiveTerm;
    return latest && compareTerms(latest, item.offering.term) > 0 && item.course.latestActiveOfferingId ? latest : null;
  }
</script>

<svelte:head>
  <title>候選清單｜UniCourse</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<div class="shortlist-page">
  <SearchReturnLink fallback={shortlist.ids.length ? { href: '/#course-search', label: '去查課' } : undefined} />
  <header class="head">
    <h1 tabindex="-1">候選清單</h1>
    <p class="dek">
      {#if shortlist.ids.length}<span class="ui-tabular">{displayValue(shortlist.ids.length)} / {shortlist.limit} 班</span>{/if}
      {#if shortlist.source === 'account'}<span>已存到帳號 @{data.user?.username}，換裝置登入也看得到</span>
      {:else}<span>存在這個瀏覽器（未登入）</span>{/if}
    </p>
    {#if shortlist.ids.length && !data.listError}<p class="explain">候選是<strong>某學期的一個班次</strong>；比較時也會列出同校同課號的<strong>歷年資料</strong>。</p>{/if}
  </header>

  {#if form?.message}
    <p class="notice error" role="alert">{form.message}</p>
  {/if}

  {#if shortlist.unavailable || data.listError}
    <ErrorState level={2} title="暫時無法讀取候選清單" description={shortlist.unavailable ? '帳號裡的清單沒有遺失，請稍後再試。' : '清單沒有遺失，但目前無法取得班次資料，請稍後再試。'} retryHref={here} />
  {/if}

  <!-- After a load error the recovery links come first; the heading line already says where the list is. -->
  {#if shortlist.source === 'local' && shortlist.ids.length && !data.listError}
    <section class="storage" aria-label="清單存放位置">
      <p><strong>只存在這個瀏覽器。</strong>清除瀏覽資料或換裝置就看不到；登入後可以存到帳號。</p>
      <a class="button" href={loginHref('/shortlist')}>登入並存到帳號</a>
    </section>
  {:else if shortlist.source === 'account' && shortlist.pendingLocal.length}
    <section class="storage pending" aria-label="尚未存到帳號的候選">
      <p><strong>這個瀏覽器還有 {shortlist.pendingLocal.length} 班</strong>是登入前加入的，還沒存到帳號。</p>
      <div class="storage-actions">
        <form method="POST" action="?/import" use:enhance={() => {
          importing = true;
          return async ({ result, update }) => {
            importing = false;
            if (result.type === 'success') {
              const added = (result.data as { added?: number } | undefined)?.added ?? 0;
              shortlistUi.notify({ text: `已把 ${added} 班存到帳號`, tone: 'done' });
              await invalidate('app:shortlist');
            } else if (result.type === 'failure') {
              shortlistUi.notify({ text: messageOf(result), tone: 'error' });
            }
            await update({ reset: false });
          };
        }}>
          <button class="button primary" aria-busy={importing}>{importing ? '存入中…' : `把 ${shortlist.pendingLocal.length} 班存到帳號`}</button>
        </form>
        <form method="POST" action="?/discard" use:enhance>
          <button class="button">不用了，清除這個瀏覽器的清單</button>
        </form>
      </div>
    </section>
  {/if}

  {#if shortlist.unavailable || data.listError}
    {#if !shortlist.unavailable && offline?.items.length}
      <OfflineList list={offline} title={`已存的 ${shortlist.ids.length} 個班次`} action={shortlist.source === 'local' ? 'remove' : undefined} comparable
        note={`資料庫恢復前，先用上次讀到的摘要${offline.items.length < shortlist.ids.length ? `（${offline.items.length} 班有摘要）` : ''}：勾 2–4 班並排看教師與時間${shortlist.source === 'local' ? '，也可以移出' : ''}；人數與歷年要等恢復。`} />
    {:else if !shortlist.unavailable && shortlist.ids.length}
      <!-- The IDs are known even without the catalog: the saved sections stay reachable. -->
      <section class="fallback" aria-labelledby="fallback-title">
        <h2 id="fallback-title">已存的 {shortlist.ids.length} 個班次</h2>
        <p>暫時看不到課名與細節，也還不能比較或移出；可以直接開啟班次頁，或稍後再試。</p>
        <ul>{#each shortlist.ids as id, index (id)}<li><a href={`/courses/${id}`}>候選 {index + 1}：開啟班次頁</a></li>{/each}</ul>
      </section>
    {/if}
    <p class="after-error"><a href="/#course-search">去查課 →</a></p>
  {:else if !items.length}
    <div class="empty">
      <h2>還沒有候選班次</h2>
      <p>在搜尋結果或課程頁按「加入」，存 2–{COMPARE_LIMIT} 班就能在這裡並排比較。</p>
      <a class="button primary" href="/#course-search">去查課</a>
      <p class="empty-note">{#if signedIn}加入的班次會存到帳號 @{data.user?.username}，換裝置登入也看得到。{:else}未登入時清單只存在這個瀏覽器；<a href={loginHref('/shortlist')}>登入</a>後加入的班次會存到帳號。{/if}</p>
    </div>
  {:else}
    <div class="compare-form">
      <!-- The checkboxes below join this form through `form=`, so each item can keep its own remove form. -->
      <form id="compare-form" class="compare-bar" action="/shortlist/compare" method="GET" onsubmit={compare}>
        <p class="hint" id="compare-hint">勾選 2–{COMPARE_LIMIT} 班並排比較{#if enhanced && full}<span class="full" id="compare-full">・已選滿，取消一班才能換</span>{:else if picked === null && defaultPicked.length > 1}<span class="preset">・已先勾最新學期前 {defaultPicked.length} 班</span>{/if}</p>
        <button class="button primary" disabled={enhanced && chosen.length < 2} aria-describedby="compare-hint">
          比較所選 <span class="ui-tabular">{chosen.length}</span> 班
        </button>
      </form>
      {#each groups as [term, list] (term)}
        <section class="term-group" aria-labelledby={`term-${term}`}>
          <h2 id={`term-${term}`}><span class="mono">{term}</span> 學期 <span class="group-count">{list.length} 班</span></h2>
          <ul>
            {#each list as item (item.offering.id)}
              {@const offering = item.offering}
              {@const lines = meetingLines(offering)}
              {@const latest = newer(item)}
              {@const checked = chosen.includes(offering.id)}
              {@const next = neighbour(offering.id)}
              <li class="item" class:picked={checked} id={`item-${offering.id}`}>
                <div class="item-head">
                  <label class="pick">
                    <input type="checkbox" form="compare-form" name="id" value={offering.id} {checked} disabled={enhanced && !checked && full}
                      aria-describedby={enhanced && !checked && full ? 'compare-full' : undefined}
                      onchange={(event) => toggle(offering.id, event.currentTarget.checked)} />
                    <span class="sr-only">比較 {offeringLabel(offering)}</span>
                    {#if enhanced && !checked && full}<span class="full-tag" aria-hidden="true">已滿</span>{/if}
                  </label>
                  <div class="title">
                    <h3><a href={`/courses/${offering.id}`}>{offering.title}</a>
                      {#if offering.isDemo}<Badge label="示範" tone="demo" />{/if}
                      {#if !offering.active}<Badge label="已下架" tone="inactive" />{/if}
                    </h3>
                    <p class="meta"><strong>{offering.schoolName}</strong><span class="mono">{sectionCode(offering)}</span>{#if offering.department}<span>{offering.department}</span>{/if}</p>
                    {#if latest}
                      <p class="newer">這門課在 <span class="mono">{latest}</span> 也有開課：<a href={`/courses/${item.course.latestActiveOfferingId}`}>看最新學期的班次 →</a></p>
                    {/if}
                  </div>
                </div>
                <dl class="facts">
                  <div><dt>教師</dt><dd>{#each offering.instructors as name, index (name)}{#if index > 0}、{/if}<a href={instructorHref(offering.school, name)}>{name}</a>{:else}<span class="missing">未公布</span>{/each}</dd></div>
                  <div><dt>時間地點</dt><dd>{#if lines.length}{#each lines as line, index (index)}<span class="line">{line}</span>{/each}{:else}<span class="missing">未公布</span>{/if}</dd></div>
                  <div><dt>學分</dt><dd>{#if offering.credits != null}{credits(offering.credits)}{:else}<span class="missing">未公布</span>{/if}{#if requirement(offering)}<span class="muted">・</span>{requirement(offering)}{/if}</dd></div>
                  <div><dt>修課／名額</dt><dd class="ui-tabular">
                    {#if item.seats.enrolled != null && item.seats.capacity != null}{displayValue(item.seats.enrolled)} / {displayValue(item.seats.capacity)} 人{#if item.seats.fillRatio != null}<span class="muted">（{percent(item.seats.fillRatio)}）</span>{/if}
                    {:else if item.seats.enrolled != null}{displayValue(item.seats.enrolled)} 人<span class="muted">・名額未公布</span>
                    {:else if item.seats.capacity != null}名額 {displayValue(item.seats.capacity)}<span class="muted">・人數未公布</span>
                    {:else}<span class="missing">未公布</span>{/if}
                  </dd></div>
                </dl>
                <!-- After the facts in the DOM, so reading and tab order match the phone layout. -->
                <div class="item-actions">
                  <ShortlistToggle id={offering.id} label={offeringLabel(offering)} size="compact" removeOnly onremoved={() => focusAfterRemoval(next)} />
                </div>
              </li>
            {/each}
          </ul>
        </section>
      {/each}
      <noscript><p class="hint">未啟用 JavaScript 時，可勾選後按「比較所選」；一次最多比較前 {COMPARE_LIMIT} 班。</p></noscript>
    </div>
  {/if}
</div>

<style>
  .shortlist-page { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); }
  .head h1 { margin: 0; font-size: var(--t-3xl); line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); }
  .dek { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin: var(--space-1) 0 0; color: var(--muted); font-size: var(--t-base); }
  .dek span:first-child { color: var(--ink); font-weight: 650; }
  .explain { margin: var(--space-2) 0 0; color: var(--ink-2); font-size: var(--t-base); }
  .explain strong { color: var(--ink); font-weight: 650; }
  .notice { margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-card); font-size: var(--t-base); }
  .notice.error { border: 1px solid color-mix(in srgb, var(--down) 45%, var(--line)); background: color-mix(in srgb, var(--down) 8%, var(--panel-raised)); color: var(--ink); }
  .storage { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-4); padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); font-size: var(--t-base); }
  .storage p { margin: 0; flex: 1 1 18rem; color: var(--ink-2); }
  .storage strong { color: var(--ink); }
  .storage.pending { border-color: color-mix(in srgb, var(--warn) 45%, var(--line)); background: var(--warn-wash); }
  .storage-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .storage-actions form { margin: 0; }
  .button { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-1); min-block-size: var(--target-min); padding-inline: var(--space-3); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--brand-ink); font: inherit; font-weight: 650; text-decoration: none; cursor: pointer; }
  .button:hover { border-color: var(--brand-ring); }
  .button.primary { border-color: var(--brand); background: var(--brand); color: var(--on-brand); }
  .button:disabled { border-color: var(--line); background: var(--chip); color: var(--muted); cursor: not-allowed; }
  .button:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .empty { padding: var(--space-8) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); text-align: center; }
  .empty h2 { margin: 0; font-size: var(--t-lg); }
  .empty p { max-inline-size: 32rem; margin: var(--space-2) auto var(--space-4); color: var(--ink-2); font-size: var(--t-base); text-wrap: pretty; }
  .compare-form { display: grid; gap: var(--space-4); margin: 0; }
  .compare-bar { position: sticky; inset-block-start: var(--shell-height); z-index: 4; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-1) var(--space-3); padding-block: var(--space-2); border-block-end: 1px solid var(--line); background: var(--bg); }
  .hint { margin: 0; color: var(--ink-2); font-size: var(--t-base); }
  .full { color: var(--ink-2); font-weight: 600; }
  .preset { color: var(--muted); }
  .term-group h2 { display: flex; align-items: baseline; gap: var(--space-2); margin: 0 0 var(--space-2); font-size: var(--t-lg); }
  .group-count { color: var(--muted); font-size: var(--t-sm); font-weight: 450; }
  .term-group ul { display: grid; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
  .item { display: grid; gap: var(--space-1); padding: var(--space-2) var(--space-3) var(--space-3) var(--space-1); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel-raised); overflow-wrap: anywhere; }
  .item.picked { border-color: color-mix(in srgb, var(--brand) 55%, var(--line)); box-shadow: inset 3px 0 0 var(--brand); }
  /* Same order on every screen: tick to compare · what it is · remove. */
  .item { grid-template-columns: minmax(0, 1fr) auto; }
  .item-head { grid-column: 1; grid-row: 1; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 var(--space-2); align-items: start; }
  .pick { display: grid; place-items: center; min-inline-size: var(--target-min); min-block-size: var(--target-min); cursor: pointer; }
  .pick input { inline-size: 1.25rem; block-size: 1.25rem; margin: 0; accent-color: var(--brand); cursor: pointer; }
  /* Disabled (four already picked): the box stays visible, with 「已滿」 under it; the bar above says why. */
  .pick input:disabled { cursor: not-allowed; opacity: 1; }
  .full-tag { color: var(--muted); font-size: var(--t-xs); font-weight: 600; line-height: 1; }
  .pick:has(input:disabled) { cursor: not-allowed; }
  .title { padding-block-start: var(--space-2); }
  .title h3 { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); margin: 0; font-size: var(--t-md); line-height: var(--leading-tight); }
  .title h3 a:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .facts { margin-inline-start: calc(var(--target-min) + var(--space-2)); }
  .meta { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); margin: var(--space-1) 0 0; color: var(--ink-2); font-size: var(--t-sm); }
  .meta strong { color: var(--ink); font-weight: 650; }
  .mono { font-family: var(--font-mono); }
  .facts { display: grid; grid-template-columns: minmax(9rem, 1.4fr) minmax(13rem, 2fr) 7.5rem minmax(9rem, 1.2fr); gap: var(--space-1) var(--space-4); margin-block: var(--space-1) 0; font-size: var(--t-base); line-height: 1.45; }
  .facts dt { color: var(--muted); font-size: var(--t-xs); line-height: 1.6; }
  .facts .line { display: block; }
  .facts dd { margin: 0; color: var(--ink); word-break: keep-all; overflow-wrap: break-word; }
  .missing, .muted { color: var(--muted); }
  /* Inline padding gives a taller tap target without opening up the line spacing. */
  .empty-note a { padding-block: 0.75rem; font-weight: 650; }
  .empty-note { max-inline-size: 32rem; margin: var(--space-3) auto 0 !important; color: var(--muted) !important; font-size: var(--t-sm) !important; }
  .fallback { padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); font-size: var(--t-base); }
  .fallback h2 { margin: 0; font-size: var(--t-md); }
  .fallback p { margin: var(--space-1) 0 var(--space-2); color: var(--ink-2); }
  .fallback ul { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); margin: 0; padding: 0; list-style: none; }
  .fallback a, .after-error a { display: inline-flex; align-items: center; min-block-size: var(--target-min); font-weight: 600; }
  .after-error { margin: 0; }
  .newer { margin-block: var(--space-1) 0; color: var(--ink-2); font-size: var(--t-sm); }
  .item-actions { grid-column: 2; grid-row: 1; padding-block-start: var(--space-1); }
  .facts { grid-column: 1 / -1; grid-row: 2; }
  .head h1:focus { outline: none; }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (max-width: 56rem) { .facts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 40rem) {
    .head h1 { font-size: var(--t-2xl); }
    .item { padding-inline-end: var(--space-1); }
    /* The title takes the full width and 移出 goes to the card's bottom corner, after the facts, so it
       neither narrows long names nor sits between a title and its details. */
    .item { display: grid; grid-template-columns: auto minmax(0, 1fr); }
    .item-head { display: contents; }
    .item-actions { grid-column: 1 / -1; grid-row: auto; justify-self: end; padding-block-start: var(--space-1); }
    .facts { grid-column: 1 / -1; grid-row: auto; }
    .facts { margin-inline-start: var(--space-3); }
    .facts { grid-template-columns: 1fr; gap: var(--space-1); }
    .facts div { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr); gap: var(--space-2); }
    /* On phones the compare action follows the reader at the bottom, so ticks lower down are one tap away. */
    .compare-bar { position: sticky; inset-block: auto max(0px, env(safe-area-inset-bottom)); order: 99; flex-wrap: nowrap; margin-inline: calc(-1 * var(--space-1)); padding: var(--space-2) var(--space-1); border-block: 1px solid var(--line) 0; box-shadow: 0 -8px 12px -10px rgb(0 0 0 / 0.3); }
    .compare-bar .hint { flex: 1 1 auto; font-size: var(--t-sm); }
    .compare-bar .button { flex: none; }
  }
</style>
