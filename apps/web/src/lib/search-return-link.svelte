<script lang="ts">
  import { onMount } from 'svelte';
  import { lastSearch, requestRestore, searchLabel, type LastSearch } from './search-return';

  /** Shown only after hydration, when this tab has a search to return to. */
  let last = $state<LastSearch | null>(null);
  onMount(() => { last = lastSearch(); });
</script>

{#if last}
  <a class="return" href={last.href} data-sveltekit-noscroll onclick={requestRestore}>
    <span aria-hidden="true">←</span> 回到搜尋結果<span class="what">：{searchLabel(last)}</span>
  </a>
{/if}

<style>
  .return { display: inline-flex; align-items: center; gap: var(--space-1); min-block-size: var(--target-min); max-inline-size: 100%; color: var(--brand-ink); font-size: var(--t-base); font-weight: 650; text-decoration: none; overflow-wrap: anywhere; }
  .return:hover { text-decoration: underline; }
  .what { color: var(--ink-2); font-weight: 450; }
</style>
