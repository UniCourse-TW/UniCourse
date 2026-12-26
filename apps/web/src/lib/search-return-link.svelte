<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { recentSearch } from './offline-cache';
  import { rememberSearch, lastSearch, requestRestore, searchLabel, type LastSearch } from './search-return';

  interface Props {
    /** Shown instead when this tab has no search to return to (e.g. opened from a shared link). */
    fallback?: { href: string; label: string };
  }
  let { fallback }: Props = $props();

  /** Shown only after hydration, when this tab has a search to return to. */
  let last = $state<LastSearch | null>(null);
  let recent = $state<LastSearch | null>(null);
  onMount(() => {
    last = lastSearch();
    const list = page.data.shortlist;
    if (!last && page.url.pathname === '/shortlist' && list?.source === 'local' && list.ids.length) {
      recent = recentSearch(list.ids);
    }
  });
</script>

{#if last}
  <a class="return" href={last.href} data-sveltekit-noscroll onclick={requestRestore}>
    <span aria-hidden="true">←</span> 回到搜尋結果<span class="what">：{searchLabel(last)}</span>
  </a>
{:else if recent}
  <a class="return" href={recent.href} onclick={() => {
    if (recent) { rememberSearch(recent); requestRestore(); }
  }}>接續這個瀏覽器上次查到候選的搜尋</a>
{:else if fallback}
  <!-- No search to return to: a quiet secondary link, not a heading-weight one competing with the title. -->
  <a class="return fallback" href={fallback.href}>
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.75" /><path d="m15 15 4 4" /></svg>
    {fallback.label}
  </a>
{/if}

<style>
  .return { display: inline-flex; align-items: center; gap: var(--space-1); min-block-size: var(--target-min); max-inline-size: 100%; color: var(--brand-ink); font-size: var(--t-base); font-weight: 500; text-decoration: none; overflow-wrap: anywhere; }
  .return:hover { text-decoration: underline; }
  .return svg { flex: none; inline-size: 1em; block-size: 1em; }
  .what { min-inline-size: 0; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--ink-2); font-weight: 450; }
  .return.fallback { color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
</style>
