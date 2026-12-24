<script lang="ts" module>
  import type { Offering, PlanResponse } from '@unicourse/api-client';

  /** A display preference only. It is never sent to the solver. */
  export type Order = 'rank' | 'credits';

  type Plan = PlanResponse['plans'][number];

  /** Course names taken at two schools in one plan. Most degrees count such a pair once (see credit-notice.svelte). */
  export function repeatedCredits(plan: Plan, offerings: Offering[]) {
    const byTitle = new Map<string, Offering[]>();
    for (const offering of offerings) {
      const title = offering.title.trim();
      if (title && plan.offeringIds.includes(offering.id)) byTitle.set(title, [...(byTitle.get(title) ?? []), offering]);
    }
    let repeated = 0;
    for (const same of byTitle.values()) {
      // Different courses may share a name at one school (專題研究): those all count, and only the other school's repeat them.
      const bySchool = new Map<string, number>();
      for (const { school, credits } of same) bySchool.set(school, (bySchool.get(school) ?? 0) + (credits ?? 0));
      const totals = [...bySchool.values()];
      if (totals.length > 1) repeated += totals.reduce((sum, n) => sum + n, 0) - Math.max(...totals);
    }
    return Math.round(repeated * 100) / 100;
  }

  /** Solver indices, best first for this preference. The first one opens; cards and exports stay in number order. */
  export function arrange(plans: PlanResponse['plans'], order: Order, offerings: Offering[]) {
    const ranked = plans.map((_, index) => index);
    if (order !== 'credits') return ranked;
    // The same course at two schools does not make a plan fuller, so it never leads on those credits.
    const twice = plans.map((plan) => repeatedCredits(plan, offerings));
    const distinct = (i: number) => Math.round((plans[i].credits - twice[i]) * 100);
    return ranked.sort((a, b) => distinct(b) - distinct(a) || twice[a] - twice[b] || a - b);
  }
</script>

<script lang="ts">
  let { id, value = $bindable(), avoidEarly, help, onchange }: { id: string; value: Order; avoidEarly: boolean; help: string; onchange?: () => void } = $props();
</script>

<div class="order" role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`}>
  <span class="title" id={`${id}-label`}>先看哪種方案</span>
  <p class="help" id={`${id}-help`}>{help}</p>
  <div class="options">
    <label class="tick"><input type="radio" name={id} value="credits" bind:group={value} {onchange} />
      <span>高學分優先 <small>跨校同名算一門</small></span></label>
    <label class="tick"><input type="radio" name={id} value="rank" bind:group={value} {onchange} />
      <span>{avoidEarly ? '少早八、少天數' : '上課天數少'} <small>{avoidEarly ? '早八和天數越少越前面' : '天數越少越前面'}</small></span></label>
  </div>
</div>

<style>
  .order { margin-block: var(--space-2) var(--space-3); }
  .title { font-weight: 600; }
  .options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr)); gap: var(--space-2); margin-block-start: var(--space-1); }
  label { padding: var(--space-1) var(--space-2); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); }
  label:hover { border-color: var(--brand-ring); }
  label:has(:checked) { border-color: var(--brand); background: var(--brand-wash); box-shadow: inset 0 0 0 1px var(--brand); }
  small { display: block; color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
  input { flex: none; inline-size: 1.25rem; min-block-size: 0; block-size: 1.25rem; margin: 0; padding: 0; accent-color: var(--brand); cursor: pointer; }
  .help { margin-block: 0 var(--space-2); font-size: var(--t-sm); }
</style>
