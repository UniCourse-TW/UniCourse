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
  let { id, value = $bindable(), help }: { id: string; value: Order; help: string } = $props();
</script>

<div class="order">
  <div class="row" role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`}>
    <span id={`${id}-label`}>方案顯示順序</span>
    <div class="choices">
      <label class="tick"><input type="radio" name={id} value="rank" bind:group={value} />依原排序</label>
      <label class="tick"><input type="radio" name={id} value="credits" bind:group={value} />先看高學分</label>
    </div>
  </div>
  <p class="help" id={`${id}-help`}>{help}</p>
</div>

<style>
  .order { margin-block: var(--space-2); }
  .row, .choices { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-4); }
  .row > span { font-weight: 600; }
  input { flex: none; inline-size: 1.25rem; min-block-size: 0; block-size: 1.25rem; margin: 0; padding: 0; accent-color: var(--brand); cursor: pointer; }
  .help { font-size: var(--t-sm); }
</style>
