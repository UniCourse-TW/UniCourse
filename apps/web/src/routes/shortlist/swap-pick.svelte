<script lang="ts">
  import { onMount } from 'svelte';
  import type { Offering } from '@unicourse/api-client';
  import { offeringLabel } from '$lib/shortlist-format';

  /**
   * Opens in the row of a section ticked while the comparison is already full, so one of the ticked sections
   * can give up its place right there. It takes focus on opening; the page returns focus to the row's checkbox.
   */
  interface Props {
    offering: Offering;
    picked: Offering[];
    onswap: (id: string) => void;
    oncancel: () => void;
  }
  let { offering, picked, onswap, oncancel }: Props = $props();
  let panel: HTMLElement;
  // The group itself, not its first button: a second Space press must not swap anything.
  onMount(() => panel.focus());
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape is a shortcut for the cancel button.) -->
<div class="swap" role="group" aria-labelledby={`swap-${offering.id}`} tabindex="-1" bind:this={panel}
  onkeydown={(event) => { if (event.key === 'Escape') { event.preventDefault(); oncancel(); } }}>
  <p id={`swap-${offering.id}`}><strong>已選滿 {picked.length} 班</strong>，要用〈{offering.title}〉換掉哪一班？</p>
  <ul>
    {#each picked as other (other.id)}
      {@const label = offeringLabel(other)}
      {@const ambiguous = picked.some((item) => item.id !== other.id && item.courseCode === other.courseCode && offeringLabel(item) === label)}
      <li><button type="button" onclick={() => onswap(other.id)}><span class="sr-only">換掉 </span><span>{label} <span class="code">{other.courseCode}{ambiguous ? ` · ID ${other.id}` : ''}</span></span></button></li>
    {/each}
  </ul>
  <button type="button" class="cancel" onclick={oncancel}>取消，維持原本 {picked.length} 班</button>
</div>

<style>
  .swap { display: grid; gap: var(--space-2); margin: var(--space-2) 0 0 var(--space-2); padding: var(--space-3); border: 1px solid color-mix(in srgb, var(--brand) 45%, var(--line)); border-radius: var(--radius-card); background: var(--brand-wash); font-size: var(--t-base); }
  p { margin: 0; color: var(--ink-2); }
  strong { color: var(--ink); }
  ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
  button { display: inline-flex; align-items: center; min-block-size: var(--target-min); padding: var(--space-1) var(--space-3); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--brand-ink); font: inherit; font-weight: 500; text-align: start; overflow-wrap: anywhere; cursor: pointer; }
  li button { inline-size: 100%; block-size: 100%; }
  button:hover { border-color: var(--brand-ring); }
  .cancel { justify-self: start; border-color: transparent; background: none; color: var(--ink-2); text-decoration: underline; text-underline-offset: 0.2em; }
  .swap:focus-visible, button:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .code { font-family: var(--font-mono); font-size: var(--t-sm); font-weight: 450; }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
