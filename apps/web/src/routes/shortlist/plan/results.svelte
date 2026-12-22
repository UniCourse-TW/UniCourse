<script lang="ts">
  import { tick } from 'svelte';
  import type { Offering, PlanRequest, PlanResponse } from '@unicourse/api-client';
  import { schoolShort, sectionCode } from '$lib/shortlist-format';
  import { calendar, clock, download, weekdays, type Section } from './calendar';
  import PlanOrder, { arrange, type Order } from './order.svelte';
  import Week from './week.svelte';

  let { result, request, current, term, creditGuide, retryWithMinimum, index = $bindable(), order = $bindable() }: {
    result: PlanResponse;
    request: PlanRequest;
    current: Offering[];
    term: string;
    creditGuide: { total: number };
    retryWithMinimum: (min: number) => void;
    index: number;
    order: Order;
  } = $props();

  let plan = $derived(result.plans[index]);
  let shown = $derived(arrange(result.plans, order));
  let orderHelp = $derived(`只重排這 ${result.plans.length} 份，沒有重新搜尋，編號不變。${order === 'credits' && shown.every((i, position) => i === position) ? '目前與原排序相同。' : ''}`);
  const round = (n: number) => Math.round(n * 100) / 100;
  // Fewer than five plans from a complete search are every possible combination.
  let exhaustive = $derived(result.complete && result.plans.length < 5);
  // The open plan counts as the highest when it ties. Otherwise take the best ranked of the highest.
  let highest = $derived.by(() => {
    const top = arrange(result.plans, 'credits')[0] ?? 0;
    return plan?.credits === result.plans[top]?.credits ? index : top;
  });
  // The next minimum worth searching: above every returned plan, within what the sections can add up to.
  let nextTarget = $derived.by(() => {
    if (!plan || exhaustive) return null;
    const credits = result.plans[highest].credits;
    const ceiling = Math.min(creditGuide.total, request.maxCredits);
    return credits < ceiling ? Math.min(Math.floor(credits) + 1, ceiling) : null;
  });
  // Without a plan, say how far the credits fall short before listing individual conflicts.
  let shortage = $derived(plan ? 0 : round(request.minCredits - creditGuide.total));
  let attainable = $derived(result.suggestedMinCredits ?? null);
  let sections = $derived<Section[]>(result.candidates.map((candidate) => ({
    candidate, offering: current.find((o) => o.id === candidate.id)!
  })));
  let chosen = $derived(sections.filter(({ offering }) => plan?.offeringIds.includes(offering.id)));
  let otherWarnings = $derived(sections.filter((s) => !chosen.includes(s) && (s.candidate.uncertain || s.candidate.warnings.length)));
  let file = $derived(calendar(chosen));

  function courseName(o: Offering) {
    const sameTitle = current.filter((other) => other.title === o.title && other.school === o.school);
    const code = sameTitle.some((other) => other.courseCode !== o.courseCode) ? ` · ${o.courseCode}` : '';
    const sameCode = sameTitle.some((other) => other.id !== o.id && other.courseCode === o.courseCode && other.classCode === o.classCode);
    const number = sameCode ? ` · 班次編號 ${o.id}` : '';
    const section = o.classCode ? ` · 班次 ${o.classCode}` : '';
    return `${o.title}（${schoolShort(o.schoolName)}${code}${section}${number}）`;
  }

  // Keep short lists self-contained. For long lists, name just the changed sections.
  // Plan numbers always refer to the solver order, even when comparing by credits.
  let previews = $derived.by(() => {
    return result.plans.map(({ offeringIds }, i) => {
      const included = sections.filter(({ offering }) => offeringIds.includes(offering.id));
      const days = new Set(included.flatMap(({ candidate }) => candidate.slots.map((slot) => slot.day)));
      const when = weekdays.filter((_, i) => days.has(i + 1)).join('、') || '時段待確認';
      const added = included.filter((s) => !chosen.includes(s));
      const removed = chosen.filter((s) => !included.includes(s));
      const compare = i !== index && included.length > 3 && added.length + removed.length < included.length;
      const lines = compare ? [
        ...removed.map(({ offering }) => `少了 ${courseName(offering)}`),
        ...added.map(({ offering }) => `多了 ${courseName(offering)}`)
      ] : included.map(({ offering }) => courseName(offering));
      const difference = Math.round((result.plans[i].credits - plan.credits) * 100) / 100;
      const delta = difference ? `${difference > 0 ? '+' : ''}${difference} 學分` : '學分相同';
      const change = [added.length && `增 ${added.length} 班`, removed.length && `減 ${removed.length} 班`, delta].filter(Boolean).join(' · ');
      return { when, lines, change, days: days.size };
    });
  });

  /** How plan `a` differs from plan `b`, e.g. 多 4 學分、多 1 班、多 1 天、評分低 2 分. */
  function difference(a: number, b: number) {
    const [x, y] = [result.plans[a], result.plans[b]];
    const score = round(x.score - y.score);
    const parts = ([
      [x.credits - y.credits, '學分'],
      [x.offeringIds.length - y.offeringIds.length, '班'],
      [previews[a].days - previews[b].days, '天']
    ] as const).filter(([n]) => round(n)).map(([n, unit]) => `${n > 0 ? '多' : '少'} ${Math.abs(round(n))} ${unit}`);
    if (score) parts.push(`評分${score > 0 ? '高' : '低'} ${Math.abs(score)} 分`);
    return parts.join('、');
  }

  async function open(i: number) {
    index = i;
    await tick();
    const heading = document.getElementById('plan-detail');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  }

  function explain(reason: string) {
    return reason.replace(/已達 [0-9]+ 個搜尋節點上限/u, '已達運算上限')
      .replace(/（ID ([0-9]+)）/gu, (_, id: string) => {
        const o = current.find((o) => o.id === id);
        return o ? `「${o.title}」${o.classCode ? `班次 ${o.classCode}` : ''}` : `（班次編號 ${id}）`;
      });
  }
