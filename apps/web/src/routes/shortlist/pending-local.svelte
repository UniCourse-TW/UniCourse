<script lang="ts">
  import { page } from '$app/state';
  import { tick } from 'svelte';
  import { enhance } from '$app/forms';
  import { invalidate } from '$app/navigation';
  import type { SubmitFunction } from '@sveltejs/kit';
  import type { Offering } from '@unicourse/api-client';
  import { messageOf, shortlistUi } from '$lib/shortlist-ui.svelte';

  /**
   * The list this browser kept before signing in. It can be someone else's on a shared computer, so the panel
   * names the sections (public catalog data only, no account) before they are merged or thrown away.
   */
  interface Props {
    account: string;
    ids: string[];
    /** What the IDs are, as far as the catalog knows them; `null` when it could not be read. */
    sections: Pick<Offering, 'id' | 'title' | 'schoolName' | 'term' | 'classCode'>[] | null;
    enhanced: boolean;
    /** Sections ticked by the URL, carried through plain links and posts (JavaScript keeps them itself). */
    compared?: string[] | null;
    /** The panel is gone, so the page decides where keyboard focus goes. */
    ondone: () => void;
  }
  let { account, ids, sections, enhanced, compared, ondone }: Props = $props();

  const SHOWN = 3;
  type LocalAction = 'import' | 'discard';
  let pending = $state<LocalAction | null>(null);
  let confirming = $state<HTMLDetailsElement>();
  let unknown = $derived(sections ? ids.length - sections.length : 0);
  let kept = $derived(!enhanced && compared ? `pick=${compared.join('.')}` : '');
  let query = $derived(kept && `&${kept}`);

  function close() {
    if (!confirming || pending) return;
    confirming.open = false;
    confirming.querySelector('summary')?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !confirming?.open) return;
    event.preventDefault();
    close();
  }

  function manage(action: LocalAction): SubmitFunction {
    return ({ cancel, submitter }) => {
      if (pending) return cancel();
      pending = action;
      return async ({ result, update }) => {
        let done = false;
        try {
          if (result.type === 'error') {
            shortlistUi.notify({ text: '無法確認處理結果，請重新整理清單後再試。', tone: 'error' });
            return;
          }
          // A partial import also changes both lists. Keep both actions locked through the refresh.
          if (result.type !== 'redirect') await invalidate('app:shortlist');
          await update({ reset: false, invalidateAll: false });
          if (result.type === 'failure') {
            shortlistUi.notify({ text: messageOf(result), tone: 'error' });
          } else if (result.type === 'success') {
            done = true;
            const text = action === 'import'
              ? `已把 ${result.data?.added ?? 0} 班存到帳號`
              : '已清除這個瀏覽器的清單，帳號清單未變更';
            shortlistUi.notify({ text, tone: 'done' });
          }
        } catch {
          shortlistUi.notify({ text: '無法更新清單，請重新整理後確認。', tone: 'error' });
        } finally {
          pending = null;
          await tick();
          // Disabling the pressed button (or removing the panel) drops focus; leave it alone if it moved on.
          const lost = !document.activeElement || document.activeElement === document.body || document.activeElement === submitter;
          if (!confirming?.isConnected) { if (lost) ondone(); }
          else if (done && lost) close();
          else if (lost) submitter?.focus();
        }
      };
    };
  }
</script>

