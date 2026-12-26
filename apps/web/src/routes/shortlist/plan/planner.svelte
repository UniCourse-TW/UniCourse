<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import { replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import type { Offering, PlanRequest, PlanResponse } from '@unicourse/api-client';
  import { credits } from '$lib/format';
  import { offeringLabel, schoolShort, sectionCode, teachers } from '$lib/shortlist-format';
  import { meetingSummary } from '../offerings';
  import ClockText from '$lib/clock-text.svelte';
  import Blocks from './blocks.svelte';
  import { clock, weekdays } from './calendar';
  import CreditNotice from './credit-notice.svelte';
  import PlanOrder, { arrange, type Order } from './order.svelte';
  import Results from './results.svelte';
  import { loadTerms, saveTerm, type Draft } from '$lib/planner-draft';
  import './planner.css';

  let { offerings, terms, linkedTerm = null, owner, latest }: {
    offerings: Offering[]; terms: string[]; linkedTerm?: string | null; owner: string | null;
    /** Which terms can be added at all. Shown with the links for finding more sections. */
    latest?: Snippet;
  } = $props();
  const defaults = () => ({ minCredits: 0, maxCredits: 21, travelMinutes: 30, avoidEarly: false, unavailable: [] as PlanRequest['unavailable'] });
  let ready = $state(false);
  let resetCount = $state(0);
  let canSave = $state(true);
  let changed = $state(false);
  let term = $state(untrack(() => linkedTerm ?? terms[0]));
  let drafts: Map<string, Draft>;
  let current = $derived(offerings.filter((o) => o.term === term));
  let ids = $derived(current.map((o) => o.id));
  let settings = $state(defaults());
  // Stored with the draft but kept out of the request: changing it never needs a new search.
  // The fullest timetable opens first: a one-section plan often scores best, but it is rarely what was asked for.
  let order = $state<Order>('credits');
  let excluded = $state<string[]>([]);
  let required = $state<string[]>([]);
  let request = $derived<PlanRequest>({
    ...settings,
    offeringIds: ids.filter((id) => !excluded.includes(id)),
    requiredIds: ids.filter((id) => required.includes(id))
  });
  // An estimate for choosing a minimum, not a feasibility check. Count one section per course.
  let creditGuide = $derived.by(() => {
    const byCourse = new Map<string, number>();
    let unpublished = 0;
    for (const o of current) {
      if (!request.offeringIds.includes(o.id)) continue;
      if (o.credits == null) { unpublished++; continue; }
      const key = `${o.school}|${o.courseCode}`;
      byCourse.set(key, Math.max(byCourse.get(key) ?? 0, Math.round(o.credits * 100)));
    }
    const amounts = [...byCourse.values()].filter((n) => n > 0).sort((a, b) => b - a);
    // An upper bound: one section of each course, before any time conflict.
    const total = amounts.reduce((sum, n) => sum + n, 0) / 100;
    // A minimum above every single section requires a combination. Timing still needs the solver.
    const pair = amounts.length >= 2 ? (amounts[0] + amounts[amounts.length - 1]) / 100 : null;
    return { total, unpublished, pair: pair !== null && pair <= settings.maxCredits ? pair : null };
  });
  let inverted = $derived(settings.minCredits > settings.maxCredits);
  let empty = $derived(!request.offeringIds.length);
  // Known before searching: the included sections cannot add up to the minimum, or to the 18-credit shortcut.
  let impossible = $derived(!empty && !inverted && settings.minCredits > creditGuide.total);
  let goal = $derived(settings.minCredits);
  let missing = $derived(Math.round((goal - creditGuide.total) * 100) / 100);
  let problem = $derived(inverted || empty);
  // Terms with a published calendar in docs/planner-sources.md. Only API-provided dates enter the export.
  let exportable = $derived(term === '115-1' || term === '115-2');
  // The one-section-per-course rule only matters when the list holds two sections of a course.
  let repeated = $derived.by(() => {
    const twins = current.filter((o) => current.some((other) => other.id !== o.id && other.school === o.school && other.courseCode === o.courseCode));
    if (!twins.length) return null;
    return twins.some((o) => twins.some((other) => other.school === o.school && other.courseCode === o.courseCode && other.title !== o.title)) ? 'titles' : 'sections';
  });

  // Conditions in the closed panel still apply, so its summary always names them.
  let more: HTMLDetailsElement;
  let active = $derived.by(() => {
    const { travelMinutes, avoidEarly, unavailable } = settings;
    const valid = Number.isInteger(travelMinutes) && travelMinutes >= 0 && travelMinutes <= 240;
    const times = unavailable.slice(0, 3).map(({ day, start, end }) =>
      weekdays[day - 1] + (start === 0 && end === 1440 ? '全天' : ` ${clock(start)}–${clock(end)}`));
    return [
      order === 'rank' && '天數少優先',
      avoidEarly && '盡量避開早八',
      valid ? `跨校緩衝 ${travelMinutes} 分鐘` : '跨校緩衝須填 0–240 分鐘',
      times.length ? `不可上課 ${times.join('、')}${unavailable.length > 3 ? `等 ${unavailable.length} 段` : ''}` : '未設不可上課時段'
    ].filter(Boolean);
  });
  let customized = $derived(order !== 'credits' || settings.avoidEarly || settings.travelMinutes !== defaults().travelMinutes || settings.unavailable.length > 0);

  function showMore() {
    more.open = true;
  }
  /** A changed preference opens its best plan among those already found, without a new search. */
  async function openPreferred() {
    await tick();
    // The open plan always belongs to the last timetable found, also while its conditions are being edited.
    if (feasible?.result.plans.length) index = arrange(feasible.result.plans, order, current)[0];
    // A retry after a failure follows the new preference too, not the plan that was open before it.
    // An empty selection matches no plan, and still tells a reload that a timetable had been made.
    if (failed) failed = { ...failed, restore: failed.restore && [] };
  }
  /** Phones start with the list folded into its count: most plans include everything. */
  let listOpen = $state(true);
  const showSections = () => { listOpen = true; };

  // The previous timetable is for comparison only. Save and export only an exact request match.
  let signature = $derived(JSON.stringify(request));
  type Run = { signature: string; request: PlanRequest; total: number; pair: number | null; result: PlanResponse };
  let feasible = $state.raw<Run>();
  let noPlans = $state.raw<Run>();
  // An empty answer explains the current conditions without replacing the last selected timetable.
  let completed = $derived(noPlans?.signature === signature ? noPlans : feasible);
  let failed = $state.raw<{ signature: string; error: string; restore?: string[] }>();
  let result = $derived(completed?.signature === signature ? completed.result : undefined);
  let previous = $derived(feasible?.signature !== signature ? feasible : undefined);
  let error = $derived(failed?.signature === signature ? failed.error : undefined);
  let retrySelection = $derived(failed?.signature === signature ? failed.restore : undefined);
  let index = $state(0);
  let pending = $state(false);
  let controller: AbortController | undefined;

  onMount(() => {
    const saved = loadTerms(owner, terms);
    drafts = saved.drafts;
    openTerm(linkedTerm ?? saved.lastTerm ?? terms[0]);
    ready = true;
    return () => controller?.abort();
  });

  function openTerm(next: string) {
    term = next;
    const kept = drafts.get(term);
    reset();
    if (kept) {
      if (kept.order === 'rank') order = 'rank';
      const { minCredits, maxCredits, travelMinutes, avoidEarly, unavailable, offeringIds, requiredIds } = kept.request;
      settings = { minCredits, maxCredits, travelMinutes, avoidEarly, unavailable: unavailable.map(({ day, start, end }) => ({ day, start, end })) };
      required = requiredIds.filter((id) => ids.includes(id));
      excluded = kept.ids.filter((id) => ids.includes(id) && !offeringIds.includes(id));
      changed = ids.length !== kept.ids.length || ids.some((id) => !kept.ids.includes(id));
      if (!changed && kept.selected && !problem) void solve(kept.selected);
    }
    // Restored conditions open with their controls. Wide screens have room for them in any case.
    if (customized || matchMedia('(min-width: 60rem)').matches) showMore();
    // A list the reader opened stays open when the term changes.
    listOpen = (ready && listOpen) || excluded.length > 0 || required.length > 0 || changed || !matchMedia('(max-width: 40rem)').matches;
  }

  function switchTerm(next: string) {
    if (linkedTerm) {
      const url = new URL(location.href);
      url.searchParams.delete('term');
      replaceState(url, page.state);
    }
    openTerm(next);
  }

  $effect(() => {
    if (ready && !pending) {
      const selected = result ? result.plans[index]?.offeringIds ?? [] : retrySelection ?? null;
      const saved = saveTerm(drafts, $state.snapshot({ owner, term, ids, request, selected, order }));
      if (saved !== undefined) canSave = saved;
    }
  });

  function setTarget(min: number, max = settings.maxCredits) {
    settings.minCredits = min;
    settings.maxCredits = max;
    document.getElementById('min-credits')?.focus();
  }

  function retryWithMinimum(min: number) {
    settings.minCredits = min;
    void solve();
  }

  function reset() {
    resetCount++;
    settings = defaults();
    order = 'credits';
    excluded = [];
    required = [];
    feasible = undefined;
    noPlans = undefined;
    failed = undefined;
    changed = false;
  }

  async function restorePrevious() {
    if (pending || !previous) return;
    const { minCredits, maxCredits, travelMinutes, avoidEarly, unavailable, offeringIds, requiredIds } = previous.request;
    settings = { minCredits, maxCredits, travelMinutes, avoidEarly, unavailable: structuredClone(unavailable) };
    required = [...requiredIds];
    excluded = ids.filter((id) => !offeringIds.includes(id));
    noPlans = undefined;
    failed = undefined;
    resetCount++;
    await tick();
    document.getElementById('plan-results')?.focus();
  }

  function toggle(list: string[], id: string, on: boolean) {
    const rest = list.filter((n) => n !== id);
    return on ? [...rest, id] : rest;
  }

  async function solve(automaticSelection?: string[]) {
    if (pending || problem) return;
    const restore = automaticSelection ?? retrySelection ?? result?.plans[index]?.offeringIds;
    pending = true;
    changed = false;
    failed = undefined;
    // A same-request refresh uses the existing selection on retry, not an obsolete result.
    if (!previous) feasible = undefined;
    noPlans = undefined;
    const sent = signature;
    const { total, pair } = creditGuide;
    controller = new AbortController();
    try {
      const response = await fetch('/shortlist/plan/solve', {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit',
        body: sent, signal: controller.signal
      });
      if (!response.ok) {
        const { message } = await response.json();
        failed = { signature: sent, restore, error: message || '排課服務暫時無法使用，請稍後再試。' };
      } else {
        const result: PlanResponse = await response.json();
        const run = { signature: sent, request: JSON.parse(sent), total, pair, result };
        if (result.plans.length) {
          const matched = restore ? result.plans.findIndex(({ offeringIds }) =>
            offeringIds.length === restore.length && offeringIds.every((id) => restore.includes(id))) : -1;
          index = matched >= 0 ? matched : arrange(result.plans, order, current)[0] ?? 0;
          feasible = run;
        } else {
          noPlans = run;
        }
      }
    } catch {
      if (controller.signal.aborted) return;
      failed = { signature: sent, restore, error: '無法連線到排課服務，請稍後再試。' };
    } finally {
      pending = false;
    }
    if (!automaticSelection) {
      await tick();
      const heading = document.querySelector<HTMLElement>('#plan-results');
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: 'start' });
    }
  }
