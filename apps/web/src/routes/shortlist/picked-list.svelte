<script lang="ts">
  import { tick } from 'svelte';
  import type { Offering } from '@unicourse/api-client';

  /**
   * Which sections are ticked, one per row, behind a disclosure in the compare row: every row states school,
   * term, course code and class, since saved sections often share a title. On phones, with large text and
   * without JavaScript it opens in the page flow; under the pinned desktop row it floats over the list.
   */
  type Section = Pick<Offering, 'id' | 'title' | 'schoolName' | 'term' | 'courseCode' | 'classCode'>;
  interface Props {
    /** The ticked sections, in list order. */
    picked: Section[];
    /** Everything saved, to notice a section that reads exactly like another one. */
    saved: Section[];
    /** The ticks are the page's own suggestion, not the reader's choice. */
    preset: boolean;
    enhanced: boolean;
    /** Unticks one section; it stays saved. */
    onremove: (id: string) => void;
  }
  let { picked, saved, preset, enhanced, onremove }: Props = $props();
  let details = $state<HTMLDetailsElement>();
  let panel = $state<HTMLElement>();

  const published = ({ schoolName, term, courseCode, classCode }: Section) =>
    [schoolName, term, courseCode, classCode ? `班次 ${classCode}` : ''].filter(Boolean);
  const sameText = (a: Section, b: Section) => a.title === b.title && published(a).join() === published(b).join();
  let rows = $derived(picked.map((section) => ({
    ...section,
    parts: [...published(section), ...(saved.some((other) => other.id !== section.id && sameText(other, section)) ? [`ID ${section.id}`] : [])]
  })));

  /** The pressed row disappears, so focus moves to the row that takes its place (the page handles the last one). */
  async function remove(id: string, index: number) {
    onremove(id);
    await tick();
    const left = details?.querySelectorAll<HTMLElement>('li button');
    if (left?.length) left[Math.min(index, left.length - 1)].focus();
  }

  // A focused control can move several screens when rotation turns the popover into an inline list.
  // Focusing the same element again does not scroll it back into the viewport.
  $effect(() => {
    const list = panel;
    if (!list) return;
    const observer = new ResizeObserver(() => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && list.contains(focused) && focused !== list) {
        focused.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      }
    });
    observer.observe(list);
    return () => observer.disconnect();
  });

  // Only a floating list closes by itself: closing one in the page flow would move the list under the reader's finger.
  const floating = () => Boolean(details?.open && panel && getComputedStyle(panel).position === 'absolute');
  function leave(target: EventTarget | null) {
    if (target instanceof Node && !details?.contains(target) && floating()) details!.open = false;
  }
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !details?.open) return;
    event.preventDefault();
    details.open = false;
    details.querySelector('summary')?.focus();
  }
</script>

<svelte:document onpointerdown={(event) => leave(event.target)} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape and leaving are shortcuts for the summary.) -->
<details class="picked" bind:this={details} {onkeydown} onfocusout={(event) => leave(event.relatedTarget)}>
  <summary>{enhanced ? '查看已選班次' : '查看開啟時勾選的班次'}{#if preset}<span class="preset">・預選最新學期</span>{/if}</summary>
  <!-- Focusable, so pressing its plain text keeps focus inside instead of handing it to the form around it. -->
  <div class="panel" tabindex="-1" bind:this={panel}>
    <ul role="list" aria-label={enhanced ? '已選班次' : '開啟時勾選的班次'}>
      {#each rows as { id, title, parts }, index (id)}
        <li>
          <a href={`#item-${id}`} onclick={() => { if (floating()) details!.open = false; }}>
            <span class="title">{title}</span>
            <span class="where">{#each parts as part, at (at)}<span class="part">{part}{at < parts.length - 1 ? ' ·' : ''}</span>{' '}{/each}</span>
          </a>
          {#if enhanced}
            <button type="button" aria-label={`取消勾選 ${title}（${parts.join(' ')}）`} onclick={() => remove(id, index)}>取消勾選</button>
          {/if}
        </li>
      {/each}
    </ul>
    <!-- Without JavaScript these rows cannot follow the boxes, so they lead to them instead. -->
    <p>{enhanced ? '取消勾選的班次仍留在候選清單。' : '按課名到該班取消勾選，班次仍留在候選清單。這裡不會隨勾選更新。'}</p>
  </div>
</details>

<style>
  .picked { flex: 0 1 auto; min-inline-size: 0; max-inline-size: 100%; font-size: var(--t-sm); overflow-wrap: anywhere; }
  .picked[open] { flex: 1 0 100%; }
  summary { inline-size: fit-content; max-inline-size: 100%; min-block-size: var(--target-min); align-content: center; color: var(--brand-ink); font-weight: 650; cursor: pointer; }
  .preset { color: var(--ink-2); font-weight: 450; }
  .panel { box-sizing: border-box; padding: var(--space-1) var(--space-3) var(--space-2); border: 1px solid var(--control-line); border-radius: var(--radius-card); background: var(--panel-raised); }
  .panel:focus { outline: none; }
  ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 26rem), 1fr)); gap: 0 var(--space-6); margin: 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0 var(--space-2); min-inline-size: 0; border-block-end: 1px solid var(--line); }
  a { display: block; min-inline-size: 0; min-block-size: var(--target-min); box-sizing: border-box; align-content: center; padding-block: var(--space-1); color: var(--ink-2); line-height: 1.45; text-decoration: none; }
  .title { display: block; color: var(--brand-ink); font-weight: 650; text-decoration: underline; }
  .where { display: block; }
  /* School, term, code and class wrap as units, so a code never splits while it fits on a line. */
  .part { display: inline-block; max-inline-size: 100%; }
  button { scroll-margin-block: var(--space-2); min-block-size: var(--target-min); padding-inline: var(--space-2); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: none; color: var(--brand-ink); font: inherit; font-weight: 650; white-space: nowrap; cursor: pointer; }
  button:hover { border-color: var(--brand-ring); background: var(--brand-wash); }
  summary:focus-visible, a:focus-visible, button:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  p { margin: var(--space-2) 0 0; color: var(--ink-2); }
  /* The same condition that pins the compare row in +page.svelte: opening must not make the pinned row taller. */
  @media (min-width: 40.01rem) and (min-height: 30.01rem) {
    :global(html:not([data-large-text]) .compare-form.live) .picked[open] { flex: 0 1 auto; }
    :global(html:not([data-large-text]) .compare-form.live) .panel { position: absolute; inset-inline: 0; inset-block-start: 100%; max-block-size: calc(100dvh - var(--shell-height) - 7rem); overflow-y: auto; overscroll-behavior: contain; box-shadow: var(--shadow-sm); }
  }
  /* Large text on a phone: the button goes under its section, so the name keeps the full width. */
  @container (max-width: 16rem) {
    li { grid-template-columns: minmax(0, 1fr); padding-block-end: var(--space-2); }
    button { justify-self: start; }
  }
</style>
