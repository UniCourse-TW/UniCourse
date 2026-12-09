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
  }

  let { id, label, size = 'regular' }: Props = $props();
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
    shortlistUi.notify(adding
      ? { text: `已加入候選（共 ${count(result)} 班）`, tone: 'done', link: { href: compareHref, label: '看候選與比較' } }
      : { text: `已移出候選（共 ${count(result)} 班）`, tone: 'done', undo: { label: '復原', run: undo } });
  }

  async function undo() {
    shortlistUi.dismiss();
    optimistic = true;
    const result = await postShortlist('add', id);
    optimistic = null;
    if (!result.ok) shortlistUi.notify({ text: result.message, tone: 'error' });
    else shortlistUi.notify({ text: `已放回候選（共 ${count(result)} 班）`, tone: 'done' });
  }

  /** With JavaScript the form never navigates; without it, it posts and returns here. */
  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!busy) void run(!shown);
  }
</script>

<form method="POST" action={shown ? '/shortlist?/remove' : '/shortlist?/add'} class="shortlist-toggle {size}" onsubmit={submit}>
  <input type="hidden" name="id" value={id} />
  <input type="hidden" name="returnTo" value={here} />
  <button class:on={shown} aria-busy={busy}
    aria-label={shown ? `已加入候選，按此移出：${label}` : `加入候選：${label}`}>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill={shown ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
      <path d="M6.5 3.75h11a.75.75 0 0 1 .75.75v15.6l-6.25-4.2-6.25 4.2V4.5a.75.75 0 0 1 .75-.75Z" />
      {#if !shown}<path d="M12 7.5v6M9 10.5h6" stroke-linecap="round" />{/if}
    </svg>
    <span>{shown ? '已加入' : size === 'compact' ? '加入' : '加入候選'}</span>
  </button>
</form>

<style>
  .shortlist-toggle { display: inline-flex; margin: 0; }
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
  svg { flex: none; }
  /* In rows and cards the button is quieter (no frame) until saved, so the course title stays first. */
  .compact button { padding-inline: var(--space-2); border-color: transparent; background: transparent; font-size: var(--t-sm); }
  .compact button:hover { border-color: var(--brand-ring); background: var(--brand-wash); }
  .compact button.on { border-color: transparent; background: var(--brand-wash); }
</style>