{#snippet names(list: NonNullable<Props['sections']>)}
  <ul>
    {#each list as section (section.id)}
      <li><strong>{section.title}</strong> <span class="where">{section.schoolName}・{section.term}{#if section.classCode}・班次 {section.classCode}{/if}</span></li>
    {/each}
  </ul>
{/snippet}

<section class="pending" aria-label="尚未存到帳號的候選">
  <p><strong>這個瀏覽器還有 {ids.length} 班</strong>是登入前加入的，還沒存到帳號。</p>
  {#if sections}
    <div class="summary">
      {@render names(sections.slice(0, SHOWN))}
      {#if sections.length > SHOWN}
        <details><summary>其餘 {sections.length - SHOWN} 班</summary>{@render names(sections.slice(SHOWN))}</details>
      {/if}
      {#if unknown > 0}<p>{sections.length ? '另有' : '有'} {unknown} 班找不到資料，無法存到帳號，仍會留在這個瀏覽器。</p>{/if}
    </div>
  {:else}
    <p>暫時讀不到課名，班次仍保留在這個瀏覽器。<a href={page.url.pathname + page.url.search} data-sveltekit-reload>重新讀取班次</a></p>
  {/if}
  <div class="actions">
    {#if sections?.length}
      <form method="POST" action={`?/import${query}`} use:enhance={manage('import')}>
        <input type="hidden" name="account" value={account} />
        <input type="hidden" name="ids" value={sections.map(({ id }) => id).join('.')} />
        <button class="button primary" disabled={pending !== null} aria-busy={pending === 'import'}>{pending === 'import' ? '存入中…' : `把 ${sections.length} 班存到帳號`}</button>
      </form>
    {/if}
    <!-- A disclosure, so the second step also exists without JavaScript. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape is a shortcut for the cancel button.) -->
    <details class="discard" bind:this={confirming} {onkeydown}>
      <summary class="button">不用了，清除這個瀏覽器的清單</summary>
      <form method="POST" action={`?/discard${query}`} use:enhance={manage('discard')}>
        <!-- Only the sections named here are cleared, not ones added since in another tab. -->
        <input type="hidden" name="ids" value={ids.join('.')} />
        <p id="discard-note"><strong>確定清除這 {ids.length} 班？</strong>清除後無法復原，帳號清單不會變更。</p>
        {#if enhanced}<button type="button" class="button" disabled={pending !== null} onclick={close}>取消</button>
        {:else}<a class="button" href={`/shortlist${kept && `?${kept}`}`}>取消</a>{/if}
        <button class="button danger" disabled={pending !== null} aria-busy={pending === 'discard'} aria-describedby="discard-note">{pending === 'discard' ? '清除中…' : `確定清除 ${ids.length} 班`}</button>
      </form>
    </details>
  </div>
</section>

<style>
  .pending { display: grid; gap: var(--space-2); padding: var(--space-3) var(--space-4); border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--line)); border-radius: var(--radius-panel); background: var(--warn-wash); color: var(--ink-2); font-size: var(--t-base); }
  p, ul { margin: 0; }
  ul { padding-inline-start: 1.25rem; }
  strong { color: var(--ink); }
  .where { display: inline-block; font-size: var(--t-sm); }
  .summary summary { inline-size: fit-content; min-block-size: var(--target-min); align-content: center; color: var(--brand-ink); font-weight: 650; cursor: pointer; }
  summary:focus-visible, .button:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .actions, .discard form { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .actions form { margin: 0; }
  .discard { max-inline-size: 100%; }
  .discard[open] { flex: 1 0 100%; }
  .discard summary { inline-size: fit-content; max-inline-size: 100%; list-style: none; }
  .discard summary::-webkit-details-marker { display: none; }
  .discard summary::after { content: '▾'; }
  .discard[open] summary::after { content: '▴'; }
  .discard form { margin-block-start: var(--space-2); padding: var(--space-3); border: 1px solid color-mix(in srgb, var(--down) 45%, var(--line)); border-radius: var(--radius-card); background: var(--panel-raised); }
  .discard p { flex: 1 0 100%; }
  .button { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-1); box-sizing: border-box; min-block-size: var(--target-min); padding-inline: var(--space-3); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--brand-ink); font: inherit; font-weight: 650; text-decoration: none; cursor: pointer; }
  .button:hover { border-color: var(--brand-ring); }
  .button.primary { border-color: var(--brand); background: var(--brand); color: var(--on-brand); }
  .button.danger { border-color: var(--down); background: var(--down); color: var(--on-brand); }
  .button:disabled { border-color: var(--line); background: var(--chip); color: var(--muted); cursor: not-allowed; }
  @media (max-width: 40rem) {
    .pending { padding: var(--space-2) var(--space-3); }
  }
</style>
