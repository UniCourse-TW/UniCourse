<script lang="ts">
  import { goto, replaceState } from '$app/navigation';
  import { onMount, tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import type { CompareItem } from '@unicourse/api-client';
  import { loginHref } from '$lib/community-paths';
  import { compareTerms } from '$lib/course-history';
  import SearchReturnLink from '$lib/search-return-link.svelte';
  import SectionSummary from '$lib/section-summary.svelte';
  import { clashTags, offeringLabel } from '$lib/shortlist-format';
  import ShortlistToggle from '$lib/shortlist-toggle.svelte';
  import { shortlistUi } from '$lib/shortlist-ui.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import ErrorState from '$lib/ui/ErrorState.svelte';
  import { recall, remember, type CachedList } from '$lib/offline-cache';
  import OfflineList from '$lib/offline-list.svelte';
  import { displayValue } from '$lib/ui/format';
  import { eligibleForPlanner } from './offerings';
  import PendingLocal from './pending-local.svelte';
  import PickedList from './picked-list.svelte';
  import SwapPick from './swap-pick.svelte';
  import type { PageProps } from './$types';

  const COMPARE_LIMIT = 4;
  /**
   * Two rows on a wide screen: when the action above the list is still in full view at the very end of the page,
   * the copy after the list says nothing new. Measured, because the height of a row depends on its section.
   */
  function spareEnd(end: HTMLElement) {
    const wide = matchMedia('(min-width: 60rem)');
    const measure = () => {
      end.style.display = '';
      if (!wide.matches || !compareTop) return;
      const before = compareTop.getBoundingClientRect().top + scrollY;
      end.style.display = 'none';
      const furthest = Math.max(0, document.documentElement.scrollHeight - innerHeight);
      const header = document.querySelector('.site-header');
      const covered = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0;
      if (before - furthest < covered) end.style.display = '';
    };
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      removeEventListener('resize', measure);
      end.style.display = '';
    };
  }
  let { data, form }: PageProps = $props();
  let shortlist = $derived(data.shortlist);
  let items = $derived(data.items);
  let allDemo = $derived(items.length > 1 && items.every(({ offering }) => offering.isDemo));
  let missing = $derived(shortlist.ids.filter((id) => !items.some(({ offering }) => offering.id === id)));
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
  let planTerms = $derived(groups.map(([term, list]) => ({
    term, count: list.filter(({ offering }) => eligibleForPlanner(offering)).length
  })));
  const courseOf = (item: CompareItem) => `${item.offering.school}|${item.offering.courseCode}`;
  /** First visit: the newest term's sections, sections of the same course first (the usual comparison). */
  let defaultPicked = $derived.by(() => {
    const list = groups[0]?.[1] ?? [];
    const count = new Map<string, number>();
    for (const item of list) count.set(courseOf(item), (count.get(courseOf(item)) ?? 0) + 1);
    return [...list].sort((a, b) => count.get(courseOf(b))! - count.get(courseOf(a))!).slice(0, COMPARE_LIMIT).map((item) => item.offering.id);
  });
  /** The section whose box was ticked at the cap: its row asks which ticked section it replaces. */
  let swapping = $state<string | null>(null);
  let enhanced = $state(false);
  /** Phones start with the short rows once the list is longer than two screens. The reader's own choice wins. */
  let narrow = $state(false);
  let density = $state<boolean>();
  /** Judged when the page opens: removing a section must not unfold the others under the reader's finger. */
  let long = $state(untrack(() => data.items.length > 3));
  let compact = $derived(density ?? (narrow && long));
  const DENSITY_KEY = 'uc:compact-shortlist';
  function setDensity(value: boolean) {
    density = value;
    try { sessionStorage.setItem(DENSITY_KEY, value ? '1' : '0'); } catch { /* Keep it for this view. */ }
  }
  let picked = $state<string[] | null>(null);
  let selection = $derived(enhanced ? picked : data.compared ?? null);
  let chosen = $derived((selection ?? defaultPicked).filter((id) => items.some((item) => item.offering.id === id)));
  let ordered = $derived(groups.flatMap(([, list]) => list.map((item) => item.offering.id)).filter((id) => chosen.includes(id)));
  let crossTerm = $derived(groups.filter(([, list]) => list.some(({ offering }) => chosen.includes(offering.id))).length > 1);
  // Offer the remaining older sections only when all fit. Keep an explicit selection untouched.
  let remaining = $derived(selection === null && items.length <= COMPARE_LIMIT
    ? groups.slice(1).flatMap(([, list]) => list.map(({ offering }) => offering)) : []);
  let otherTerms = $derived.by(() => {
    const newest = groups[0]?.[1];
    if (newest?.length !== 1 || chosen.length !== 1 || chosen[0] !== newest[0].offering.id) return [];
    return groups.slice(1).flatMap(([, list]) => list.filter((item) => courseOf(item) === courseOf(newest[0])))
      .slice(0, COMPARE_LIMIT - 1).map(({ offering }) => offering);
  });
  // Keep the most recent term preselected, but make a small cross-term list comparable in one step.
  let quickCompare = $derived(selection === null && chosen.length === 1 && remaining.length
    ? [...chosen, ...remaining.map(({ id }) => id)] : []);
  let full = $derived(chosen.length >= COMPARE_LIMIT);
  /** What is ticked, in list order. */
  let pickedOfferings = $derived(ordered.flatMap((id) => items.find(({ offering }) => offering.id === id)?.offering ?? []));
  // A checkbox, course link and remove button need the same distinction as the picked list.
  function savedLabel(offering: CompareItem['offering']) {
    const label = offeringLabel(offering);
    const twins = items.filter(({ offering: other }) => other.id !== offering.id && offeringLabel(other) === label);
    if (!twins.length) return label;
    const ambiguous = twins.some(({ offering: other }) => other.courseCode === offering.courseCode);
    return `${label} ${offering.courseCode}${ambiguous ? ` ID ${offering.id}` : ''}`;
  }
  let compareTop = $state<HTMLFormElement>();
  let here = $derived(page.url.pathname + page.url.search);

  /** The 4-班 cap and the 2-班 minimum are only enforced once JavaScript runs: a plain form post can
   *  tick any boxes, and the compare page keeps the first four (and explains a short pick). */
  onMount(() => {
    const phone = matchMedia('(max-width: 39rem)');
    const resize = () => narrow = phone.matches;
    phone.addEventListener('change', resize);
    return () => phone.removeEventListener('change', resize);
  });
  onMount(() => {
    enhanced = true;
    narrow = matchMedia('(max-width: 39rem)').matches;
    try {
      const kept = sessionStorage.getItem(DENSITY_KEY);
      if (kept !== null) density = kept === '1';
    } catch { /* Optional display preference. */ }
    // Consume the return link once, so a reload respects subsequent edits (including a restored default).
    if (data.compared) {
      setPicked(data.compared);
      // A direct visit mounts the page before SvelteKit has finished starting its router.
      const original = page.url.href;
      void tick().then(() => {
        if (page.url.href !== original) return;
        const url = new URL(original);
        url.searchParams.delete('pick');
        replaceState(url, page.state);
      });
      return;
    }
    try {
      const kept = JSON.parse(sessionStorage.getItem(PICKED_KEY) ?? 'null');
      if (Array.isArray(kept)) {
        const saved = [...new Set(kept.filter((id): id is string => typeof id === 'string' && shortlist.ids.includes(id)))];
        if (!kept.length || saved.length) picked = saved.slice(0, COMPARE_LIMIT);
      }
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
  function setPicked(ids: string[] | null) {
    swapping = null;
    picked = ids;
    try {
      if (ids === null) sessionStorage.removeItem(PICKED_KEY);
      else sessionStorage.setItem(PICKED_KEY, JSON.stringify(ids));
    } catch { /* Keep the in-page selection when storage is unavailable. */ }
  }

  /** The shortcut that was pressed disappears, so focus moves on to the compare action (or its form). */
  async function applyPicks(ids: string[] | null) {
    setPicked(ids);
    await tick();
    (compareTop?.querySelector<HTMLElement>('.primary:not(:disabled)') ?? compareTop)?.focus();
  }

  function toggle(id: string, checked: boolean) {
    const current = chosen.filter((value) => value !== id);
    setPicked(checked ? [...current, id].slice(0, COMPARE_LIMIT) : current);
  }

  /** Unticks from the list of ticked sections. That list goes with its last row, so focus moves on to the form. */
  async function untick(id: string) {
    toggle(id, false);
    if (chosen.length) return;
    await tick();
    compareTop?.focus();
  }

  const focusPick = (id: string) => document.querySelector<HTMLElement>(`#item-${id} .pick input`)?.focus();

  function askSwap(id: string) {
    swapping = swapping === id ? null : id;
    // The last swap's confirmation would cover the choices on a small phone; errors and undo offers stay.
    if (shortlistUi.notice?.tone === 'done' && !shortlistUi.notice.undo) shortlistUi.dismiss();
  }

  /** Puts `id` in the place of a ticked section; both stay saved. */
  function swap(id: string, out: string) {
    const name = nameOf(out);
    setPicked([...chosen.filter((value) => value !== out), id]);
    focusPick(id);
    shortlistUi.notify({ text: `已換掉〈${name}〉，仍留在候選清單`, tone: 'done' });
  }

  function cancelSwap(id: string) {
    swapping = null;
    focusPick(id);
  }

  function compare(event: SubmitEvent) {
    event.preventDefault();
    if (chosen.length < 2) return;
    // Keep the list's order, so columns match what the reader sees here.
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

  /** 「線性代數 班次 02」: how a clash tag names the other section. */
  function nameOf(id: string) {
    const other = items.find((item) => item.offering.id === id)?.offering;
    return other ? `${other.title}${other.classCode ? ` 班次 ${other.classCode}` : ''}` : undefined;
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

{#snippet compareAction(hint: string)}
  {#if enhanced && quickCompare.length}
    <a class="button primary ui-tabular" href={`/shortlist/compare?ids=${quickCompare.join('.')}`}>跨學期比較全部 {quickCompare.length} 班</a>
  {:else}
    <!-- `form=` lets the copy after the list submit the same ticks, with or without JavaScript. -->
    <button class="button primary ui-tabular" form="compare-form" disabled={enhanced && chosen.length < 2} aria-describedby={hint}>
      {enhanced ? `比較所選 ${chosen.length} 班` : '比較所選'}
    </button>
  {/if}
{/snippet}
{#snippet storedIn()}
  {#if shortlist.source === 'account' && !shortlist.ids.length}<span>目前使用帳號清單</span>
  {:else if shortlist.source === 'account'}<span>已存到帳號 @{data.user?.username}</span>
  {:else}<span>存在這個瀏覽器（未登入）</span>{/if}
{/snippet}
{#snippet pickedCount()}<span class="picked-count">已選 <span class="ui-tabular">{chosen.length}</span>／{COMPARE_LIMIT}{#if crossTerm}（跨學期）{/if}</span>{/snippet}

<div class="shortlist-page">
  <div class="top">
    <SearchReturnLink fallback={shortlist.ids.length ? { href: '/#course-search', label: '去查課' } : undefined} />
    <header class="head">
      <h1 tabindex="-1">候選清單</h1>
      {#if shortlist.ids.length}<p class="total ui-tabular">{displayValue(shortlist.ids.length)} / {shortlist.limit} 班</p>{/if}
      {#if allDemo}<Badge label="全為示範資料" tone="demo" />{/if}
      {#if !items.length}
        <p class="dek">
          {@render storedIn()}
          {#if shortlist.source === 'local' && shortlist.ids.length && !data.listError}<a href={loginHref('/shortlist')}>登入並存到帳號</a>{/if}
        </p>
      {/if}
    </header>
  </div>

  {#if form?.message}
    <p class="notice error" role="alert">{form.message}</p>
  {/if}

  {#if shortlist.unavailable || data.listError}
    <ErrorState level={2} title="暫時無法讀取候選清單" description={shortlist.unavailable ? '帳號裡的清單沒有遺失，請稍後再試。' : '清單沒有遺失，但目前無法取得班次資料，請稍後再試。'} retryHref={here} />
  {/if}

  {#if data.user && shortlist.source === 'account' && shortlist.pendingLocal.length && !shortlist.unavailable}
    <PendingLocal account={data.user.username} ids={shortlist.pendingLocal} sections={data.pending} {enhanced} compared={data.compared} ondone={() => focusAfterRemoval(null)} />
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
  {:else if !shortlist.ids.length}
    <div class="empty">
      {#if signedIn && shortlist.pendingLocal.length}
        <h2>帳號尚無候選班次</h2>
        {#if data.pending?.length}<p>這個瀏覽器有 {data.pending.length} 班待匯入。存到帳號後，就能在這裡勾選比較。</p>
        {:else}<p>也可以直接查課，加入新班次。</p>{/if}
      {:else}
        <h2>還沒有候選班次</h2>
        <p>在搜尋結果或課程頁按「加入」，存 2–{COMPARE_LIMIT} 班就能在這裡並排比較。清大和陽明交大的班次也能用來排課。</p>
      {/if}
      <a class="button primary" href="/#course-search">去查課</a>
      <p class="empty-note">{#if signedIn}加入的班次會存到帳號 @{data.user?.username}，換裝置登入也看得到。{:else}未登入時清單只存在這個瀏覽器；<a href={loginHref('/shortlist')}>登入</a>後加入的班次會存到帳號。{/if}</p>
    </div>
  {:else}
    {#if missing.length}
      <section class="fallback" aria-labelledby="missing-title">
        <h2 id="missing-title">有 {missing.length} 班找不到資料</h2>
        <p>這些班次仍占用候選名額，暫時無法比較或排課。<a href={here} data-sveltekit-reload>重新讀取</a></p>
        <details>
          <summary>查看班次 ID 與移出選項</summary>
          <p>找不到的班次移出後無法復原。</p>
          {#each missing as id (id)}
            <form method="POST" action="?/remove">
              <input type="hidden" name="id" value={id} />
              <button class="button">移出班次 ID {id}</button>
            </form>
          {/each}
        </details>
      </section>
    {/if}
  {/if}

  {#if items.length}
    <div class="compare-form" class:pinnable={enhanced && items.length > 2}>
      <!-- The ticks decide only this. Planning takes a whole term, so its link sits with the term. The checkboxes below join this form through `form=`,
           so each item can keep its own remove form. -->
      <form id="compare-form" class="compare-top" action="/shortlist/compare" method="GET" aria-label="班次比較" tabindex="-1" onsubmit={compare} bind:this={compareTop}>
        <div class="act">
          <p class="hint" id="compare-hint" role="status" aria-atomic="true">
            {#if enhanced}
              {@render pickedCount()}
              {#if full && items.length > COMPARE_LIMIT}
                <!-- Ticking another section asks which one it replaces, so sighted readers need no rule beforehand. -->
                <span class={swapping !== null ? 'hint-rest nudge' : 'sr-only'}>{swapping !== null ? '請選要換掉的班次' : '勾別班可替換'}</span>
              {:else if remaining.length && !quickCompare.length}
                <span class="hint-rest">{remaining.length} 班未選</span>
              {:else if chosen.length < 2}
                <span class="hint-rest">{quickCompare.length ? '或再選 1 班' : chosen.length ? '再選 1 班' : '至少選 2 班'}</span>
              {/if}
            {:else}勾選 2–{COMPARE_LIMIT} 班{/if}
          </p>
          {@render compareAction('compare-hint')}
        </div>
      </form>
      <!-- In the page flow, never pinned: opening either disclosure pushes the list down instead of covering it. -->
      <div class="tools">
        {#if pickedOfferings.length}
          <PickedList picked={pickedOfferings} saved={items.map(({ offering }) => offering)} preset={selection === null} {enhanced} onremove={untick} />
        {/if}
        {#if items.length === 1}<a class="review" href="/#course-search">再找一班</a>{/if}
        {#if enhanced && remaining.length && !quickCompare.length}
          <button type="button" class="review" onclick={() => applyPicks([...chosen, ...remaining.map(({ id }) => id)])}>
            補選其餘 {remaining.length} 班<span class="sr-only">（{[...new Set(remaining.map(({ term }) => term))].join('、')}）</span>
          </button>
        {/if}
        {#if enhanced && otherTerms.length && otherTerms.length + 1 !== quickCompare.length}
          {@const same = `補選同課 ${otherTerms.length} 班（${[...new Set(otherTerms.map(({ term }) => term))].join('、')}）`}
          <button type="button" class="review" aria-label={`跨學期${same}`} onclick={() => applyPicks([...chosen, ...otherTerms.map(({ id }) => id)])}>{same}</button>
        {/if}
        {#if selection !== null}
          {#if enhanced}<button type="button" class="review" onclick={() => applyPicks(null)}>恢復預選</button>
          {:else}<a class="review" href="/shortlist">恢復預選</a>{/if}
        {/if}
        <p class="imported-note">名額為匯入時資料，非即時</p>
        {#if enhanced && (items.length > 3 || compact)}
          <!-- The same control as the search results: both views named, the current one marked. -->
          <div class="density" role="group" aria-label="顯示方式">
            <button type="button" aria-label="精簡顯示" aria-pressed={compact} onclick={() => setDensity(true)}>精簡</button>
            <button type="button" aria-label="完整顯示" aria-pressed={!compact} onclick={() => setDensity(false)}>完整</button>
          </div>
        {/if}
      </div>
      {#each groups as [term, list], index (term)}
        {@const plannable = planTerms[index].count}
        <section class="term-group" aria-labelledby={`term-${term}`}>
          <div class="term-head">
            <h2 id={`term-${term}`}><span class="mono">{term}</span> 學期 <span class="group-count">{list.length} 班{#if !plannable}・不納入排課{/if}</span></h2>
            {#if plannable}
              <a class="term-plan ui-tabular" href={`/shortlist/plan?term=${encodeURIComponent(term)}`}>清交智慧排課 <span class="scope">· 帶入{' '}<span class="sr-only">{term} 的{' '}</span>{plannable} 班</span> <span aria-hidden="true">→</span></a>
            {/if}
          </div>
          <div class="list-frame">
          <!-- Wide screens: one row of column names per term instead of four labels in every row. -->
          <div class="list-head" aria-hidden="true">
            <span class="head-course">課程</span>
            <span class="head-facts"><span>教師</span><span>{compact ? '上課時間' : '時間地點'}</span><span>學分</span><span>修課／名額</span></span>
          </div>
          <ul>
            {#each list as item (item.offering.id)}
              {@const offering = item.offering}
              {@const label = savedLabel(offering)}
              {@const latest = newer(item)}
              {@const checked = chosen.includes(offering.id)}
              {@const next = neighbour(offering.id)}
              {@const clashes = clashTags(data.clashes, offering.id, nameOf, offering.school)}
              <li class="item" tabindex="-1" id={`item-${offering.id}`}>
                <SectionSummary {offering} {compact} hideDemo={allDemo} linkLabel={label} hideTerm seats={{ enrolled: item.seats.enrolled, capacity: item.seats.capacity }} scheduleLimit={3}>
                  {#snippet lead()}
                    <label class="pick">
                      <!-- At the cap, ticking another box first asks (in its own row) which ticked section it replaces. -->
                      <input type="checkbox" form="compare-form" name="id" value={offering.id} {checked}
                        aria-describedby={enhanced && !checked && full ? 'compare-hint' : undefined}
                        onclick={(event) => { if (!checked && full) { event.preventDefault(); askSwap(offering.id); } }}
                        onchange={(event) => toggle(offering.id, event.currentTarget.checked)} />
                      <span class="sr-only">比較 {label}</span>
                    </label>
                  {/snippet}
                  {#snippet actions()}
                    <ShortlistToggle id={offering.id} {label} size="compact" removeOnly onremoved={() => focusAfterRemoval(next)} />
                  {/snippet}
                  {#snippet tags()}
                    {#if !eligibleForPlanner(offering)}
                      <span>{offering.active ? '可比較 · 排課僅支援清大與陽明交大' : '已下架 · 不納入排課'}</span>
                    {/if}
                    {#each clashes as clash (clash.id)}
                      {@const ambiguous = clashes.some((other) => other.id !== clash.id && other.text === clash.text)}
                      <a class="clash" href={`#item-${clash.id}`}><span aria-hidden="true">⚠</span> {clash.text}{#if ambiguous}（ID {clash.id}）{/if}</a>
                    {/each}
                  {/snippet}
                  {#snippet extra()}
                    {#if latest}<p class="newer">這門課在 <span class="mono">{latest}</span> 也有開課：<a href={`/courses/${item.course.latestActiveOfferingId}`}>看最新學期的班次 →</a></p>{/if}
                  {/snippet}
                </SectionSummary>
                {#if swapping === offering.id && full && !checked}
                  <SwapPick {offering} picked={pickedOfferings}
                    onswap={(out) => swap(offering.id, out)} oncancel={() => cancelSwap(offering.id)} />
                {/if}
              </li>
            {/each}
          </ul>
          </div>
        </section>
      {/each}
      {#if items.length >= 2}
        <!-- Where the compare action above is not pinned, a list longer than a screen ends with it again: the
             count and the action only, since the ticked rows are right above. -->
        <div class="compare-end" {@attach items.length === 2 && spareEnd} role="group" aria-label="清單末端的比較">
          <p class="hint" id="compare-end-hint">{#if enhanced}{@render pickedCount()}{:else}勾選 2–{COMPARE_LIMIT} 班{/if}</p>
          {@render compareAction('compare-end-hint')}
        </div>
      {/if}
      <p class="stored">
        {@render storedIn()}
        <span class="phone-note">名額為匯入時資料，非即時</span>
        {#if shortlist.source === 'local'}
          <span>清除瀏覽資料或換裝置後就看不到。</span><a href={loginHref('/shortlist')}>登入並存到帳號</a>
        {/if}
      </p>
      <noscript><p class="hint">未啟用 JavaScript 時，可勾選後按「比較所選」；一次最多比較前 {COMPARE_LIMIT} 班。</p></noscript>
    </div>
  {/if}
</div>

<style>
  .shortlist-page { overflow-wrap: anywhere; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); }
  .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); }
  .head h1 { margin: 0; font-size: var(--t-2xl); line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); }
  .total { margin: 0; font-size: var(--t-base); font-weight: 500; }
  .dek, .stored { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); margin: 0; color: var(--muted); font-size: var(--t-sm); }
  .dek { flex: 1 0 100%; }
  .dek a, .stored a, .review { display: inline-flex; align-items: center; min-block-size: var(--target-min); font-weight: 500; }
  .fallback summary { min-block-size: var(--target-min); padding-block: var(--space-2); font-weight: 500; cursor: pointer; color: var(--brand-ink); }
  .fallback form { display: inline-block; margin: var(--space-1); overflow-wrap: anywhere; }
  .tools { display: flex; flex-wrap: wrap; align-items: start; gap: 0 var(--space-4); font-size: var(--t-sm); }
  .imported-note { align-self: center; margin: 0 0 0 auto; color: var(--muted); }
  .density { display: inline-flex; border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); overflow: clip; }
  .density button { min-block-size: calc(var(--target-min) - 2px); min-inline-size: var(--target-min); padding-inline: var(--space-2); border: 0; background: transparent; color: var(--ink-2); font: inherit; cursor: pointer; }
  .density button + button { border-inline-start: 1px solid var(--control-line); }
  .density button[aria-pressed='true'] { background: var(--brand-wash); color: var(--brand-ink); font-weight: 650; }
  .density button:hover { text-decoration: underline; }
  .density button:focus-visible { outline: var(--focus-ring); outline-offset: -3px; }
  .list-head, .phone-note { display: none; }
  .item :global(.tags) { color: var(--ink-2); font-size: var(--t-sm); }
  .notice { margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-card); font-size: var(--t-base); }
  .notice.error { border: 1px solid color-mix(in srgb, var(--down) 45%, var(--line)); background: color-mix(in srgb, var(--down) 8%, var(--panel-raised)); color: var(--ink); }
  .button { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-1); min-block-size: var(--target-min); padding-inline: var(--space-3); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--brand-ink); font: inherit; font-weight: 500; text-decoration: none; cursor: pointer; }
  .button:hover { border-color: var(--brand-ring); }
  .button.primary { font-weight: 650; border-color: var(--brand); background: var(--brand); color: var(--on-brand); }
  .button:disabled { border-color: var(--line); background: var(--chip); color: var(--muted); cursor: not-allowed; }
  .button:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .empty { padding: var(--space-8) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); text-align: center; }
  .empty h2 { margin: 0; font-size: var(--t-lg); }
  .empty p { max-inline-size: 32rem; margin: var(--space-2) auto var(--space-4); color: var(--ink-2); font-size: var(--t-base); text-wrap: pretty; }
  .compare-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); margin: 0; }
  /* In the page flow by default (phones, large text, short screens), so it never covers a section. */
  .compare-top { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: var(--space-1) var(--space-3); }
  .act, .compare-end { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); }
  .compare-top:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .compare-end { padding-block-start: var(--space-2); border-block-start: 1px solid var(--line); }
  .hint { margin: 0; color: var(--ink-2); font-size: var(--t-base); }
  .picked-count { color: var(--ink); font-weight: 700; }
  .hint-rest { display: inline-block; color: var(--ink-2); }
  .review { flex: none; padding: 0; border: 0; background: none; color: var(--brand-ink); font: inherit; font-size: var(--t-sm); font-weight: 500; text-decoration: underline; cursor: pointer; }
  .review:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .item, .item :global(:focus) { scroll-margin-block: var(--space-2); }
  .item:target { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .term-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--space-3); }
  .term-plan { display: inline-block; align-content: center; min-block-size: var(--target-min); font-size: var(--t-base); font-weight: 500; }
  .term-plan .scope { font-weight: 500; }
  .term-group h2 { display: flex; align-items: baseline; gap: var(--space-2); margin: 0; font-size: var(--t-lg); }
  .group-count { color: var(--muted); font-size: var(--t-sm); font-weight: 450; }
  .term-group ul { display: grid; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
  /* Same row on every screen (SectionSummary): tick to compare · what it is · remove, then the four facts. */
  .item { padding: var(--space-2) var(--space-3) var(--space-2) var(--space-1); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel-raised); }
  .item:has(.pick input:checked) { border-color: color-mix(in srgb, var(--brand) 55%, var(--line)); box-shadow: inset 3px 0 0 var(--brand); }
  .pick { display: grid; place-items: center; min-inline-size: var(--target-min); min-block-size: var(--target-min); margin-block-start: calc(-1 * var(--space-2)); cursor: pointer; }
  .pick input { inline-size: 1.25rem; block-size: 1.25rem; margin: 0; accent-color: var(--brand); cursor: pointer; }
  .hint-rest.nudge { color: var(--ink); font-weight: 700; }
  .mono { font-family: var(--font-mono); }
  .clash { display: inline-flex; align-items: center; min-block-size: var(--target-min); gap: var(--space-1); padding: 1px var(--space-2); border-radius: var(--radius-pill); background: var(--warn-wash); color: var(--ink); font-size: var(--t-sm); font-weight: 500; }
  .clash span { color: var(--warn); }
  /* Inline padding gives a taller tap target without opening up the line spacing. */
  .empty-note a { padding-block: 0.75rem; font-weight: 500; }
  .empty-note { max-inline-size: 32rem; margin: var(--space-3) auto 0 !important; color: var(--muted) !important; font-size: var(--t-sm) !important; }
  .fallback { padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); font-size: var(--t-base); }
  .fallback h2 { margin: 0; font-size: var(--t-md); }
  .fallback p { margin: var(--space-1) 0 var(--space-2); color: var(--ink-2); }
  .fallback ul { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); margin: 0; padding: 0; list-style: none; }
  .fallback a, .after-error a { display: inline-flex; align-items: center; min-block-size: var(--target-min); font-weight: 500; }
  .after-error { margin: 0; }
  .newer a { display: inline-flex; align-items: center; min-block-size: var(--target-min); }
  .newer { margin: 0; color: var(--ink-2); font-size: var(--t-sm); }
  .head h1:focus { outline: none; }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  /* Pin only on longer lists. A pinned row can cover the first term link at the end of a two-section list. */
  @media (min-width: 40.01rem) and (min-height: 30.01rem) {
    :global(html:not([data-large-text])) .compare-top { padding-block: var(--space-1); border-block-end: 1px solid var(--line); }
    :global(html:not([data-large-text])) .pinnable .compare-top { position: sticky; inset-block-start: var(--shell-height); z-index: 4; background: var(--bg); }
    :global(html:not([data-large-text])) .pinnable .compare-end { display: none; }
    /* Clear the pinned row, even when it wraps onto a second line. */
    :global(html:not([data-large-text])) .item, :global(html:not([data-large-text])) :is(.item, .tools, .term-head) :global(:focus) { scroll-margin-block-start: 6.5rem; }
  }
  @container page (min-width: 44rem) {
    .shortlist-page { gap: var(--space-3); }
    .dek { flex: 1 1 0; }
    .compare-form { gap: var(--space-2); }
  }
  @media (max-width: 40rem) {
    .shortlist-page { gap: var(--space-1); }
    .compare-form { gap: var(--space-1); }
    .act { flex: 1 1 8rem; flex-direction: column; flex-wrap: nowrap; align-items: stretch; }
    .act .button { padding-inline: var(--space-2); }
    .hint { font-size: var(--t-sm); }
    .tools { align-items: center; gap: 0 var(--space-2); }
    .imported-note { display: none; }
    .phone-note { display: inline; }
    .density { margin-inline-start: auto; }
    .compare-end { column-gap: var(--space-2); }
    .compare-end .hint { flex: 1 1 auto; }
    .item { padding-inline-end: var(--space-2); }
    .item :global(.title a) { display: inline-flex; align-items: center; min-block-size: var(--target-min); margin-block-start: calc(-1 * var(--space-2)); }
  }
  /* Wide: the sections of a term are one table, with the same columns as the search results. */
  .list-frame { container: saved / inline-size; }
  @container saved (min-width: 60rem) {
    .list-head, .item :global(.section-summary) {
      --saved-grid: minmax(0, 1.25fr) minmax(0, 3.4fr) 3.5rem;
      --summary-cols: minmax(0, .7fr) minmax(0, 2.1fr) minmax(0, .8fr) minmax(11rem, 1.1fr);
      gap: 0 var(--space-3);
    }
    .list-head { display: grid; grid-template-columns: var(--saved-grid); align-items: center; min-block-size: 2.25rem; padding-inline: calc(var(--space-1) + var(--target-min) + var(--space-3)) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-panel) var(--radius-panel) 0 0; background: var(--table-head); color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
    .head-facts { display: grid; grid-template-columns: var(--summary-cols); gap: 0 var(--space-4); }
    .term-group ul { gap: 0; border: 1px solid var(--line); border-block-start: 0; border-radius: 0 0 var(--radius-panel) var(--radius-panel); overflow: clip; }
    .item { border: 0; border-radius: 0; }
    .item + .item { border-block-start: 1px solid var(--line); }
    .item:has(.pick input:checked) { background: color-mix(in srgb, var(--brand-wash) 45%, var(--panel-raised)); }
    .item :global(.section-summary) { grid-template-columns: var(--target-min) var(--saved-grid); align-items: start; }
    .item :global(.section-summary .lead) { grid-area: 1 / 1; }
    .item :global(.section-summary .head) { grid-area: 1 / 2; }
    .item :global(.section-summary .facts) { grid-area: 1 / 3; padding: 0; }
    .item :global(.section-summary .actions) { grid-area: 1 / 4; }
    .item :global(.section-summary .extra) { grid-column: 2 / -1; }
    .item :global(.section-summary .title) { font-size: var(--t-base); }
    .item :global(.section-summary .fact:not(.teachers) dd) { padding-block-start: .2rem; }
    .item :global(.section-summary dt) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
  /* The way back shares the title's line while both fit; it stays first in the reading and focus order. */
  @media (max-width: 40rem) {
    @container page (min-width: 17.5rem) {
      .top:has(.total):not(:has(.dek)) { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 0 var(--space-3); }
      .top:has(.total):not(:has(.dek)) .head { grid-area: 1 / 1; }
      .top:has(.total):not(:has(.dek)) :global(.return) { grid-area: 1 / 2; justify-self: end; flex-wrap: wrap; align-content: center; justify-content: end; gap: 0 var(--space-1); line-height: 1.4; }
      .top:has(.total):not(:has(.dek)) :global(.return .what) { -webkit-line-clamp: 1; line-clamp: 1; }
      /* Room to spare on the narrowest phones: system fonts differ in width, and one more line pushes the list down. */
      @media (max-width: 24rem) {
        .top:has(.total):not(:has(.dek)) .head { column-gap: var(--space-2); }
        .top:has(.total):not(:has(.dek)) :global(.return.fallback svg) { display: none; }
        /* The link keeps a full target: the title gives way first. */
        .top:has(.total):not(:has(.dek)) { grid-template-columns: auto minmax(var(--target-min), 1fr); }
        .top:has(.total):not(:has(.dek)) :global(.return.fallback) { min-inline-size: var(--target-min); }
      }
    }
  }
  /* Phones: a section is a few full-width lines. A teacher, a weekday and a credit count name themselves, so their
     labels are only spoken; 未公布 and raw codes keep theirs. Rooms follow their meeting on the same line. */
  @media (max-width: 40rem) {
    :global(html:not([data-large-text])) .item :global(.section-summary) { column-gap: var(--space-1); }
    :global(html:not([data-large-text])) .item :global(.facts) { grid-column: 1 / -1; padding-inline-start: var(--space-2); gap: 0 var(--space-3); }
    :global(html:not([data-large-text])) .item :global(:is(.teachers, .when, .credits).named) { grid-template-columns: minmax(0, 1fr); }
    :global(html:not([data-large-text])) .item :global(:is(.teachers, .when, .credits).named dt) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    :global(html:not([data-large-text])) .item :global(.part.room) { display: inline-block; margin-inline-start: var(--space-2); }
    :global(html:not([data-large-text])) .item :global(.part.room:first-child) { margin-inline-start: 0; }
    /* One teacher's tap target reaches over the plain text around it instead of opening up the line; a name that
    wraps still gets all its lines. */
    :global(html:not([data-large-text])) .item :global(.teachers:not(.many) a.name) { --reach: calc((var(--target-min) - 1.45em) / 2); position: relative; z-index: 1; padding-block: var(--reach); margin-block: calc(-1 * var(--reach)); }
    :global(html:not([data-large-text])) .item :global(.tags) { font-size: var(--t-sm); }
  }
  /* The remove button shares the title's line only, so the school line below it keeps the full width. */
  @media (max-width: 40rem) {
    @container (min-width: 17rem) {
      :global(html:not([data-large-text])) .item :global(.section-summary .head) { grid-area: 1 / 2 / auto / -1; }
      :global(html:not([data-large-text])) .item :global(.section-summary .title) { padding-inline-end: calc(var(--target-min) + var(--space-1)); }
      :global(html:not([data-large-text])) .item :global(.section-summary .actions) { grid-area: 1 / 3; align-self: start; margin-block-start: calc(-1 * var(--space-2)); }
      :global(html:not([data-large-text])) .item :global(.remove-only button.on) { border-color: transparent; text-decoration: underline; text-underline-offset: 0.2em; }
    }
  }
  /* At high text zoom the remove button and checkbox can leave less than a word for the title. */
  @container (max-width: 16.99rem) {
    .item :global(.section-summary .head) { grid-column: 2 / -1; }
    .item :global(.section-summary .actions) { grid-column: 2 / -1; justify-content: start; }
    .item :global(.section-summary .facts), .item :global(.section-summary .extra) { grid-column: 1 / -1; }
    .item :global(.section-summary .fact) { grid-template-columns: minmax(0, 1fr); gap: 0; }
    .item :global(.section-summary .name), .item :global(.seat-figure .nums) { white-space: normal; overflow-wrap: anywhere; }
  }
</style>
