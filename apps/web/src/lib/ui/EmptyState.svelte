<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title?: string;
    description?: string;
    action?: Snippet;
    tone?: 'neutral' | 'error';
    /** Render the title as a heading of this level, so heading navigation finds the state. */
    level?: 2 | 3;
  }

  let { title = '目前沒有資料', description, action, tone = 'neutral', level }: Props = $props();
</script>

<div class="state" class:error={tone === 'error'}>
  <div role={tone === 'error' ? 'alert' : undefined}>
    {#if level}<svelte:element this={`h${level}`} class="title">{title}</svelte:element>{:else}<p class="title">{title}</p>{/if}
    {#if description}<p class="description">{description}</p>{/if}
  </div>
  {#if action}<div class="action">{@render action()}</div>{/if}
</div>

<style>
  .state {
    padding: var(--space-8) var(--space-4);
    border: 1px solid var(--line);
    border-radius: var(--radius-panel);
    color: var(--ink);
    background: var(--panel);
    font: var(--t-base) / var(--leading-body) var(--font-sans);
    text-align: center;
    overflow-wrap: anywhere;
  }
  .error { background: color-mix(in srgb, var(--down) var(--status-tint), var(--panel-raised)); }
  .error .title { color: color-mix(in srgb, var(--down) 80%, var(--ink)); }
  p, .title { max-inline-size: 52em; margin: 0 auto; }
  .title { color: var(--ink-2); font-size: 1rem; font-weight: 600; line-height: inherit; }
  .description { margin-block-start: var(--space-1); color: var(--muted); font-size: 0.8125rem; }
  .action { margin-block-start: var(--space-2); }
</style>
