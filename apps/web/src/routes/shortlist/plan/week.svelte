<script lang="ts">
  import type { BlockedTime, TimeSlot } from '@unicourse/api-client';
  import { schoolShort } from '$lib/shortlist-format';
  import { clock, room, weekdays, type Section } from './calendar';

  let { sections, blocks }: { sections: Section[]; blocks: BlockedTime[] } = $props();

  type Entry = { time: TimeSlot; section: Section } | { time: BlockedTime; section: null };

  // Week numbers can start on different dates at different schools. Only count
  // shared calendar dates, and measure from the last period to the next first one.
  function interval(before: Entry | undefined, after: Entry) {
    if (!before?.section || !after.section) return;
    const a = before.time;
    const b = after.time;
    if (!a.dates.length || !b.dates.length) return { note: '是否同日上課待確認' };
    const shared = a.dates.filter((date) => b.dates.includes(date)).length;
    if (!shared) return { note: '已知上課日期不重疊' };
    const minutes = b.start - a.end;
    if (minutes <= 0) return;
    const hours = Math.floor(minutes / 60);
    const duration = [hours && `${hours} 小時`, minutes % 60 && `${minutes % 60} 分鐘`].filter(Boolean).join(' ');
    return { note: `已確認同日上課 ${shared} 天`, duration, minutes };
  }

  // Compact consecutive periods with the same room and dates. Keep every actual
  // time range visible so a break is never presented as teaching time.
  function group(entries: Entry[]) {
    const grouped: (Entry & { times: string[]; gap: ReturnType<typeof interval> })[] = [];
    for (const entry of entries) {
      const last = grouped.at(-1);
      const label = `${clock(entry.time.start)}–${clock(entry.time.end)}`;
      if (entry.section && last?.section === entry.section
        && entry.time.start - last.time.end <= 20
        && room(entry.time) === room(last.time)
        && entry.time.dates.join() === last.time.dates.join()
        && entry.time.weeks.join() === last.time.weeks.join()) {
        last.times.push(label);
        last.time = entry.time;
      } else {
        grouped.push({ ...entry, times: [label], gap: interval(last, entry) });
      }
    }
    return grouped;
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

  function weeks(numbers: number[]) {
    const parity = numbers.every((n) => n % 2) ? '單週' : numbers.every((n) => !(n % 2)) ? '雙週' : '';
    return `${parity} 第 ${numbers.join('、')} 週`;
  }
</script>

<div class="week" style:--days={days.length}>
  {#each days as day}
    <section>
      <h4>{day.label}</h4>
      {#each day.items as entry}
        {#if entry.gap}
          <div class="interval" style:--minutes={entry.gap.minutes ?? 0}>
            {#if entry.gap.duration}<strong class="ui-tabular">間隔 {entry.gap.duration}</strong>{/if}
            <span>{entry.gap.note}</span>
          </div>
        {/if}
        {#if entry.section}
          {@const o = entry.section.offering}
          {@const slot = entry.time}
          <article class:nycu={o.school === 'nycu'}>
            {#each entry.times as time}<strong class="ui-tabular">{time}</strong>{/each}
            <a href={`/courses/${o.id}`}>{o.title}{o.classCode ? ` · ${o.classCode}` : ''}</a>
            <span>{schoolShort(o.schoolName)}{room(slot) ? ` · ${room(slot)}` : ''}</span>
            {#if slot.weeks.length}<span>{weeks(slot.weeks)}</span>{/if}
            {#if !slot.dates.length}<span class="missing">日期待確認</span>{/if}
          </article>
        {:else}
          <div class="blocked">
            <strong class="ui-tabular">{entry.time.start === 0 && entry.time.end === 1440 ? '全天' : `${clock(entry.time.start)}–${clock(entry.time.end)}`}</strong> 保留
          </div>
        {/if}
      {:else}
        <span class="none">無已知時段</span>
      {/each}
    </section>
  {/each}
</div>

<style>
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
  @container planner (max-width: 65rem) {
    .week { grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); background: transparent; gap: var(--space-2); border: 0; }
    section { border: 1px solid var(--line); border-radius: var(--radius-card); }
  }
  @container planner (max-width: 37rem) {
    .week { grid-template-columns: minmax(0, 1fr); }
    section { display: grid; grid-template-columns: 2.5rem minmax(0, 1fr); align-content: start; gap: var(--space-2); }
    h4 { grid-row: 1; padding-block: var(--space-2); }
    article, .blocked, .none, .interval { grid-column: 2; margin-block: 0; text-align: start; }
  }
  @container planner (max-width: 16rem) {
    section:has(article, .blocked) { grid-template-columns: minmax(0, 1fr); }
    section:has(article, .blocked) h4 { padding: 0; }
    article, .blocked, .interval { grid-column: 1; }
  }
</style>
