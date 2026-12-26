<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import ChartValues from '$lib/ui/ChartValues.svelte';
  import { zeroBasedScale } from '$lib/ui/chart-scale';
  import { displayValue } from '$lib/ui/format';
  import { partialTermLabel, partialTerms } from '$lib/ui/partial-terms';
  import type { TableColumn } from '$lib/ui/types';

  // Both pages use the same semester slots. Only the department also charts enrollment.
  type Row = { term: string; offerings: number | null; enrolled: number | null };
  let { rows, term, termHref, schoolLabel, header }: {
    rows: Row[];
    term?: string;
    termHref: (term: string) => string;
    schoolLabel?: string;
    header?: Snippet;
  } = $props();

  const offerings = { key: 'offerings', label: '開課班次', unit: '班' } as const;
  const enrolled = { key: 'enrolled', label: '已公布修課人次', unit: '人次' } as const;
  let measures = $derived(schoolLabel ? [offerings] : [offerings, enrolled]);
  let partial = $derived(partialTerms(rows.flatMap(({ term, offerings }) => offerings === null ? [] : [[term, offerings] as const])));
  let selected = $derived(rows.find((row) => row.term === term));
  let yearGroups = $derived.by(() => {
    const groups = new Map<string, Map<string, Row>>();
    for (const row of rows) {
      const [year, semester] = row.term.split('-');
      const group = groups.get(year);
      if (group) group.set(semester, row);
      else groups.set(year, new Map([[semester, row]]));
    }
    return Array.from(groups);
  });
  let semesters = $derived([...new Set(['1', '2', ...rows.map(({ term }) => term.split('-')[1])])].sort());
  let slots = $derived(yearGroups.flatMap(([year, group]) => semesters.map((semester) => ({
    term: `${year}-${semester}`, row: group.get(semester)
  }))));
  let ready = $state(false);
  let inspected = $state<number>();
  let latest = $derived(Math.max(0, slots.findIndex((slot) => slot.term === term)));
  // Empty slots at the two edges preserve year alignment, but are outside the date range.
  let start = $derived(slots.findIndex(({ row }) => row));
  let end = $derived(slots.findLastIndex(({ row }) => row));
  let active = $derived(slots[inspected ?? latest] ?? slots[latest]);
  onMount(() => { ready = true; });

  function reading(slot: (typeof slots)[number]) {
    const value = slot.row?.offerings;
    return `${slot.term} 學期 · ${value == null ? '無資料' : `${displayValue(value)} 班`}${partial.has(slot.term) ? ` · ${partialTermLabel}` : ''}`;
  }

  let charts = $derived(measures.map((measure) => {
    const values = rows.flatMap((row) => row[measure.key] ?? []);
    // The same number in every term is one sentence, not nine equal bars.
    const steady = !schoolLabel && values.length >= 6 && !partial.size && new Set(values).size === 1 ? values[0] : null;
    const published = rows.filter((row) => row[measure.key] !== null).map(({ term }) => term);
    return { ...measure, span: `${published[0]} 至 ${published[published.length - 1]}`, scale: zeroBasedScale(values), plot: values.length >= 6 && steady === null, steady, known: values.length };
  }));
  let showCharts = $derived(charts.some(({ plot }) => plot));
  let hasSteady = $derived(charts.some(({ steady }) => steady !== null));
  // Include the empty semester slots used to align years, without adding them to the data or scale.
  let gaps = $derived(slots.filter(({ row }) => charts.some(({ key, plot, steady }) => (plot || steady !== null) && row?.[key] == null)));
  let columns = $derived<TableColumn<Row>[]>([
    { id: 'term', label: '學期', value: (row) => row.term },
    ...measures.map(({ key, label }) => ({ id: key, label, value: (row: Row) => row[key] ?? (row.offerings === null ? '— 無資料' : '— 未公布'), numeric: true })),
    ...(partial.size ? [{ id: 'coverage', label: '收錄備註', value: (row: Row) => partial.has(row.term) ? partialTermLabel : null }] : [])
  ]);
</script>

