<script lang="ts">
  import type { Offering } from '@unicourse/api-client';

  let { offerings, inPlan = false, showSections }: { offerings: Offering[]; inPlan?: boolean; showSections?: () => void } = $props();

  // Match titles only for this reminder. Sections and credits keep their original identities.
  let titles = $derived.by(() => {
    const schools = new Map<string, string>();
    const shared = new Set<string>();
    for (const { title, school } of offerings) {
      const name = title.trim();
      if (!name) continue;
      if (schools.has(name) && schools.get(name) !== school) shared.add(name);
      schools.set(name, school);
    }
    return [...shared].map((name) => `「${name}」`).join('、');
  });
</script>

<div aria-live="polite">
  {#if titles}
    <p class="note"><strong>{titles}跨校同名。</strong>{inPlan ? '本方案已將兩校學分分開加總。' : '若同時排入，兩校學分會分開加總。'}請核對能否都認列，或{#if inPlan}<a href="#sections" onclick={showSections}>回候選班次</a>{/if}取消納入其中一門。</p>
  {/if}
</div>

<style>
  .note { font-size: var(--t-sm); }
</style>
