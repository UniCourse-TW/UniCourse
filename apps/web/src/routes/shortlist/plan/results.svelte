<script lang="ts">
  import { tick } from 'svelte';
  import type { Offering, PlanRequest, PlanResponse } from '@unicourse/api-client';
  import { schoolShort, sectionCode } from '$lib/shortlist-format';
  import { calendar, clock, download, weekdays, type Section } from './calendar';
  import CreditNotice from './credit-notice.svelte';
  import PlanOrder, { arrange, repeatedCredits, type Order } from './order.svelte';
  import Week from './week.svelte';

  let { result, request, current, term, creditGuide, exportable, showMore, showSections, openPreferred, retryWithMinimum, stale, pending, restorePrevious, hasError, index = $bindable(), order = $bindable() }: {
    result: PlanResponse;
    stale: boolean;
    pending: boolean;
    restorePrevious?: () => void;
    hasError: boolean;
    request: PlanRequest;
    current: Offering[];
    term: string;
    creditGuide: { total: number; pair: number | null };
    /** Whether this term has a verified school calendar. */
    exportable: boolean;
    /** Open the folded conditions before following a link into them. */
    showMore: () => void;
    showSections: () => void;
    openPreferred: () => void;
    retryWithMinimum: (min: number) => void;
    index: number;
    order: Order;
  } = $props();

  let plan = $derived(result.plans[index]);
  let repeats = $derived(result.plans.map((option) => repeatedCredits(option, current) > 0));
  const round = (n: number) => Math.round(n * 100) / 100;
  // Fewer than five plans from a complete search are every possible combination.
  let exhaustive = $derived(result.complete && result.plans.length < 5);
  // By the published total, as the solver counts it: the next search must start above every returned plan.
  // The open plan counts as the highest when it ties. Otherwise take the best ranked of the highest.
  let highest = $derived.by(() => {
    const top = result.plans.reduce((best, option, i) => option.credits > (result.plans[best]?.credits ?? -1) ? i : best, 0);
    return plan?.credits === result.plans[top]?.credits ? index : top;
  });
  /** The preference passed over the highest total: the reader asked for credits, so this needs a reason. */
  let skipped = $derived(order === 'credits' && highest !== index && repeats[highest] && arrange(result.plans, order, current)[0] === index);
  // The next minimum worth searching: one solver unit (0.01 credit) above every returned plan, so that
  // no higher combination is skipped, and within what the sections can add up to.
  let nextTarget = $derived.by(() => {
    if (!plan || exhaustive) return null;
    const target = round(result.plans[highest].credits + 0.01);
    return target <= Math.min(creditGuide.total, request.maxCredits) ? target : null;
  });
  /** Every plan adds up to the same: the credits decide nothing, so say what does. */
  let level = $derived(result.plans.length > 1 && result.plans.every(({ credits }) => credits === result.plans[0].credits));
  /** What the score counts, said in its name: days, and early mornings when asked. Never free time between classes. */
  let scoreName = $derived(request.avoidEarly ? '天數與早八評分' : '天數評分');
  /** Confirmed plans rank ahead of open ones whatever their days, so the first has the fewest only among confirmed times. */
  let allKnown = $derived(result.plans.every(({ uncertain }, i) => !uncertain && previews[i].days > 0));
  let firstLabel = $derived(allKnown ? request.avoidEarly ? '少早八、少天數' : '天數最少' : result.plans[0]?.uncertain ? '' : '時間已確認');
  let levelText = $derived.by(() => {
    const total = result.plans.length;
    const open = result.plans.filter(({ uncertain }, i) => uncertain || !previews[i].days).length;
    const twice = repeats.filter(Boolean).length;
    // Days only tell the plans apart when all of them are known: an unpublished time may fall on the same day.
    const by = !open && new Set(previews.map(({ when }) => when)).size > 1 ? '上課日' : '班次';
    return [`${total} 份都是 ${plan.credits} 學分，差在${by}`, open && (open < total ? `${open} 份時間待確認` : '時間都待確認'),
      twice && twice < total && `${twice} 份含跨校同名課`].filter(Boolean).join('，');
  });
  // One-section plans score well and can fill the list. A minimum above any single section leaves them out.
  let singles = $derived(result.plans.filter(({ offeringIds }) => offeringIds.length === 1).length);
  /** Beside fuller plans, the one-section ones wait behind their count. Every plan keeps its number. */
  let apart = $derived(singles > 0 && singles < result.plans.length);
  /** Opens around a one-section plan that is shown, and stays as the reader leaves it. */
  let aloneOpen = $state(false);
  $effect.pre(() => {
    if (plan?.offeringIds.length === 1) aloneOpen = true;
  });
  let numbered = $derived(result.plans.map((option, i) => ({ option, i, single: apart && option.offeringIds.length === 1 })));
  let pairTarget = $derived(singles && !exhaustive && nextTarget == null && creditGuide.pair != null && creditGuide.pair > request.minCredits ? creditGuide.pair : null);
  // Without a plan, say how far the credits fall short before listing individual conflicts.
  let shortage = $derived(plan ? 0 : round(request.minCredits - creditGuide.total));
  let attainable = $derived(result.suggestedMinCredits ?? null);
  let sections = $derived<Section[]>(result.candidates.map((candidate) => ({
    candidate, offering: current.find((o) => o.id === candidate.id)!
  })));
  let chosen = $derived(sections.filter(({ offering }) => plan?.offeringIds.includes(offering.id)));
  let otherWarnings = $derived(sections.filter((s) => !chosen.includes(s) && (s.candidate.uncertain || s.candidate.warnings.length)));
  // Classes without a known time have no place in the week, so name them next to it.
  let untimed = $derived(chosen.filter(({ candidate }) => !candidate.slots.length));
  // Name the deductions behind the score. If they do not add up to it, only give the total.
  let deduction = $derived.by(() => {
    if (!plan) return '';
    const count = (early: boolean) => new Set(chosen.flatMap(({ candidate }) =>
      candidate.slots.filter((slot) => !early || slot.start < 540).map((slot) => slot.day))).size;
    const [days, mornings] = [count(false), request.avoidEarly ? count(true) : 0];
    const lost = 100 - plan.score;
    if (lost !== days * 2 + mornings * 10) return `共扣 ${lost} 分`;
    if (!lost) return '沒有已知上課日，未扣分';
    return `扣 ${lost} 分：上課 ${days} 天 × 2 分${mornings ? `，早八 ${mornings} 天 × 10 分` : ''}`;
  });
  let file = $derived(calendar(chosen));
  let comparing = $state(false);
  // Only that the browser was asked: a page cannot tell whether the file was saved.
  let requested = $state('');
  $effect.pre(() => {
    void plan;
    void stale;
    requested = '';
  });

  function save() {
    if (stale || pending) return;
    download(file.events, term, index);
    requested = `已要求下載方案 ${index + 1}，共 ${file.events.length} 筆。請到瀏覽器的下載項目確認檔案，再自行匯入行事曆。`;
  }

  function courseName(o: Offering) {
    const sameTitle = current.filter((other) => other.title === o.title && other.school === o.school);
    const code = sameTitle.some((other) => other.courseCode !== o.courseCode) ? ` · ${o.courseCode}` : '';
    const sameCode = sameTitle.some((other) => other.id !== o.id && other.courseCode === o.courseCode && other.classCode === o.classCode);
    const number = sameCode ? ` · 班次編號 ${o.id}` : '';
    const section = o.classCode ? ` · 班次 ${o.classCode}` : '';
    return `${o.title}（${schoolShort(o.schoolName)}${code}${section}${number}）`;
  }

  // The switcher above the week stays short. These full differences sit in the comparison below it.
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

  // Distinguish otherwise identical choices before the reader switches schedules.
  function optionHint(i: number) {
    const option = result.plans[i];
    const ties = result.plans.map((_, j) => j).filter((j) => j !== i && result.plans[j].credits === option.credits && previews[j].days === previews[i].days);
    if (!ties.length) return '';
    const sameDays = ties.filter((j) => previews[j].when === previews[i].when);
    if (!sameDays.length) return previews[i].when.replaceAll('、週', '、');
    const included = current.filter((o) => option.offeringIds.includes(o.id));
    const alternatives = sameDays.map((j) => result.plans[j].offeringIds);
    const crossSchool = included.filter((o) => alternatives.some((ids) => !ids.includes(o.id)
      && current.some((other) => ids.includes(other.id) && other.school !== o.school
        && other.title === o.title && other.classCode === o.classCode)));
    if (crossSchool.length) {
      return crossSchool.map((o) => {
        const school = o.school === 'nycu' ? '陽明交大' : schoolShort(o.schoolName);
        return `${school} ${o.classCode || o.courseCode}`;
      }).join('、');
    }
    const distinct = included.find((o) => alternatives.every((ids) => !ids.includes(o.id)));
    if (!distinct) return previews[i].when;
    const { title, classCode } = distinct;
    return classCode && current.some((o) => o.id !== distinct.id && o.title === title) ? `班次 ${classCode}` : title;
  }

  /** How plan `a` differs from plan `b`, e.g. 多 4 學分、多 1 班、多 1 天、天數評分低 2 分. */
  function difference(a: number, b: number) {
    const [x, y] = [result.plans[a], result.plans[b]];
    const score = round(x.score - y.score);
    const parts = ([
      [x.credits - y.credits, '學分'],
      [x.offeringIds.length - y.offeringIds.length, '班'],
      [previews[a].days - previews[b].days, '天']
    ] as const).filter(([n]) => round(n)).map(([n, unit]) => `${n > 0 ? '多' : '少'} ${Math.abs(round(n))} ${unit}`);
    if (score) parts.push(`${scoreName}${score > 0 ? '高' : '低'} ${Math.abs(score)} 分`);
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

<section id={hasError ? 'previous-results' : 'plan-results'} tabindex="-1" aria-labelledby="result-heading">
  {#if stale}
    <div class="note previous">
      <p role="status">這是上次條件的課表。重新產生或還原條件後才能匯出。</p>
      <button type="button" disabled={pending} onclick={restorePrevious}>還原上次條件</button>
    </div>
  {/if}
  <div class="bar">
    <h2 id="result-heading">
      {#if plan}{stale ? '上次結果 · ' : ''}{term} 學期 · {result.plans.length} 份週課表
      {:else if result.complete}找不到符合條件的課表
      {:else}尚未找到課表，搜尋未完成{/if}
    </h2>
    <a href="#plan-settings">修改排課條件 ↑</a>
  </div>
  {#snippet conditions()}
  <p class="summary ui-tabular">
    {request.offeringIds.length} 班納入 · {request.requiredIds.length} 班必留 · {request.minCredits}–{request.maxCredits} 學分 · 跨校緩衝 {request.travelMinutes} 分鐘
    {#if request.unavailable.length} · 保留 {request.unavailable.length} 個時段{/if}
    {#if request.avoidEarly} · 避早八優先{/if}
  </p>
  {/snippet}
  {#if !plan}
    {@render conditions()}
    <p class="help">{result.complete ? '搜尋完成' : '搜尋未完成'}</p>
  {/if}
  {#if !result.complete && !result.reasons.length}
    <p class="note">已達運算上限。{plan ? '目前列出已找到的方案，仍可能有更合適的組合。' : '仍可能有符合條件的組合。'}請減少候選班次後再試。</p>
  {/if}

  {#snippet reasons()}
    <ul class="note">
      {#each result.reasons as reason}<li>{explain(reason)}</li>{/each}
    </ul>
  {/snippet}
  {#if shortage > 0}
    <p class="note"><strong>納入的課最多 {creditGuide.total} 學分，比最低 {request.minCredits} 還差 {shortage} 學分。</strong>每門只能取一班，而且還沒檢查撞課。</p>
  {:else if attainable != null}
    <p class="note"><strong>已找到 {attainable} 學分的組合，比最低 {request.minCredits} 少 {round(request.minCredits - attainable)} 學分。</strong>這不一定是最高學分。</p>
  {/if}
  <!-- Once the credits explain the result, single conflicts are examples. A conflict between required sections is not. -->
  {#if result.reasons.length && attainable == null}{@render reasons()}{/if}

  {#if !plan}
    <div class="relax">
      {#if restorePrevious}
        <button type="button" disabled={pending} onclick={restorePrevious}>還原上次條件</button>
      {/if}
      {#if result.suggestedMinCredits != null}
        {@const target = result.suggestedMinCredits}
        <button type="button" onclick={() => retryWithMinimum(target)}>最低改為 {target} 學分並重排</button>
      {/if}
      <a href="#min-credits">調整學分範圍</a>
      {#if shortage > 0}
        <a href={`/?school=nthu&term=${encodeURIComponent(term)}`}>補找清大課程</a>
        <a href={`/?school=nycu&term=${encodeURIComponent(term)}`}>補找陽明交大課程</a>
      {/if}
      <a href="#sections" onclick={showSections}>更換候選或必留班次</a>
      {#if request.unavailable.length}<a href="#blocks" onclick={showMore}>調整保留時段</a>{/if}
      {#if request.travelMinutes}<a href="#travel" onclick={showMore}>檢查跨校緩衝</a>{/if}
    </div>
    {#if result.reasons.length && attainable != null}
      <details><summary>其他限制與衝突範例</summary>{@render reasons()}</details>
    {/if}
  {:else}
    {#if !stale}
      <div class="decide">
        <p id="credit-search">
          {#if result.plans.length > 1}
            {@const top = result.plans[highest]}
            {#if skipped}
              <strong>方案 {highest + 1} 有 {top.credits} 學分，但{repeats[index] ? `跨校同名課只算一門後，沒有比方案 ${index + 1} 多` : '含跨校同名課，通常只能認列一門'}，所以先打開方案 {index + 1}。</strong>
            {:else if level}
              <strong>{levelText}。</strong>
            {:else if highest !== index}
              <strong>方案 {highest + 1} 學分最高：{top.credits} 學分 · {top.offeringIds.length} 班{top.uncertain ? ' · 時間待確認' : ''}{repeats[highest] ? '，但含跨校同名課' : ''}。</strong>比方案 {index + 1} {difference(highest, index)}。
            {:else}
              <strong>這 {result.plans.length} 份中，方案 {index + 1} 學分最高：{plan.credits} 學分。</strong>
            {/if}
          {/if}{#if exhaustive}符合條件的組合已全部列出。{:else if nextTarget != null}這些課表{result.candidates.some(({ uncertain }) => uncertain) ? '以時間已確認的優先，再' : ''}依{scoreName}挑出，可能還有學分更高的組合。<span class="sr-only">還可以搜尋超過 {result.plans[highest].credits} 學分的組合。最低學分改為 {nextTarget} 並重排。</span>{:else}目前條件下沒有學分更高的組合。{/if}
        </p>
        {#if skipped}<button type="button" onclick={() => open(highest)}>看 {result.plans[highest].credits} 學分的方案 {highest + 1}</button>{/if}
        {#if pairTarget != null}
          {@const target = pairTarget}
          <button type="button" aria-describedby="credit-search" onclick={() => retryWithMinimum(target)}>只排兩班以上（至少 {target} 學分）</button>
        {/if}
        {#if nextTarget != null}
          {@const target = nextTarget}
          <button type="button" class:primary={order === 'credits' && !skipped} aria-describedby="credit-search" onclick={() => retryWithMinimum(target)}>找超過 {result.plans[highest].credits} 學分的方案</button>
        {/if}
      </div>
    {/if}
    {#if result.plans.length > 1}
      {#snippet card(option: PlanResponse['plans'][number], i: number)}
          {@const hint = optionHint(i)}
          <button type="button" aria-pressed={i === index} onclick={() => index = i}>
            <!-- What a plan offers leads; its number only names the exported file and stays the same in any order. -->
            <span class="number">方案 {i + 1}</span>
            <span class="facts ui-tabular"><strong>{option.credits} 學分</strong>
              <span>{option.offeringIds.length} 班</span>
              {#if previews[i].days}<span>{previews[i].days} 天</span>{/if}
              {#if option.uncertain}<span>待確認</span>{/if}</span>
            {#if repeats[i]}<span class="option-priority">含跨校同名課</span>
            {:else if result.plans[0].credits < result.plans[highest].credits && (i === 0 ? firstLabel : option.credits === result.plans[highest].credits)}
              <span class="option-priority">{i === 0 ? firstLabel : '最高學分'}</span>
            {/if}
            {#if hint}<span class="option-hint" title={hint}>{hint}</span>{/if}
          </button>
      {/snippet}
      <div class="options" role="group" aria-label="切換方案">
        {#each numbered.filter(({ single }) => !single) as { option, i } (i)}{@render card(option, i)}{/each}
      </div>
      {#if apart}
        <details class="alone" bind:open={aloneOpen}>
          <summary>另外 {singles} 份只排進一班課</summary>
          <div class="options" role="group" aria-label="切換只有一班的方案">
            {#each numbered.filter(({ single }) => single) as { option, i } (i)}{@render card(option, i)}{/each}
          </div>
        </details>
      {/if}
    {/if}
    <div class="bar detail">
      <div class="title">
        <h3 id="plan-detail" tabindex="-1" aria-live="polite" aria-atomic="true">方案 {index + 1} · {plan.credits} 學分 · {chosen.length} 班{#if previews[index].days}{' · '}{plan.uncertain ? '已知 ' : ''}{previews[index].days} 天上課{/if}{plan.uncertain ? ' · 時間待確認' : ''}</h3>
      </div>
      <div class="jumps">
        {#if result.plans.length > 1}<a href="#plan-compare" onclick={() => comparing = true}>比較差異 ↓</a>{/if}
        {#if !stale}<a href="#export">{file.events.length ? `前往匯出（${file.events.length} 筆）` : '僅供試排 · 查看無法匯出的原因'} ↓</a>{/if}
      </div>
    </div>
    <CreditNotice offerings={chosen.map(({ offering }) => offering)} inPlan {showSections} />
    {#if plan.uncertain}
      <p class="note"><strong>時間待確認，仍可能衝堂。</strong>保留時段和通勤緩衝也須自行核對。{#if untimed.length}課表未列出無已知時段的{untimed.map(({ offering }) => courseName(offering)).join('、')}。{/if}</p>
    {/if}
    <div id="schedule" role="group" aria-label={`方案 ${index + 1} 每週上課時段`}>
      <Week sections={chosen} blocks={request.unavailable} />
    </div>
    <p class="muted zone">臺北時間 · 按各校節次分列</p>
    {#if chosen.some(({ candidate }) => candidate.uncertain || candidate.warnings.length)}
      <div class="note">{@render warnings(chosen)}</div>
    {/if}

    {#if stale}
      <p class="note">上次課表僅供對照，尚未套用新條件。</p>
    {:else}
    <section id="export" class="export" tabindex="-1">
      <div>
        <h3>匯出行事曆 · 方案 {index + 1}</h3>
        {#if file.events.length}
          <p>只匯出已核實的上課日期，本學期共 {file.events.length} 筆，包含已過日期（Asia/Taipei）。時間或週次待確認的部分會略過，請以校方最新公告為準。排課不會送出選課申請。</p>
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
        {:else if exportable}
          <p>只匯出已核實的上課日期。這個方案缺少可確認的日期或時間，暫時無法下載行事曆。</p>
        {:else}
          <p>{term} 尚無核實校曆，無法匯出行事曆。目前支援 115-1、115-2。</p>
        {/if}
        {#if file.partial.length}
          <p class="note"><strong>{file.events.length ? '僅部分匯出' : '未匯出'}</strong> · {file.partial.map((o) => o.title).join('、')} 有時間、週次或校曆待確認，未確定的時段不會寫入。</p>
        {/if}
        <p class="requested" role="status">{requested}</p>
      </div>
      <button type="button" class="primary" disabled={!file.events.length} onclick={save}>下載 ICS</button>
    </section>
    {/if}
    {#if result.plans.length > 1}
      <a class="skip" href={hasError ? '#previous-results' : '#plan-results'}>回到方案選擇 ↑</a>
      <details id="plan-compare" class="compare" tabindex="-1" bind:open={comparing}>
        <summary>比較這 {result.plans.length} 份的差異與班次</summary>
        <PlanOrder id="order-results" bind:value={order} avoidEarly={request.avoidEarly} help="打開這幾份中最符合的一份，沒有重新搜尋。" onchange={openPreferred} />
        <ul class="plans">
          {#each result.plans as option, i (i)}
            {@const preview = previews[i]}
            <li class:current={i === index}>
              <strong>方案 {i + 1}{i === index ? ' · 目前顯示' : ''}</strong>
              <span class="ui-tabular">{option.credits} 學分 · {option.offeringIds.length} 班 · {scoreName} {option.score} 分{option.uncertain ? ' · 待確認' : ''}</span>
              <span class="when">{preview.days ? `已知 ${preview.days} 天 · ` : ''}{preview.when}</span>
              <span class="courses">
                {#if i !== index}<strong>比方案 {index + 1}　{preview.change}</strong>{/if}
                {#each preview.lines as line}<span>{line}</span>{/each}
              </span>
              {#if i !== index}<button type="button" onclick={() => open(i)}>改看方案 {i + 1}</button>{/if}
            </li>
          {/each}
        </ul>
      </details>
    {/if}
  {/if}

  <details class="method">
    <summary>{plan ? `班次明細${otherWarnings.length ? '、資料提醒' : ''}與${scoreName}方式` : `排課運算明細${otherWarnings.length ? '與資料提醒' : ''}`}</summary>
    {#if plan}
      <h4>核對方案 {index + 1} 的 {chosen.length} 個班次</h4>
      <ul class="roster">
        {#each chosen as { offering, candidate } (offering.id)}
          <li>
            <a href={`/courses/${offering.id}`}>{offering.title}（{schoolShort(offering.schoolName)} · {sectionCode(offering)}）</a>
            {#if request.requiredIds.includes(offering.id)}<strong>必留</strong>{/if}
            {#if !candidate.slots.length}<strong>無已知時段</strong>{/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if otherWarnings.length}
      <h4>{plan ? '其他候選' : '候選'}的資料提醒（{otherWarnings.length} 班）</h4>
      {@render warnings(otherWarnings)}
    {/if}
    {#if plan}
      <h4>{scoreName}方式</h4>
      {@render conditions()}
      <p>分數看上課天數，每天扣 2 分{request.avoidEarly ? '，有早八的日子再扣 10 分' : ''}。空堂長短不計分，學分不加分，同分才比學分。</p>
      <p class="why ui-tabular">方案 {index + 1}：{deduction}。學分不加分{chosen.length === 1 ? `，最低 ${request.minCredits} 學分時單班也會列入` : ''}。</p>
      <p>方案 {index + 1}：{plan.explanations.join(' ')}</p>
    {/if}
    <p>搜尋{result.complete ? '完成' : '未完成'}，共檢查 {result.examined.toLocaleString('zh-TW')} 個搜尋節點，包含起始條件與尚未排完的組合。</p>
  </details>
</section>

<style>
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .previous { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; justify-content: space-between; }
  .previous p { margin: 0; }
  #plan-results, #previous-results { margin-block-start: var(--space-6); }
  .summary { color: var(--ink-2); font-weight: 600; }
  .options { display: flex; flex-wrap: wrap; gap: var(--space-1); }
  .options button { flex: 1 1 3.35rem; min-inline-size: min(100%, 3.35rem); grid-template-columns: minmax(0, 1fr); max-inline-size: 12rem; display: grid; align-content: start; justify-items: center; padding: var(--space-1) 0; font-size: var(--t-base); line-height: 1.4; }
  .option-priority, .option-hint { max-inline-size: 100%; font-size: var(--t-xs); text-wrap: balance; }
  .options button[aria-pressed='true'] { background: var(--brand); color: var(--on-brand); }
  .facts { display: flex; flex-wrap: wrap; justify-content: center; column-gap: var(--space-2); color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
  .facts { order: -1; }
  .facts strong { color: var(--brand-ink); font-size: var(--t-md); }
  .number { font-size: var(--t-xs); font-weight: 500; color: var(--ink-2); }
  [aria-pressed='true'] :is(.facts, .facts strong, .number) { color: inherit; }
  .decide { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-4); margin-block: var(--space-2) var(--space-3); font-size: var(--t-base); }
  .decide p { flex: 0 1 auto; }
  .decide button { inline-size: auto; }
  .zone { margin-block-start: var(--space-1); }
  .title { flex: 1 1 18rem; min-inline-size: 0; }
  .alone { margin-block-start: 0; }
  .alone > summary { inline-size: fit-content; padding-block: var(--space-2); color: var(--brand-ink); font-size: var(--t-sm); }
  .detail { row-gap: 0; margin-block-start: var(--space-2); }
  h4 { margin: var(--space-3) 0 0; font-size: var(--t-base); }
  .roster { margin-block: 0; }
  .roster a { display: inline-flex; align-items: center; min-block-size: var(--target-min); }
  .roster strong { color: var(--brand-ink); font-size: var(--t-sm); }
  .roster li { border-block-start: 1px solid var(--line); }
  .plans { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--space-2); padding: 0; list-style: none; }
  .plans li { display: flex; flex-direction: column; padding: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-card); font-size: var(--t-sm); color: var(--ink-2); }
  .plans li.current { border-color: var(--brand); background: var(--brand-wash); }
  .plans li > strong { color: var(--ink); font-size: var(--t-md); }
  .plans button { margin-block-start: auto; }
  .courses { display: grid; gap: var(--space-1); margin-block: var(--space-2); padding-block-start: var(--space-2); border-block-start: 1px solid var(--line); font-weight: 600; color: var(--ink); }
  .courses strong { color: var(--brand-ink); }
  h3 { font-size: var(--t-lg); }
  .bar { margin-block-end: var(--space-2); }
  .bar a, .relax a { display: inline-flex; align-items: center; min-height: var(--target-min); font-weight: 500; }
  .relax { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); }
  .export { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; justify-content: space-between; padding: var(--space-4); margin-block-start: var(--space-4); border-radius: var(--radius-card); background: var(--panel); border: 1px solid var(--line); }
  .export div { flex: 1 1 18rem; }
  .requested { font-weight: 600; }
  .warnings, ul.note { list-style-position: inside; padding-inline-start: var(--space-3); }
  .warnings { margin: 0; padding-inline-start: 0; }
  details { margin-block-start: var(--space-2); }
  details > ul { margin-block: 0 var(--space-3); padding-inline-start: var(--space-5); }
  summary { padding-block: var(--space-3); min-height: var(--target-min); cursor: pointer; font-weight: 500; }
</style>
