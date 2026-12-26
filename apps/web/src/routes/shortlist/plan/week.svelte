<script lang="ts">
  import type { BlockedTime, TimeSlot } from '@unicourse/api-client';
  import { schoolShort } from '$lib/shortlist-format';
  import { clock, room, weekdays, type Section } from './calendar';

  let { sections, blocks }: { sections: Section[]; blocks: BlockedTime[] } = $props();

  type Entry = { time: TimeSlot; section: Section } | { time: BlockedTime; section: null };

  type Gap = { note: string; duration?: string; minutes?: number };

  // The merged weekday can interleave classes that never meet on the same date.
  // Count each start/end pair only on dates when the two periods are adjacent.
  function intervals(previous: Map<string, number>, before: Entry | undefined, after: Entry): Gap[] {
    if (!after.section || !after.time.dates.length) {
      // A reserved block or an undated class makes a free interval unverifiable.
      previous.clear();
      return after.section && before?.section ? [{ note: '是否同日上課待確認' }] : [];
    }
    const counts = new Map<number, number>();
    for (const date of new Set(after.time.dates)) {
      const end = previous.get(date);
      if (end != null && end < after.time.start) counts.set(end, (counts.get(end) ?? 0) + 1);
      previous.set(date, Math.max(end ?? 0, after.time.end));
    }
    if (!counts.size && before?.section) {
      if (!before.time.dates.length) return [{ note: '是否同日上課待確認' }];
      if (!before.time.dates.some((date) => after.time.dates.includes(date))) {
        return [{ note: '已知上課日期不重疊' }];
      }
    }
    return Array.from(counts, ([end, shared]) => {
      const minutes = after.time.start - end;
      const hours = Math.floor(minutes / 60);
      const duration = [hours && `${hours} 小時`, minutes % 60 && `${minutes % 60} 分鐘`].filter(Boolean).join(' ');
      return { note: `${clock(end)}–${clock(after.time.start)} · 已確認同日上課 ${shared} 天`, duration, minutes };
    });
  }

  // Compact consecutive periods with the same room and dates. Keep every actual
  // time range visible so a break is never presented as teaching time.
  function group(entries: Entry[]) {
    const grouped: (Entry & { times: string[]; gaps: Gap[]; parts: { start: number; end: number }[] })[] = [];
    const previous = new Map<string, number>();
    for (const entry of entries) {
      const last = grouped.at(-1);
      const gaps = intervals(previous, last, entry);
      const label = `${clock(entry.time.start)}–${clock(entry.time.end)}`;
      if (entry.section && last?.section === entry.section
        && entry.time.start - last.time.end <= 20
        && room(entry.time) === room(last.time)
        && entry.time.dates.join() === last.time.dates.join()
        && entry.time.weeks.join() === last.time.weeks.join()) {
        last.times.push(label);
        last.parts.push({ start: entry.time.start, end: entry.time.end });
        last.time = entry.time;
      } else {
        grouped.push({ ...entry, times: [label], gaps, parts: [{ start: entry.time.start, end: entry.time.end }] });
      }
    }
    return place(grouped);
  }

  /** Where each entry sits on a shared clock: side by side when times overlap (e.g. odd and even weeks). */
  function place<T extends { parts: { start: number; end: number }[] }>(entries: T[]) {
    let cluster: { lane: number; lanes: number; to: number }[] = [];
    let end = -1;
    return entries.map((entry) => {
      const from = entry.parts[0].start;
      const to = entry.parts[entry.parts.length - 1].end;
      if (from >= end) cluster = [];
      const free = from - end;
      const busy = new Set(cluster.filter((other) => other.to > from).map(({ lane }) => lane));
      let lane = 0;
      while (busy.has(lane)) lane++;
      const spot = { lane, lanes: 1, to };
      cluster.push(spot);
      const lanes = Math.max(...cluster.map((other) => other.lane)) + 1;
      for (const other of cluster) other.lanes = lanes;
      const before = end;
      end = Math.max(end, to);
      return { ...entry, from, to, spot, before, free };
    });
  }

  let days = $derived.by(() => {
    const entries: Entry[] = blocks.map((time) => ({ time, section: null }));
    for (const section of sections) {
      for (const time of section.candidate.slots) entries.push({ time, section });
    }
    entries.sort((a, b) => a.time.start - b.time.start || a.time.end - b.time.end);
    return weekdays.map((label, index) => ({
      label, items: group(entries.filter(({ time }) => time.day === index + 1))
    })).slice(0, Math.max(5, ...entries.map(({ time }) => time.day)));
  });

  /** Whole hours around every known time, reserved ones too; only a day reserved from 00:00 to 24:00 does not stretch it. */
  let range = $derived.by(() => {
    const known = days.flatMap(({ items }) => items.filter(({ section, from, to }) => section || from > 0 || to < 1440));
    const shown = known.length ? known : days.flatMap(({ items }) => items);
    if (!shown.length) return null;
    const start = Math.floor(Math.min(...shown.map(({ from }) => from)) / 60) * 60;
    const end = Math.ceil(Math.max(...shown.map(({ to }) => to)) / 60) * 60;
    return { start, end, hours: Array.from({ length: (end - start) / 60 + 1 }, (_, i) => start + i * 60) };
  });
  /** One period with week numbers or an unconfirmed date needs a taller hour for its extra line. */
  let roomy = $derived(days.some(({ items }) => items.some(({ section, time, from, to }) =>
    section && to - from <= 60 && (section && 'weeks' in time && (time.weeks.length > 0 || !time.dates.length)))));
  const at = (minutes: number) => range ? Math.min(range.end, Math.max(range.start, minutes)) - range.start : 0;

  /** Gaps with no room on the clock, because another date's class runs through them. Listed under it instead. */
  let beside = $derived(days.flatMap(({ label, items }) => items.filter(({ free, gaps }) => free <= 0 && gaps.length)
    .flatMap(({ gaps }) => gaps.filter(({ duration }) => duration).map(({ duration, note }) => `${label} 間隔 ${duration}（${note}）`))));

  function weeks(numbers: number[]) {
    const parity = numbers.every((n) => n % 2) ? '單週' : numbers.every((n) => !(n % 2)) ? '雙週' : '';
    return `${parity} 第 ${numbers.join('、')} 週`;
  }