</script>

{#snippet warnings(items: Section[])}
  <ul class="warnings">
    {#each items as { offering, candidate }}
      {#if candidate.warnings.length || candidate.uncertain}
        <li><a href={`/courses/${offering.id}`}>{offering.title}（{schoolShort(offering.schoolName)} · {sectionCode(offering)}）</a>
          {candidate.warnings.join(' ') || '時間待確認，請向開課單位核對。'}
        </li>
      {/if}
    {/each}
  </ul>
{/snippet}

<section id="plan-results" tabindex="-1" aria-labelledby="result-heading">
  <div class="bar">
    <h2 id="result-heading">
      {#if plan}{term} 學期 · {result.plans.length} 份週課表
      {:else if result.complete}找不到符合條件的課表
      {:else}尚未找到課表，搜尋未完成{/if}
    </h2>
    <a href="#plan-settings">修改排課條件 ↑</a>
  </div>
  <p class="summary ui-tabular">
    {request.offeringIds.length} 班納入 · {request.requiredIds.length} 班必留 · {request.minCredits}–{request.maxCredits} 學分 · 跨校緩衝 {request.travelMinutes} 分鐘
    {#if request.unavailable.length} · 保留 {request.unavailable.length} 個時段{/if}
    {#if request.avoidEarly} · 避早八優先{/if}
  </p>
  <p class="help">{result.complete ? '搜尋完成' : '搜尋未完成'}{#if plan}。排課不會送出選課申請。{/if}</p>
  {#if !result.complete && !result.reasons.length}
    <p class="note">已達運算上限。{plan ? '目前列出已找到的方案，仍可能有更合適的組合。' : '仍可能有符合條件的組合。'}請減少候選班次後再試。</p>
  {/if}

  {#snippet reasons()}
    <ul class="note">
      {#each result.reasons as reason}<li>{explain(reason)}</li>{/each}
    </ul>
  {/snippet}
  {#if shortage > 0}
    <p class="note"><strong>納入的課最多 {creditGuide.total} 學分，比最低 {request.minCredits} 還差 {shortage} 學分。</strong>每門只能取一班，此上限尚未排除衝堂。</p>
  {:else if attainable != null}
    <p class="note"><strong>已找到 {attainable} 學分的組合，比最低 {request.minCredits} 少 {round(request.minCredits - attainable)} 學分。</strong>這不一定是最高學分。</p>
  {/if}
  <!-- Once the credits explain the result, single conflicts are examples. A conflict between required sections is not. -->
  {#if result.reasons.length && attainable == null}{@render reasons()}{/if}

  {#if !plan}
    <div class="relax">
      {#if result.suggestedMinCredits != null}
        {@const target = result.suggestedMinCredits}
        <button type="button" onclick={() => retryWithMinimum(target)}>最低改為 {target} 學分並重排</button>
      {/if}
      <a href="#min-credits">調整學分範圍</a>
      {#if shortage > 0}
        <a href={`/?school=nthu&term=${encodeURIComponent(term)}`}>補找清大課程</a>
        <a href={`/?school=nycu&term=${encodeURIComponent(term)}`}>補找陽明交大課程</a>
      {/if}
      <a href="#sections">更換候選或必留班次</a>
      {#if request.unavailable.length}<a href="#blocks">調整保留時段</a>{/if}
      {#if request.travelMinutes}<a href="#travel">檢查跨校緩衝</a>{/if}
    </div>
    {#if result.reasons.length && attainable != null}
      <details><summary>其他限制與衝突範例</summary>{@render reasons()}</details>
    {/if}
  {:else}
    <div class="decide">
      {#if result.plans.length > 1}
        <PlanOrder id="order-results" bind:value={order} avoidEarly={request.avoidEarly} help={orderHelp} />
        {@const top = result.plans[highest]}
        <p>
          {#if highest !== index}
            <strong>方案 {highest + 1} 學分最高：{top.credits} 學分 · {top.offeringIds.length} 班{top.uncertain ? ' · 時間待確認' : ''}。</strong>比方案 {index + 1} {difference(highest, index)}。
          {:else}
            <strong>方案 {index + 1} 已是這 {result.plans.length} 份中最高的 {plan.credits} 學分。</strong>{#if index && difference(index, 0)}比方案 1 {difference(index, 0)}。{/if}
          {/if}
        </p>
      {/if}
      <p class="help">分數看上課天數，每天扣 2 分{request.avoidEarly ? '，有早八的日子再扣 10 分' : ''}。學分不加分，同分才比學分。{#if exhaustive}符合條件的組合已全部列出。{:else if nextTarget != null}其他組合的學分可能更高。{:else}目前條件下沒有學分更高的組合。{/if}</p>
      <div class="actions">
        {#if highest !== index}<button type="button" class="primary" onclick={() => open(highest)}>直接看方案 {highest + 1}（{result.plans[highest].credits} 學分）</button>{/if}
        {#if nextTarget != null}
          {@const target = nextTarget}
          <button type="button" onclick={() => retryWithMinimum(target)}>最低改為 {target} 學分並重排</button>
        {/if}
      </div>
    </div>
    <a class="skip" href="#schedule">查看方案 {index + 1} 的上課時段 ↓</a>
    <div class="options" role="group" aria-label="切換方案">
      {#each shown as i (i)}
        {@const option = result.plans[i]}
        {@const preview = previews[i]}
        <button type="button" aria-pressed={i === index} onclick={() => index = i}>
          <span>方案 {i + 1}{#if i === index}<span class="selected" aria-hidden="true">✓</span>{/if}</span>
          <span class="summary">{option.credits} 學分 · {option.offeringIds.length} 班 · {option.score} 分{option.uncertain ? ' · 待確認' : ''}
            <span class="when">{preview.days ? `已知 ${preview.days} 天 · ` : ''}{preview.when}
              <span class="courses">
                {#if i !== index}<strong>比方案 {index + 1}　{preview.change}</strong>{/if}
                {#each preview.lines as line}<span>{line}</span>{/each}
              </span>
            </span>
          </span>
        </button>
      {/each}
    </div>

    <section class="score">
      <h3 id="plan-detail" tabindex="-1" aria-live="polite" aria-atomic="true">方案 {index + 1} · {plan.credits} 學分 · {chosen.length} 班 · {plan.score} 分{plan.uncertain ? ' · 時間待確認' : ''}</h3>
      <p>{plan.explanations.join(' ')}</p>
      {#if plan.uncertain}<p class="note"><strong>時間待確認，仍可能衝堂。</strong>保留時段和通勤緩衝也須自行核對。</p>{/if}
      <details class="roster">
        <summary>核對方案 {index + 1} 的 {chosen.length} 個班次</summary>
        <ul>
          {#each chosen as { offering, candidate } (offering.id)}
            <li>
              <a href={`/courses/${offering.id}`}>{offering.title}（{schoolShort(offering.schoolName)} · {sectionCode(offering)}）</a>
              {#if request.requiredIds.includes(offering.id)}<strong>必留</strong>{/if}
              {#if !candidate.slots.length}<strong>無已知時段</strong>{/if}
            </li>
          {/each}
        </ul>
      </details>
    </section>
    {#if chosen.some(({ candidate }) => candidate.uncertain || candidate.warnings.length)}
      <div class="note">{@render warnings(chosen)}</div>
    {/if}

    <div class="bar">
      <h3 id="schedule" tabindex="-1">每週上課時段</h3>
      <span class="muted">台北時間 · 按各校節次分列</span>
      <a href="#export">前往匯出 ↓</a>
    </div>
    <Week sections={chosen} blocks={request.unavailable} />

    <section id="export" class="export" tabindex="-1">
      <div>
        <h3>匯出行事曆 · 方案 {index + 1}</h3>
        {#if file.events.length}
          <p>將下載本學期全部 {file.events.length} 筆已確認的上課時段，包含已過日期（Asia/Taipei），請以校方最新公告為準。</p>
          <details>
            <summary>核對上課日期</summary>
            {#each chosen as { offering, candidate }}
              {#if candidate.slots.some((slot) => slot.dates.length)}
                <strong>{offering.title} · {sectionCode(offering)}</strong>
                <ul>
                  {#each candidate.slots as slot}
                    {#if slot.dates.length}
                      <li>{weekdays[slot.day - 1]} {clock(slot.start)}–{clock(slot.end)} · {slot.dates.join('、')}</li>
                    {/if}
                  {/each}
                </ul>
              {/if}
            {/each}
          </details>
        {:else}
          <p>缺少可確認的日期或時間，暫時無法下載行事曆。</p>
        {/if}
        {#if file.partial.length}
          <p class="note"><strong>{file.events.length ? '僅部分匯出' : '未匯出'}</strong> · {file.partial.map((o) => o.title).join('、')} 有時間、週次或校曆待確認，未確定的時段不會寫入。</p>
        {/if}
      </div>
      <button type="button" class="primary" disabled={!file.events.length} onclick={() => download(file.events, term, index)}>下載 ICS</button>
    </section>
    {#if result.plans.length > 1}<a class="skip" href="#plan-results">回到方案選擇 ↑</a>{/if}
  {/if}

  {#if otherWarnings.length}
    <details>
      <summary>{plan ? '其他候選' : '候選'}的資料提醒（{otherWarnings.length} 班）</summary>
      {@render warnings(otherWarnings)}
    </details>
  {/if}
  <details>
    <summary>排課運算明細</summary>
    <p>共檢查 {result.examined.toLocaleString('zh-TW')} 個搜尋節點，包含起始條件與尚未排完的組合。</p>
  </details>
</section>

<style>
  #plan-results { margin-block-start: var(--space-6); }
  .summary { color: var(--ink-2); font-weight: 600; }
  .decide { margin-block: var(--space-2) var(--space-3); padding: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel); }
  .decide > :global(.order) { margin-block-start: 0; }
  .decide > .help { font-size: var(--t-sm); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .actions button { margin-block-start: var(--space-2); }
  .roster a { display: inline-flex; align-items: center; min-block-size: var(--target-min); }
  .roster strong { color: var(--brand-ink); font-size: var(--t-sm); }
  .roster li { border-block-start: 1px solid var(--line); }
  .options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); margin-block-end: var(--space-4); gap: var(--space-2); }
  .options button { display: flex; flex-direction: column; align-items: stretch; text-align: start; padding: var(--space-2) var(--space-3); font-size: var(--t-md); }
  .options .when { display: block; overflow-wrap: anywhere; text-wrap: pretty; }
  .courses { display: grid; gap: var(--space-1); margin-block-start: var(--space-2); padding-block-start: var(--space-2); border-block-start: 1px solid var(--line); font-weight: 600; color: var(--ink); }
  .courses strong { color: var(--brand-ink); }
  .options .selected { margin-inline-start: var(--space-2); }
  .options .summary { display: block; color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
  .score p { margin-block-start: var(--space-1); }
  h3 { font-size: var(--t-lg); }
  .score { margin-block-end: var(--space-4); }
  .bar { margin-block-end: var(--space-2); }
  .bar a, .relax a { display: inline-flex; align-items: center; min-height: var(--target-min); font-weight: 650; }
  .relax { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); }
  .export { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; justify-content: space-between; padding: var(--space-4); margin-block-start: var(--space-4); border-radius: var(--radius-card); background: var(--panel); border: 1px solid var(--line); }
  .export div { flex: 1 1 18rem; }
  .warnings, ul.note { list-style-position: inside; padding-inline-start: var(--space-3); }
  .warnings { margin: 0; padding-inline-start: 0; }
  details { margin-block-start: var(--space-2); }
  details > ul { margin-block: 0 var(--space-3); padding-inline-start: var(--space-5); }
  summary { padding-block: var(--space-3); min-height: var(--target-min); cursor: pointer; font-weight: 650; }
</style>
