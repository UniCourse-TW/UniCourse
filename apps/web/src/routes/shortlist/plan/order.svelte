<script lang="ts" module>
  import type { PlanResponse } from '@unicourse/api-client';

  /** A display preference only. It is never sent to the solver. */
  export type Order = 'rank' | 'credits';

  /** Solver indices in display order. Plan numbers and exports keep using these indices. */
  export function arrange(plans: PlanResponse['plans'], order: Order) {
    const ranked = plans.map((_, index) => index);
    return order === 'credits' ? ranked.sort((a, b) => plans[b].credits - plans[a].credits || a - b) : ranked;
  }
</script>

<script lang="ts">
  let { id, value = $bindable(), avoidEarly, help, lead = false }: { id: string; value: Order; avoidEarly: boolean; help: string; lead?: boolean } = $props();
</script>

<div class="order" class:lead role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`}>
  <span class="title" id={`${id}-label`}>先看哪種方案</span>
  <div class="options">
    <label class="tick"><input type="radio" name={id} value="rank" bind:group={value} />
      <span>{avoidEarly ? '少早八、少天數' : '上課天數少'} <small>沿用原本評分</small></span></label>
    <label class="tick"><input type="radio" name={id} value="credits" bind:group={value} />
      <span>高學分優先 <small>僅重排已有方案</small></span></label>
  </div>
  <p class="help" id={`${id}-help`}>{help}</p>
</div>

<style>
  .order { margin-block: var(--space-2) var(--space-3); }
  .title { font-weight: 600; }
  /* Before searching this is the main choice, so it leads the settings. */
  .lead { margin-block: var(--space-2) var(--space-4); padding: var(--space-3); border: 1px solid var(--brand-ring); border-radius: var(--radius-card); background: var(--panel-raised); }
  .lead .title { font-size: var(--t-lg); font-weight: 700; }
  .lead label { padding-block: var(--space-2); font-size: var(--t-md); }
  .options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr)); gap: var(--space-2); margin-block-start: var(--space-1); }
  label { padding: var(--space-1) var(--space-2); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); }
  label:hover { border-color: var(--brand-ring); }
  label:has(:checked) { border-color: var(--brand); background: var(--brand-wash); box-shadow: inset 0 0 0 1px var(--brand); }
  small { display: block; color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
  input { flex: none; inline-size: 1.25rem; min-block-size: 0; block-size: 1.25rem; margin: 0; padding: 0; accent-color: var(--brand); cursor: pointer; }
  .help { font-size: var(--t-sm); }
</style>