</script>

<div class="uc-plan">
  <form id="plan-settings" tabindex="-1" onsubmit={(event) => { event.preventDefault(); void solve(); }}>
    <fieldset disabled={!ready || pending}>
      <div class="bar">
        <label class="term">排課學期
          <select aria-describedby="calendar-scope" value={term} onchange={(e) => switchTerm(e.currentTarget.value)}>
            {#each terms as option}<option value={option}>{option} 學期（{offerings.filter((o) => o.term === option).length} 班）</option>{/each}
          </select>
        </label>
        {#if current.some((o) => o.isDemo)}<p class="help demo">示範資料，非校方實際開課紀錄。</p>{/if}
        <!-- The pinned bar replaces these two links, and with them the whole list until there are results. -->
        <nav class={['jumps', !result && !previous && !error && 'to-generate']} aria-label="排課步驟">
          <a class="to-generate" href="#sections" onclick={showSections}>選擇班次 ↓</a>
          <a class="to-generate" href="#generate">產生課表 ↓</a>
          {#if result || previous || error}
            <a href="#plan-results">{error ? '查看排課錯誤' : result ? '查看排課結果' : '查看上次課表'} ↓</a>
          {/if}
        </nav>
      </div>
      <!-- Only a term that can never be exported is worth a line before planning. The details are beside the download. -->
      <p class="help" role="status" id="calendar-scope">{exportable ? '' : `${term} 僅供試排，無法匯出行事曆。`}</p>
      {#if changed}<p class="note">候選清單有異動。新班次已納入，已移除的班次不再必留，請確認後重新產生課表。</p>{/if}

      <!-- One order for reading, tabbing and phones: term, credits, sections, then the conditions most plans leave alone. -->
      <div class="editor">
        <section class="panel settings" aria-labelledby="credit-range">
          <h2 id="credit-range">想排幾學分？</h2>
          <div class="limits">
            <label>最低學分<input id="min-credits" type="number" inputmode="decimal" required min="0" max="60" step="0.01" aria-invalid={inverted || undefined} aria-describedby={inverted ? 'credit-error' : impossible ? 'credit-gap' : settings.minCredits === 0 && order === 'rank' ? 'credit-help' : undefined} bind:value={settings.minCredits} /></label>
            <label>最高學分<input type="number" inputmode="decimal" required min="0" max="60" step="0.01" aria-invalid={inverted || undefined} aria-describedby={inverted ? 'credit-error' : undefined} bind:value={settings.maxCredits} /></label>
          </div>
          {#if inverted}
            <p role="alert" id="credit-error">最低學分不能超過最高學分。</p>
          {/if}
          <p class="help">
            {#if settings.minCredits === 0 && order === 'rank'}<span id="credit-help">最低 0 學分時，單班也可能排第一。</span>{/if}
            {#if !empty}每門取一班，最多共 {creditGuide.total} 學分，還沒檢查撞課。{#if creditGuide.unpublished}另有 {creditGuide.unpublished} 班學分未公布，無法排入。{/if}{/if}
          </p>
          <div class="targets" role="group" aria-label="快速設定學分目標">
            {#if settings.minCredits !== 0}
              <button type="button" onclick={() => setTarget(0)}>不限最低學分</button>
            {/if}
            <!-- Something to try, not advice: these sections may all meet at the same time. -->
            {#if creditGuide.pair && settings.minCredits !== creditGuide.pair}
              {@const target = creditGuide.pair}
              <button type="button" onclick={() => setTarget(target)}>至少兩班 · 試排至少 {target} 學分</button>
            {/if}
            {#if creditGuide.total >= 18}
              <button type="button" onclick={() => setTarget(18, 21)}>設定為 18–21 學分</button>
            {/if}
          </div>
          {#if impossible}
            <div class="gap note">
              <p id="credit-gap">最低 {goal} 學分還差 {missing} 學分，請先補找課程或降低最低學分。</p>
              <a href={`/?school=nthu&term=${encodeURIComponent(term)}`}>補找清大課程</a>
              <a href={`/?school=nycu&term=${encodeURIComponent(term)}`}>補找陽明交大課程</a>
            </div>
          {/if}
          <PlanOrder id="order-setting" bind:value={order} avoidEarly={settings.avoidEarly} help="決定先打開哪一份。方案編號、分數與匯出都不變。" onchange={openPreferred} />
        </section>

        <section class="panel choices" aria-labelledby="sections">
          <div class="bar">
            <h2 id="sections" tabindex="-1">候選班次 <span class="muted ui-tabular">納入 {request.offeringIds.length} / {ids.length} 班</span></h2>
            <button type="button" class="quiet" disabled={request.offeringIds.length === ids.length} onclick={() => excluded = excluded.filter((id) => !ids.includes(id))}>全部納入</button>
          </div>
          <CreditNotice offerings={current.filter((o) => request.offeringIds.includes(o.id))} />
          {#if empty}<p role="alert">請至少納入一個班次。</p>{/if}
          <details class="sections" bind:open={listOpen}>
          <summary>{listOpen ? '收合班次' : '逐班調整納入與必留'}{#if !listOpen}<span class="names">{[...new Set(current.map((o) => o.title))].slice(0, 3).join('、')}{new Set(current.map((o) => o.title)).size > 3 ? '等' : ''}</span>{/if}</summary>
          <p class="help">「必留」一定排入，其餘由系統挑選。{#if repeated}同校同課號最多選一班{repeated === 'titles' ? '，專題名稱不同也算同一門' : ''}。{/if}</p>
          {#if current.length > 5}<a class="skip to-generate" href="#generate">跳到產生課表 ↓</a>{/if}
          <ul class="list">
            {#each current as o (o.id)}
              {@const included = request.offeringIds.includes(o.id)}
              {@const pinned = request.requiredIds.includes(o.id)}
              {@const label = `${offeringLabel(o)} 課號 ${o.courseCode}`}
              {@const meetings = meetingSummary(o)}
              <li class:pinned class:excluded={!included}>
                <div class="course">
                  <a href={`/courses/${o.id}`} aria-label={label}>{o.title}</a>
                  {#if !included}<span class="muted">未納入</span>{/if}
                  <p>{schoolShort(o.schoolName)} · {sectionCode(o)} · {credits(o.credits) ?? '學分未公布'}</p>
                  <p>{teachers(o) ?? '教師未公布'}</p>
                  <p><ClockText text={meetings || '時間待確認'} /></p>
                </div>
                <div class="switches">
                  <label class="tick"><input type="checkbox" aria-label={`納入 ${label}`} checked={included}
                    onchange={(e) => {
                      excluded = toggle(excluded, o.id, !e.currentTarget.checked);
                      if (!e.currentTarget.checked) required = toggle(required, o.id, false);
                    }} />納入</label>
                  <label class="tick"><input type="checkbox" aria-label={`必留 ${label}`} checked={pinned}
                    onchange={(e) => {
                      required = toggle(required, o.id, e.currentTarget.checked);
                      if (e.currentTarget.checked) excluded = toggle(excluded, o.id, false);
                    }} />必留</label>
                </div>
              </li>
            {/each}
          </ul>
          <div class="add">
            <a href={`/?school=nthu&term=${encodeURIComponent(term)}`}>找清大課程</a>
            <a href={`/?school=nycu&term=${encodeURIComponent(term)}`}>找陽明交大課程</a>
          </div>
          {#if !empty && !impossible && !inverted && creditGuide.total < 18}
            <details class="gap">
              <summary>想排 18–21 學分？還差至少 {Math.round((18 - creditGuide.total) * 100) / 100} 學分</summary>
              <button type="button" onclick={() => setTarget(18, 21)}>設定為 18–21 學分</button>
            </details>
          {/if}
          {@render latest?.()}
          </details>
        </section>

        <section class="panel more" aria-label="更多條件">
          <!-- An invalid field in a closed panel cannot take focus, and the browser would then refuse to submit without a word. -->
          <details bind:this={more} oninvalidcapture={showMore}>
            <summary><strong>更多條件</strong> <span class="active ui-tabular">{active.join(' · ')}</span></summary>
            <label class="tick"><input type="checkbox" aria-describedby="early-help" bind:checked={settings.avoidEarly} />希望避開早八</label>
            <p class="help" id="early-help">09:00 前開始的課會扣分，但仍可能排入。</p>
            <label class="inline">跨校緩衝（分鐘）<input id="travel" type="number" inputmode="numeric" required min="0" max="240" step="1" aria-describedby="travel-help" bind:value={settings.travelMinutes} /></label>
            <p class="help" id="travel-help">跨校或不同校區的兩堂課至少間隔多久，可設 0–240 分鐘。</p>
            {#key resetCount}<Blocks bind:blocks={settings.unavailable} />{/key}
          </details>
          <button type="button" class="quiet" onclick={reset}>重設條件</button>
        </section>
      </div>
    </fieldset>
    <p class="help stored">{canSave ? '條件只暫存在這個分頁，重新整理後會重新計算已產生的課表。' : '這個瀏覽器無法暫存條件，重新整理後請再設定一次。'}</p>

    <!-- Below the fields on phones and above them on wide screens, so its links carry no arrows.
         This bar stays on screen while editing, and stays behind with the form once the results are in view. -->
    <div id="generate" class="submit" tabindex="-1">
      <div>
        <strong aria-live="polite">{term}<span class="wide">{' 學期'}</span>{' · '}納入 {request.offeringIds.length} 班<span class:wide={!request.requiredIds.length}>{' · '}必留 {request.requiredIds.length} 班</span><span class="wide">{' · '}{order === 'credits' ? '高學分優先' : settings.avoidEarly ? '少早八優先' : '天數少優先'}</span></strong>
        {#if inverted}<a href="#min-credits">修正學分範圍</a>
        {:else if settings.minCredits == null || settings.maxCredits == null}
          <a href="#min-credits">填寫學分範圍</a>
        {:else if impossible}<a href="#min-credits">最低 {goal} 還差 {missing} 學分</a>
        {:else if !pending && !(completed && completed.signature !== signature)}
          <a class="adjust" href="#min-credits">調整學分 {settings.minCredits}–{settings.maxCredits}</a>
        {/if}
        {#if empty}<a href="#sections" onclick={showSections}>至少納入一班</a>{/if}
        {#if pending}<p role="status">正在檢查上課時間與排課條件…</p>
        {:else if completed && completed.signature !== signature && !problem}<p role="status">條件已變更，請重新產生課表。</p>{/if}
      </div>
      <button type="submit" class="primary" disabled={!ready || pending || problem} aria-busy={pending}>{pending ? '排課中…' : '產生課表'}</button>
    </div>
  </form>

  {#if error}
    <div id="plan-results" class="failure" tabindex="-1">
      <p role="alert">{error}</p>
      <p>這次沒有產生課表。上方的班次與條件都還在，可以直接再試一次。</p>
      <div class="add">
        <button type="submit" form="plan-settings">再試一次</button>
        <a href="#plan-settings">修改排課條件</a>
        <a href="/shortlist">回候選清單</a>
      </div>
    </div>
  {/if}
  {#if completed && (result || previous)}
    <Results result={completed.result} request={completed.request} {current} {term} creditGuide={{ total: completed.total, pair: completed.pair }}
      stale={!result} {pending} restorePrevious={previous ? restorePrevious : undefined} hasError={Boolean(error)}
      {exportable} {showMore} {showSections} {openPreferred} {retryWithMinimum} bind:index bind:order />
  {/if}
</div>

<style>
  .uc-plan .limits { margin-block-end: var(--space-1); }
  .uc-plan .targets { margin-block-end: 0; }
  /* Following a link to the minimum keeps its label on screen. Wide screens already clear the bar above. */
  @media (max-width: 40rem) { #min-credits { scroll-margin-block-start: 4rem; } }
  .more { background: var(--panel); }
  .more .help { margin-block-end: var(--space-2); font-size: var(--t-sm); }
  .more summary { padding-block: var(--space-2); min-block-size: var(--target-min); cursor: pointer; }
  .more summary strong { color: var(--brand-ink); font-size: var(--t-md); }
  .active { color: var(--ink-2); font-size: var(--t-sm); }
  .sections > summary .names { display: block; color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
  /* Room for the whole list: nothing to fold, unless it was folded on a narrower screen. */
  @media (min-width: 40.01rem) { .sections[open] > summary { display: none; } }
  .choices summary { color: var(--brand-ink); padding-block: var(--space-3); min-block-size: var(--target-min); font-weight: 500; cursor: pointer; }
  @container planner (max-width: 49rem) { .uc-plan .editor { gap: var(--space-3); margin-block-start: var(--space-2); } }
  /* Two columns: the sections run beside both condition panels. */
  @container planner (min-width: 49.01rem) {
    .editor { grid-template-rows: auto 1fr; }
    .settings { grid-area: 1 / 1; }
    .choices { grid-area: 1 / 2 / span 2; }
    .more { grid-area: 2 / 1; }
  }
</style>
