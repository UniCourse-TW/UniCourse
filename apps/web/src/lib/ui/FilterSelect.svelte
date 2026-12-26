<script lang="ts">
  import type { FilterOption } from './types';

  interface Props {
    name: string;
    form?: string;
    label: string;
    options: readonly FilterOption[];
    value?: string | null;
    allLabel?: string | null;
    disabled?: boolean;
    onchange?: (event: Event & { currentTarget: HTMLSelectElement }) => void;
    /** ID of a note on how the menu applies (e.g. 「選了就更新」). */
    describedby?: string;
  }

  let { name, form, label, options, value, allLabel = '全部', disabled = false, onchange, describedby }: Props = $props();
  const id = $props.id();
  // Closed native selects fire a change for every arrow press. Commit the final
  // choice on Enter or focus departure, leaving pointer and native popup changes immediate.
  let navigating = false;
  let original = '';
  function finish(event: Event & { currentTarget: HTMLSelectElement }) {
    if (!navigating) return;
    navigating = false;
    if (event.currentTarget.value !== original) onchange?.(event);
  }
  function key(event: KeyboardEvent & { currentTarget: HTMLSelectElement }) {
    if (!onchange || event.altKey || event.ctrlKey || event.metaKey) return;
    if (['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
      if (!navigating) original = event.currentTarget.value;
      navigating = true;
    } else if (navigating && event.key === 'Enter') {
      event.preventDefault();
      finish(event);
    } else if (navigating && event.key === 'Escape') {
      event.currentTarget.value = original;
      navigating = false;
    }
  }
  let match = $derived(options.some((option) => option.value === value));
</script>

<div class="field">
  <label for={id}>{label}</label>
  <select {id} {name} {form} {disabled} onkeydown={key} onblur={finish}
    onpointerdown={finish} onchange={(event) => { if (!navigating) onchange?.(event); }} aria-describedby={describedby}>
    {#if allLabel !== null}<option value="" selected={!match}>{allLabel}</option>{/if}
    {#each options as option, index (option.value)}
      <option value={option.value} disabled={option.disabled}
        selected={match ? value === option.value : allLabel === null && index === 0}>{option.label}</option>
    {/each}
  </select>
</div>

<style>
  .field {
    display: inline-flex;
    align-items: center;
    min-inline-size: 0;
    max-inline-size: 100%;
    background: var(--panel-raised);
    border: 1px solid var(--control-line);
    border-radius: var(--radius-control);
    color: var(--muted);
    font: 500 var(--t-sm) / var(--leading-tight) var(--font-sans);
  }
  label { padding-inline-start: var(--space-2); white-space: nowrap; }
  select {
    flex: 1;
    min-inline-size: var(--target-min);
    min-block-size: var(--target-min);
    max-inline-size: calc(100% - 2rem);
    padding: var(--space-1) var(--space-2);
    color-scheme: var(--ui-color-scheme);
    color: var(--ink);
    background: transparent;
    border: 0;
    border-radius: var(--radius-control);
    font: var(--t-base) / var(--leading-table) var(--font-sans);
    text-overflow: ellipsis;
    touch-action: manipulation;
  }
  .field:has(select:focus-visible) { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .field:has(select:focus-visible) select { outline: none; }
  .field:has(select:disabled) { background: var(--inactive-fill); border-color: var(--inactive-line); }
  select:disabled { background: transparent; color: var(--ink-2); opacity: 1; cursor: not-allowed; }
</style>