{#if !rows.length}
  <p class="browse-note">尚無歷年開課紀錄。</p>
{:else}
  {@render header?.()}
  {#if showCharts || partial.size || gaps.length}
    <ul class="legend" aria-label="歷年開課圖例" role="list">
      {#if showCharts}
        <li><i class="semester-key" aria-hidden="true"></i>上學期（左）</li>
        <li><i class="semester-key second-semester" aria-hidden="true"></i>下學期{semesters.includes('3') ? '（中）' : '（右）'}</li>
        {#if semesters.includes('3')}<li><i class="semester-key summer-semester" aria-hidden="true"></i>暑期（右）</li>{/if}
      {/if}
      {#if partial.size}<li><i aria-hidden="true"></i>{partialTermLabel}（推估）</li>{/if}
      {#if gaps.length}
        <li><b class="gap" aria-hidden="true">—</b>{gaps.length === 1 && gaps[0].row?.offerings == null ? `${gaps[0].term} 無資料` : '無資料'}</li>
      {/if}
    </ul>
  {/if}
  {#each charts.filter(({ steady }) => steady !== null) as { key, label, unit, steady, known, span } (key)}
    <p class="steady"><strong>{label}</strong> {known === rows.length ? '收錄的' : '已公布的'} {known} 個學期（{span}）都是 <strong class="ui-tabular">{displayValue(steady)} {unit}</strong></p>
  {/each}
  <div class="charts" class:school={schoolLabel || hasSteady}>
    {#each charts.filter(({ steady }) => steady === null) as { key, label, unit, scale, plot } (key)}
      <figure>
        <figcaption>
          {#if schoolLabel}
            <strong>{schoolLabel}</strong>
            {#if plot && ready}
              <span class="selection">{inspected === undefined ? '點選圖表查看各期班次' : reading(active)}</span>
            {/if}
          {:else}
            <strong>{label}</strong> <span>（{unit}）</span>
          {/if}
          {#if !schoolLabel && selected && plot}
            <span class="selection"><span>{selected.term}</span> <strong>{selected[key] === null ? '未公布' : `${displayValue(selected[key])} ${unit}`}</strong></span>
          {/if}
        </figcaption>
        {#if plot}
          <div class="plot" role={schoolLabel && ready ? 'group' : 'img'} aria-label={`${schoolLabel ?? label}，滿刻度 ${displayValue(scale.max)} ${unit}。各學期數值見下方表格。`}>
            <div class="axis ui-tabular" aria-hidden="true">
              {#each scale.ticks as tick (tick)}<span>{displayValue(tick)}</span>{/each}
            </div>
            <div class="plot-area">
              <div class="gridlines">{#each scale.ticks as tick (tick)}<i style:inset-block-end={`${tick / scale.max * 100}%`}></i>{/each}</div>
              <div class="groups columns" aria-hidden="true">
                {#each yearGroups as [year, group] (year)}
                  <div class="year">
                    {#each semesters as semester (semester)}
                      {@const row = group.get(semester)}
                      {@const value = row?.[key]}
                      {@const period = `${year}-${semester}`}
                      {@const description = value == null ? (row?.offerings == null ? '無資料' : '未公布') : `${displayValue(value)} ${unit}`}
                      <div class="column" class:second-semester={semester === '2'} class:summer-semester={semester === '3'} class:selected={schoolLabel ? active.term === period : row?.term === term} title={`${period} 學期 · ${description}${partial.has(period) ? ` · ${partialTermLabel}` : ''}`}>
                        {#if value == null}
                          <b class="gap">—</b>
                        {:else if value === 0}
                          <b class="zero">0</b>
                        {:else}
                          <i class:partial={partial.has(period)} style:block-size={`${value / scale.max * 100}%`}></i>
                        {/if}
                      </div>
                    {/each}
                  </div>
                {/each}
              </div>
              {#if schoolLabel && ready}
                <input class="plot-period" type="range" min={start} max={end} value={inspected ?? latest}
                  style:padding-inline-start={`${100 * (start + 0.5) / slots.length}%`}
                  style:padding-inline-end={`${100 * (slots.length - end - 0.5) / slots.length}%`}
                  aria-label="檢視各學期班次" aria-valuetext={reading(active)}
                  oninput={(event) => (inspected = Number(event.currentTarget.value))}
                  onfocus={() => (inspected ??= latest)} onblur={() => (inspected = undefined)} />
              {/if}
            </div>
            <div class="groups year-ticks ui-tabular" aria-hidden="true">
              {#each yearGroups as [year] (year)}
                <span><span>{year}</span></span>
              {/each}
            </div>
          </div>
        {:else}
          {@const visible = !schoolLabel && rows.length < 6 ? rows : rows.filter((row) => row[key] !== null)}
          {#if visible.length}
            <dl class="values">
              {#each visible as row (row.term)}
                <div class:selected={row.term === term}>
                  <dt><a href={termHref(row.term)}>{row.term}</a></dt>
                  <dd class="ui-tabular">{#if partial.has(row.term)}<i aria-hidden="true"></i>{/if}{row[key] === null ? '未公布' : displayValue(row[key])}{schoolLabel ? ' 班' : ''}</dd>
                </div>
              {/each}
            </dl>
            {#if schoolLabel && visible.length < rows.length}<p class="browse-note">其餘 {rows.length - visible.length} 期無資料。</p>{/if}
          {:else}<p class="browse-note">各期數值均未公布。</p>{/if}
        {/if}
      </figure>
    {/each}
  </div>
  {#if showCharts || hasSteady}
    <div class="chart-values">
      <ChartValues label={schoolLabel ?? '歷年開課變化'} summary={schoolLabel ? '查看數值表格' : '查看各學期數值與課表'} {columns} {rows}
        rowKey={({ term }) => term} rowHref={(row) => row.offerings === null ? undefined : termHref(row.term)} />
    </div>
  {/if}
{/if}

<style>
  .legend { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin: 0; padding: 0; list-style: none; color: var(--ink-2); font-size: var(--t-sm); }
  .legend li { display: flex; align-items: center; gap: var(--space-1); }
  .legend i, dd i { display: inline-block; flex: none; inline-size: .75rem; block-size: .4rem; border-radius: var(--radius-pill); background: var(--partial-hatch), var(--partial-fill); }
  /* Shades of one hue: a semester is not a category of its own, and the newest term keeps the strongest mark. */
  .legend .semester-key, .column { --semester-color: var(--series-1); }
  .legend .second-semester, .column.second-semester { --semester-color: var(--seq-3); }
  .legend .summer-semester, .column.summer-semester { --semester-color: var(--control-line); }
  .legend .semester-key { background: var(--semester-color); }
  /* Outline against solid: the two semesters differ in form as well as in shade. */
  .legend .second-semester, .column.second-semester i:not(.partial) { background: color-mix(in srgb, var(--series-1) 24%, var(--panel-raised)); box-shadow: inset 0 0 0 1.5px var(--series-1); }
  .steady { margin: 0; padding: var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel-raised); font-size: var(--t-base); }
  .charts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); }
  .charts.school { grid-template-columns: minmax(0, 1fr); }
  .school .plot { grid-template-columns: max-content minmax(0, 1fr); }
  .school .plot-area { block-size: clamp(8rem, 20vw, 11.5rem); }
  .school .selection { white-space: normal; }
  .plot-period {
    position: absolute; inset: 0; inline-size: 100%; block-size: 100%;
    margin: 0; border: 0; border-radius: 0;
    appearance: none; background: transparent; cursor: crosshair; touch-action: pan-y;
  }
  .plot-period::-webkit-slider-thumb { appearance: none; inline-size: 1px; block-size: 1px; background: transparent; }
  .plot-period::-moz-range-thumb { inline-size: 1px; block-size: 1px; border: 0; background: transparent; }
  figure { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: var(--space-2); margin: 0; padding: var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel-raised); }
  figcaption { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1); color: var(--ink); font-size: var(--t-base); }
  figcaption > span { color: var(--ink-2); font-size: var(--t-sm); }
  figcaption .selection { margin-inline-start: auto; padding-inline: var(--space-2); border-radius: var(--radius-control); background: var(--brand-wash); color: var(--brand-ink); white-space: nowrap; }
  .plot { display: grid; grid-template-columns: 5ch minmax(0, 1fr); column-gap: var(--space-2); font-size: var(--t-sm); }
  .axis { display: flex; flex-direction: column; align-items: end; justify-content: space-between; margin-block: -.5em; color: var(--ink-2); line-height: 1; }
  .plot-area { position: relative; min-inline-size: 0; block-size: 7.5rem; }
  .gridlines, .columns { position: absolute; inset: 0; }
  .gridlines i { position: absolute; inset-inline: 0; border-block-start: 1px solid var(--line); }
  .groups { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); }
  .year { display: flex; gap: 1px; border-inline-end: 1px solid var(--line); }
  .year:first-child { border-inline-start: 1px solid var(--line); }
  .column { container-type: inline-size; display: flex; flex: 1 1 0; flex-direction: column; justify-content: end; align-items: center; min-inline-size: 0; }
  .column.selected { background: var(--brand-wash); box-shadow: inset 0 0 0 1px var(--line); }
  .column i { inline-size: 82%; max-inline-size: 3.5rem; border-radius: 2px 2px 0 0; background: var(--semester-color); }
  .column i.partial { background: var(--partial-hatch), color-mix(in srgb, var(--semester-color) 50%, var(--panel-raised)); }
  .gap {
    display: grid; place-items: center; inline-size: 1.5em; max-inline-size: 100%; block-size: 1.5em;
    border: 1px dashed var(--muted); border-radius: var(--radius-control);
    color: var(--ink); background: var(--panel-raised); line-height: 1;
  }
  .column .gap { margin-block: auto; font-size: min(1em, 80cqi); }
  .column .zero { color: var(--ink); }
  .year-ticks { grid-column: 2; margin-block-start: var(--space-1); color: var(--ink-2); text-align: center; font-size: max(12px, .75rem); }
  .year-ticks > span { container-type: inline-size; display: grid; justify-content: center; white-space: nowrap; }
  @container (width < 4ch) {
    .year-ticks > span:nth-child(even) span { visibility: hidden; }
  }
  @container (width < 2ch) {
    .year-ticks > span:not(:nth-child(4n + 1)) span { visibility: hidden; }
  }
  .values { display: grid; gap: var(--space-1); margin: 0; }
  .values > div { position: relative; display: flex; align-items: center; justify-content: space-between; padding-inline: var(--space-2); border-block-end: 1px solid var(--line); }
  .values a { display: inline-flex; align-items: center; min-block-size: var(--target-min); min-inline-size: var(--target-min); font-weight: 500; }
  .values dd { display: flex; align-items: center; gap: var(--space-1); margin: 0; }
  .values .selected { background: var(--brand-wash); }
  .values a::before { content: ''; position: absolute; inset: 0; }
  .values > div:has(a:is(:hover, :focus-visible)) { background: var(--hover-row); }
  .chart-values :global(tbody tr) { position: relative; }
  .chart-values :global(tbody th.sticky) { position: static; box-shadow: none; }
  .chart-values :global(.row-link)::before { content: ''; position: absolute; inset: 0; }
  .chart-values :global(:is(.scroll, .row-link):focus-visible) { outline-offset: var(--focus-offset); }
  .chart-values :global(.row-link:focus-visible)::before { outline: var(--focus-ring); outline-offset: -2px; }
  @media (max-width: 40rem) {
    .charts { grid-template-columns: minmax(0, 1fr); gap: 0; }
    figure + figure { border-block-start: 0; }
    figure:has(+ figure) { border-end-start-radius: 0; border-end-end-radius: 0; }
    figure + figure { border-start-start-radius: 0; border-start-end-radius: 0; }
    figure:has(+ figure .plot) .year-ticks { display: none; }
    .plot-area { block-size: 5.5rem; }
  }
</style>
