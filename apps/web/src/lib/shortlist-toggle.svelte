<script lang="ts">
  import { page } from '$app/state';
  import { postShortlist, shortlistUi } from './shortlist-ui.svelte';

  interface Props {
    /** Offering ID. */
    id: string;
    /** What the button saves, for its accessible name (課名 · 學期 · 班次). */
    label: string;
    /** `compact` fits a table cell or card corner. */
    size?: 'regular' | 'compact';
    /** The page's main action (course page): filled until saved. */
    primary?: boolean;
    /** On the shortlist itself everything is saved, so the button only says「移出」. */
    removeOnly?: boolean;
    /** Called after a successful removal, e.g. to move focus when the row disappears. */
    onremoved?: () => void;
  }

  let { id, label, size = 'regular', primary = false, removeOnly = false, onremoved }: Props = $props();
  let saved = $derived(Boolean(page.data.shortlist?.ids.includes(id)));
  /** The state shown while a request is in flight. */
  let optimistic = $state<boolean | null>(null);
  let shown = $derived(optimistic ?? saved);
  let busy = $state(false);
  let here = $derived(page.url.pathname + page.url.search);
  const compareHref = '/shortlist';

  function count(result: { count: number }) {
    return result.count >= 0 ? result.count : (page.data.shortlist?.ids.length ?? 0);
  }

  async function run(adding: boolean) {
    optimistic = adding;
    busy = true;
    const result = await postShortlist(adding ? 'add' : 'remove', id);
    optimistic = null;
    busy = false;
    if (!result.ok) return shortlistUi.notify({ text: result.message, tone: 'error' });
    if (!adding) onremoved?.();
    shortlistUi.notify(adding
      ? { text: `已加入候選（共 ${count(result)} 班）`, tone: 'done', link: page.url.pathname.startsWith('/shortlist') ? undefined : { href: compareHref, label: '看候選與比較' } }
      : { text: `已移出候選（共 ${count(result)} 班）`, tone: 'done', undo: { label: '復原', run: undo } });
  }

  async function undo() {
    shortlistUi.dismiss();
    busy = true;
    optimistic = true;
    const result = await postShortlist('add', id);
    optimistic = null;
    busy = false;
    if (!result.ok) shortlistUi.notify({ text: result.message, tone: 'error' });
    else shortlistUi.notify({ text: `已放回候選（共 ${count(result)} 班）`, tone: 'done' });
  }

  /** With JavaScript the form never navigates; without it, it posts and returns here. */
  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!busy) void run(!shown);
  }
</script>

<form method="POST" action={shown ? '/shortlist?/remove' : '/shortlist?/add'} class="shortlist-toggle {size}" class:primary class:remove-only={removeOnly} onsubmit={submit}>
  <!-- Full size: the saved state is a status beside a plain 「移出候選」 button, so the button says only what it does. -->
  {#if size === 'regular' && !removeOnly && saved && !busy}<span class="status"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>已在候選清單</span>{/if}
  <input type="hidden" name="id" value={id} />
  <input type="hidden" name="returnTo" value={here} />
  <button class:on={shown} aria-busy={busy}
    aria-disabled={busy || undefined}
    aria-label={busy ? `${optimistic ? '加入中' : '移出中'}：${label}` : shown ? removeOnly || size === 'regular' ? `移出候選：${label}` : `已加入 移出候選：${label}` : `加入候選：${label}`}>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill={shown ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
      <path d="M6.5 3.75h11a.75.75 0 0 1 .75.75v15.6l-6.25-4.2-6.25 4.2V4.5a.75.75 0 0 1 .75-.75Z" />
      {#if !shown}<path d="M12 7.5v6M9 10.5h6" stroke-linecap="round" />{/if}
    </svg>
    {#if busy}
      <!-- Not 「已加入」 until the server has answered. -->
      <span>{optimistic ? '加入中…' : '移出中…'}</span>
    {:else if shown && removeOnly}
      <span>移出</span>
    {:else if shown && size === 'regular'}
      <span>移出候選</span>
    {:else if shown}
      <!-- Saved: say so, and say what pressing it does. -->
      <span>已加入</span><span class="verb" aria-hidden="true">移出</span>
    {:else}
      <span>{size === 'compact' ? '加入' : '加入候選'}</span>
    {/if}
  </button>
</form>

<style>
  .shortlist-toggle { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); margin: 0; }
  .status { display: inline-flex; align-items: center; gap: var(--space-1); color: var(--up); font-size: var(--t-base); font-weight: 650; white-space: nowrap; }
  button {
    position: relative; display: inline-flex; align-items: center; justify-content: center; gap: var(--space-1);
    min-block-size: var(--target-min); min-inline-size: var(--target-min); padding-inline: var(--space-3);
    border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised);
    color: var(--brand-ink); font: inherit; font-weight: 650; white-space: nowrap; cursor: pointer; touch-action: manipulation;
  }
  button:hover { border-color: var(--brand-ring); background: var(--brand-wash); }
  button.on { border-color: color-mix(in srgb, var(--brand) 45%, var(--control-line)); background: var(--brand-wash); }
  button:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  button[aria-busy='true'] { cursor: progress; opacity: 0.75; }
  /* Icons follow the text size (large-text settings scale them too). */
  svg { flex: none; inline-size: 1.15em; block-size: 1.15em; }
  .primary button:not(.on) { border-color: var(--brand); background: var(--brand); color: var(--on-brand); }
  .primary button:not(.on):hover { border-color: var(--brand-ink); background: var(--brand-ink); }
  .verb { display: inline-flex; align-items: center; gap: var(--space-1); color: var(--ink-2); font-weight: 600; text-decoration: underline; text-underline-offset: 0.2em; }
  .verb::before { content: ''; inline-size: 1px; block-size: 1em; background: var(--control-line); }
  /* In rows and cards: a light frame, so it reads as the row's action without outweighing the title. */
  .compact button { padding-inline: var(--space-2); border-color: color-mix(in srgb, var(--brand) 30%, var(--line)); background: transparent; font-size: var(--t-sm); }
  .compact button:hover { border-color: var(--brand-ring); background: var(--brand-wash); }
  .compact button.on { border-color: color-mix(in srgb, var(--brand) 30%, var(--line)); background: var(--brand-wash); }
  /* Saved on a course page: the green status says so; 「移出候選」 is a plain secondary button. */
  .regular button.on { border-color: var(--control-line); background: var(--panel-raised); color: var(--ink-2); font-weight: 600; }
  .regular button.on:hover { background: var(--hover-row); color: var(--ink); }
  /* On the shortlist removing is secondary to ticking for comparison: a quiet outline, no fill. */
  .remove-only button.on { border-color: var(--line); background: transparent; color: var(--ink-2); font-weight: 600; }
  .remove-only button.on:hover { border-color: var(--control-line); background: var(--hover-row); color: var(--ink); }
</style>
