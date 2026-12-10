<script lang="ts">
  import type { Snippet } from 'svelte';
  import EmptyState from './EmptyState.svelte';

  interface Props {
    title?: string;
    description?: string;
    retryHref?: string;
    action?: Snippet;
    level?: 2 | 3;
  }

  let { title = '資料暫時無法取得', description, retryHref, action, level }: Props = $props();
</script>

{#snippet retry()}
  {#if retryHref}<a href={retryHref} data-sveltekit-reload>再試一次</a>{/if}
{/snippet}

<EmptyState {title} {description} {level} tone="error" action={action ?? (retryHref ? retry : undefined)} />

<style>
  /* Retry is the one recovery action, so it is a full-size button, not a small text link. */
  a {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: var(--target-min);
    min-block-size: var(--target-min);
    padding-inline: var(--space-4);
    border: 1px solid var(--brand);
    border-radius: var(--radius-control);
    background: var(--brand);
    color: var(--on-brand);
    font-weight: 650;
    text-decoration: none;
    touch-action: manipulation;
  }
  a:hover { border-color: var(--brand-ink); background: var(--brand-ink); }
  a:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
</style>
