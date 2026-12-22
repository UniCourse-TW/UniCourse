<script lang="ts">
  import { fillRatio, seatStatus } from './course-history';
  import { displayValue } from './ui/format';

  /**
   * One way to state enrolment everywhere (search, shortlist, comparison, instructor lists):
   * 「修課 / 名額 人」 in that order, 「未公布」 for a missing number, a status word when it matters.
   */
  interface Props {
    enrolled: number | null | undefined;
    /** As published; a 0 next to real enrolment means 「not published」 and is shown as such. */
    capacity: number | null | undefined;
    /** Bar scale (e.g. the largest enrolment on the page); omitted → scaled to the quota. */
    scaleMax?: number;
    meter?: boolean;
    /** Visible 「修課／名額」 prefix, for places without a column heading. */
    labelled?: boolean;
  }
  let { enrolled, capacity, scaleMax, meter = true, labelled = false }: Props = $props();

  let seats = $derived(capacity === 0 && enrolled != null && enrolled > 0 ? null : capacity ?? null);
  let count = $derived(enrolled ?? null);
  let ratio = $derived(fillRatio(count, seats));
  let status = $derived(seatStatus(ratio));
  let scale = $derived(Math.max(scaleMax ?? 0, seats ?? 0, count ?? 0, 1));
  let spoken = $derived(
    count == null && seats == null ? '修課人數與名額都未公布'
      : `修課 ${count == null ? '未公布' : `${displayValue(count)} 人`}，名額 ${seats == null ? '未公布' : displayValue(seats)}${ratio != null ? `，${Math.round(ratio * 100)}%` : ''}${status ? `，${status}` : ''}`
  );
</script>

<span class="seat-figure" class:labelled>
  <span class="sr-only">{spoken}</span>
  <span class="text" aria-hidden="true">
    {#if labelled}<span class="label">修課／名額</span>{/if}
    {#if count == null && seats == null}<span class="missing">未公布</span>
    {:else}
      <span class="nums ui-tabular"><strong>{count == null ? '未公布' : displayValue(count)}</strong> / {seats == null ? '未公布' : displayValue(seats)}{#if seats != null}{' 人'}{/if}</span>
      <!-- The percentage on every row; a status word is added next to it, never instead of it. -->
      {#if ratio != null}<span class="pct ui-tabular">{Math.round(ratio * 100)}%</span>{/if}
      {#if status}<span class="status" class:over={status === '超額'}>{status}</span>{/if}
    {/if}
  </span>
  <!-- A shared headcount scale works without a quota. Only the tick needs the quota. -->
  {#if meter && (seats != null || (count != null && scaleMax != null))}
    <span class="meter" class:unknown-count={count == null} class:unknown-quota={seats == null} aria-hidden="true" title={spoken}>
      {#if count != null}<span class="fill" style:--quota={ratio && ratio > 1 ? `${100 / ratio}%` : undefined} class:over={ratio != null && ratio > 1} style:inline-size={`${Math.min(100, (100 * count) / scale)}%`}></span>{/if}
      {#if seats != null}<span class="tick" style:inset-inline-start={`${Math.min(100, (100 * seats) / scale)}%`}></span>{/if}
    </span>
  {/if}
</span>

<style>
  /* Fills its cell, so every bar in a list has the same track however long the numbers or status above it are. */
  .seat-figure { display: grid; gap: 3px; min-inline-size: 0; max-inline-size: 100%; }
  .text { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-2); }
  .label { color: var(--muted); font-size: var(--t-xs); font-weight: 600; }
  .nums { color: var(--ink); white-space: nowrap; }
  .nums strong { font-weight: 700; }
  .pct, .missing { color: var(--muted); font-size: var(--t-sm); }
  .status { padding-inline: 0.35rem; border-radius: var(--radius-pill); background: var(--warn-wash); color: var(--ink); font-size: var(--t-xs); font-weight: 650; white-space: nowrap; }
  .status.over { background: color-mix(in srgb, var(--down) 14%, transparent); }
  .meter { position: relative; display: block; inline-size: 100%; max-inline-size: 9rem; block-size: 4px; border-radius: 2px; background: color-mix(in srgb, var(--axis, var(--line)) 55%, transparent); }
  .fill { position: absolute; inset-block: 0; inset-inline-start: 0; border-radius: 2px; background: var(--brand); }
  /* A missing count is not zero. Hatching still encodes the headcount on the
     common scale without making a full-length bar look like a filled quota. */
  .unknown-count { background: repeating-linear-gradient(to right, var(--muted) 0 4px, transparent 4px 8px) center / 100% 2px no-repeat; }
  .unknown-quota .fill { background: repeating-linear-gradient(120deg, var(--brand) 0 3px, transparent 3px 5px); }
  .fill.over { background: linear-gradient(to right, var(--brand) var(--quota), var(--warn) var(--quota)); }
  .tick { position: absolute; inset-block: -3px; inline-size: 2px; margin-inline-start: -1px; background: var(--ink-2); }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