</script>

<div class="week" class:roomy class:clocked={range} style:--days={days.length} style:--span={range ? range.end - range.start : 0}>
  {#if range}
    <!-- Wide screens only: the same height is the same time on every day. Each class still states its own times. -->
    <div class="hours ui-tabular" aria-hidden="true">
      {#each range.hours as hour (hour)}<span style:--at={hour - range.start}>{clock(hour)}</span>{/each}
    </div>
  {/if}
  {#each days as day}
    <section>
      <h4>{day.label}</h4>
      <div class="slots">
      {#each day.items as entry}
        {#if entry.gaps.length}
          <div class="gaps" class:several={entry.gaps.length > 1} class:covered={entry.free <= 0} class:tight={entry.free < 75 * entry.gaps.length} style:--at={at(entry.before)} style:--for={at(entry.from) - at(entry.before)}>
            <!-- A short space holds one line: the range, with each gap's times and dates in the tooltip and the list. -->
            {#if entry.gaps.length > 1}<strong class="merged ui-tabular" aria-hidden="true" title={entry.gaps.map(({ note }) => note).join('\n')}>間隔 {Math.min(...entry.gaps.map(({ minutes }) => minutes ?? 0))}–{Math.max(...entry.gaps.map(({ minutes }) => minutes ?? 0))} 分鐘</strong>{/if}
            {#each entry.gaps as gap}
              <div class="interval" style:--minutes={gap.minutes ?? 0} title={gap.note}>
                {#if gap.duration}<strong class="ui-tabular">間隔 {gap.duration}</strong>{/if}
                <span>{gap.note}</span>
              </div>
            {/each}
          </div>
        {/if}
        {#if entry.section}
          {@const o = entry.section.offering}
          {@const slot = entry.time}
          <article class:nycu={o.school === 'nycu'} class:short={entry.to - entry.from <= 60} style:--at={at(entry.from)} style:--for={at(entry.to) - at(entry.from)}
            style:--lane={entry.spot.lane} style:--lanes={entry.spot.lanes}
            title={`${o.title}\n${entry.times.join('、')}${room(slot) ? `\n${room(slot)}` : ''}`}>
            {#each entry.parts.slice(1) as part, i}<i class="rest" aria-hidden="true" style:--at={entry.parts[i].end - entry.from} style:--for={part.start - entry.parts[i].end}></i>{/each}
            {#each entry.times as time}<strong class="ui-tabular">{time}</strong>{/each}
            <a href={`/courses/${o.id}`}>{o.title}{o.classCode ? ` · ${o.classCode}` : ''}</a>
            <span>{schoolShort(o.schoolName)}{room(slot) ? ` · ${room(slot)}` : ''}</span>
            {#if slot.weeks.length}<span>{weeks(slot.weeks)}</span>{/if}
            {#if !slot.dates.length}<span class="missing">日期待確認</span>{/if}
          </article>
        {:else}
          <div class="blocked" style:--at={at(entry.from)} style:--for={at(entry.to) - at(entry.from)} style:--lane={entry.spot.lane} style:--lanes={entry.spot.lanes}>
            <strong class="ui-tabular">{entry.time.start === 0 && entry.time.end === 1440 ? '全天' : `${clock(entry.time.start)}–${clock(entry.time.end)}`}</strong> 保留
          </div>
        {/if}
      {:else}
        <span class="none">無已知時段</span>
      {/each}
      </div>
    </section>
  {/each}
</div>
<!-- The daily list already shows them in place, and screen readers read them there. -->
{#if beside.length}<ul class="beside" aria-hidden="true">{#each beside as text, i (i)}<li>{text}</li>{/each}</ul>{/if}

<style>
  .hours, .rest, .merged, .beside { display: none; }
  .week { display: grid; grid-template-columns: repeat(var(--days), minmax(0, 1fr)); gap: 1px; border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--line); font-size: var(--t-sm); }
  section { background: var(--panel); padding: var(--space-2); }
  section:first-child { border-start-start-radius: inherit; border-end-start-radius: inherit; }
  section:last-child { border-start-end-radius: inherit; border-end-end-radius: inherit; }
  h4 { margin: 0; text-align: center; font-size: var(--t-md); }
  .interval { margin: var(--space-2) 0 0 var(--space-2); padding-block: clamp(0.25rem, var(--minutes) * 0.006rem, 2rem); padding-inline-start: var(--space-3); border-inline-start: 2px dashed var(--brand-ring); color: var(--muted); }
  .interval strong { display: block; color: var(--brand-ink); }
  article, .blocked, .none { display: block; padding: var(--space-2); margin-block-start: var(--space-2); border-radius: var(--radius-control); }
  article { --accent: var(--series-1); border-inline-start: 3px solid var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--panel-raised)); }
  article.nycu { --accent: var(--series-2); }
  article strong { display: block; color: var(--accent); }
  article a { display: flex; align-items: center; min-block-size: var(--target-min); font-size: var(--t-md); font-weight: 700; color: var(--ink); }
  article span { display: block; color: var(--ink-2); }
  .missing { font-weight: 650; }
  .none { text-align: center; color: var(--muted); }
  .blocked { background: var(--chip); color: var(--ink-2); border: 1px dashed var(--axis); }
  /* Wide: one clock down the side. Height is time, so equal heights are equal hours and an empty afternoon looks empty. */
  @container planner (min-width: 65.01rem) {
    .clocked { --minute: .08rem; grid-template-columns: 3.5rem repeat(var(--days), minmax(0, 1fr)); }
    .clocked.roomy { --minute: .115rem; }
    .clocked section { padding: 0 var(--space-1) var(--space-2); }
    .clocked h4 { block-size: 2.25rem; align-content: center; }
    .clocked .hours { display: block; position: relative; background: var(--panel); border-start-start-radius: inherit; border-end-start-radius: inherit; color: var(--muted); font-size: var(--t-xs); }
    .clocked .hours span { position: absolute; inset-inline-end: var(--space-1); inset-block-start: calc(2.25rem + var(--at) * var(--minute)); translate: 0 -50%; }
    .clocked .hours span:first-child { translate: 0 0; }
    .clocked section:first-of-type { border-start-start-radius: 0; border-end-start-radius: 0; }
    .clocked .slots { position: relative; block-size: calc(var(--span) * var(--minute)); background: repeating-linear-gradient(to bottom, var(--line) 0 1px, transparent 1px calc(60 * var(--minute))); }
    .clocked :is(article, .blocked) {
      position: absolute; box-sizing: border-box; margin: 0; overflow: hidden; line-height: 1.35;
      inset-block-start: calc(var(--at) * var(--minute)); block-size: calc(var(--for) * var(--minute));
      inline-size: calc(100% / var(--lanes)); inset-inline-start: calc(100% / var(--lanes) * var(--lane));
      padding: 3px var(--space-2);
    }
    .clocked article { padding-inline-start: calc(var(--space-2) + 3px); border: 0; background-image: linear-gradient(var(--accent), var(--accent)); background-repeat: no-repeat; background-size: 3px 100%; }
    .clocked article:has(a:focus-visible) { overflow: visible; }
    .clocked article a { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; min-block-size: 1.5rem; overflow: hidden; font-size: var(--t-base); line-height: 1.5rem; }
    .clocked .short a { -webkit-line-clamp: 1; line-clamp: 1; }
    .clocked article strong { font-size: var(--t-xs); }
    .clocked article span { overflow: hidden; font-size: var(--t-xs); text-overflow: ellipsis; white-space: nowrap; }
    /* The break between two periods is not class time: the coloured edge stops for as long as it lasts. */
    .clocked .rest { display: block; position: absolute; inset-inline-start: 0; inline-size: 3px; inset-block-start: calc(var(--at) * var(--minute)); block-size: calc(var(--for) * var(--minute)); background: var(--panel); }
    .clocked article > :not(.rest) { inline-size: fit-content; max-inline-size: 100%; }
    .clocked .gaps { position: absolute; inset-inline: var(--space-2); inset-block-start: calc(var(--at) * var(--minute)); block-size: calc(var(--for) * var(--minute)); display: grid; align-content: center; }
    .clocked .interval { margin: 0; padding: 0; border: 0; text-align: center; }
    .clocked .interval > * { display: block; inline-size: fit-content; margin-inline: auto; padding-inline: var(--space-1); background: var(--panel); }
    /* The clock shows from when to when. The exact dates stay in the tooltip, for screen readers and on phones.
       Several gaps in one place differ by date, so those keep their times and dates on screen. */
    .clocked .gaps:not(.several) .interval strong + span { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .clocked .tight { z-index: 1; align-content: center; block-size: 0; inset-block-start: calc((var(--at) + var(--for) / 2) * var(--minute)); }
    .clocked .tight .interval { justify-self: end; font-size: var(--t-xs); line-height: 1.2; }
    .clocked .tight .interval > * { display: inline; padding-inline: 4px; border-radius: var(--radius-pill); }
    .clocked :is(.tight.several, .tight.covered) .interval { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .clocked .tight.several .merged { display: block; justify-self: end; padding-inline: 4px; border-radius: var(--radius-pill); background: var(--panel); color: var(--brand-ink); font-size: var(--t-xs); line-height: 1.2; }
    /* No space at all, beside an overlapping class: the gap is told in words only. */
    .clocked .tight.covered .merged { display: none; }
    .beside { display: block; margin: var(--space-1) 0 0; padding: 0; color: var(--ink-2); font-size: var(--t-sm); list-style: none; }
    .clocked .none { position: absolute; inset-inline: 0; inset-block-start: var(--space-2); margin: 0; }
    .clocked .none { background: none; }
  }
  @container planner (max-width: 65rem) {
    .week { grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); background: transparent; gap: var(--space-2); border: 0; }
    section { border: 1px solid var(--line); border-radius: var(--radius-card); }
  }
  @container planner (max-width: 37rem) {
    .week { grid-template-columns: minmax(0, 1fr); }
    .slots, .gaps { display: contents; }
    section { display: grid; grid-template-columns: 2.5rem minmax(0, 1fr); align-content: start; gap: var(--space-2); }
    h4 { grid-row: 1; padding-block: var(--space-2); }
    article, .blocked, .none, .interval { grid-column: 2; margin-block: 0; text-align: start; }
    /* Days without a class take one short row, and a class keeps its periods on one line. */
    section:not(:has(article, .blocked)) { padding-block: 0; }
    article strong { display: inline-block; margin-inline-end: var(--space-3); }
  }
  @container planner (max-width: 16rem) {
    section:has(article, .blocked) { grid-template-columns: minmax(0, 1fr); }
    section:has(article, .blocked) h4 { padding: 0; }
    article, .blocked, .interval { grid-column: 1; }
  }
</style>
