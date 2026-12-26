<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Offering } from '@unicourse/api-client';
  import { credits, requirement } from './format';
  import { instructorHref } from './overview-paths';
  import { readableScheduleLines, scheduleSlots } from './schedule';
  import { schoolShort } from './shortlist-format';
  import SeatFigure from './seat-figure.svelte';
  import Badge from './ui/Badge.svelte';

  /**
   * One section (班次) summarised the same way on every list — search, shortlist, instructor page and the
   * outage copy — and on every viewport: title, then 學校・學期・班次, then the four decision facts in a fixed
   * order (教師 · 時間地點 · 學分／必選修 · 修課／名額). Wide containers lay the facts out in one row; narrow
   * ones stack them as label/value pairs, with 學分 beside 教師. Only the layout changes, never the wording.
   */
  type SummaryOffering = Pick<Offering, 'id' | 'title' | 'school' | 'schoolName' | 'term' | 'classCode' | 'courseCode' | 'instructors'
    | 'credits' | 'requirement' | 'requirementText' | 'schedule' | 'scheduleText' | 'isDemo'> & Partial<Pick<Offering, 'department' | 'active' | 'enrolled' | 'capacity'>>;

  interface Props {
    offering: SummaryOffering;
    /** The course page; `null` renders the title as plain text (e.g. while the catalog is down). */
    href?: string | null;
    /** Accessible name of the title link when the visible title is ambiguous. */
    linkLabel?: string;
    heading?: 'h2' | 'h3' | 'h4';
    /** Leave out what the page already states (a chosen school or term). */
    hideSchool?: boolean;
    hideTerm?: boolean;
    /** Part of a list headed by the course, school and term: the 班次 is the title, on the teacher's line on narrow screens. */
    sectionOnly?: boolean;
    /** The heading above already states credits and 必選修, so narrow rows leave them out. */
    creditsStated?: boolean;
    /** The page already says every section is synthetic. */
    hideDemo?: boolean;
    /** The heading above already names the course code, or the one unit all its sections belong to. */
    hideCode?: boolean;
    hideDepartment?: boolean;
    /** User-selected view showing meeting times without rooms or departments. Lists without a `lead` (search
        results) also flow the facts onto shared lines on narrow screens. */
    compact?: boolean;
    /** Seat counts; defaults to the offering's own. `false` leaves the fact out (unknown in this context). */
    seats?: { enrolled: number | null | undefined; capacity: number | null | undefined } | false;
    /** Visible fact labels; `false` keeps them for screen readers only (a list with a column header row). */
    labels?: boolean;
    /** Schedule lines shown in full; the other meetings follow in short form (day, periods, room if it differs). */
    scheduleLimit?: number;
    /** The title already names the 班次 (e.g. grouped lists). */
    hideClass?: boolean;
    /** Replaces the schedule lines (e.g. already formatted by the caller). */
    lines?: string[];
    /** Renders one teacher name (e.g. with a keyword match marked); defaults to the plain name. */
    teacherText?: Snippet<[string]>;
    /** Teacher links; off where the catalog is unreachable. */
    linkTeachers?: boolean;
    /** A teacher not linked because the page is theirs (an instructor page); co-teachers stay linked. */
    selfName?: string;
    /** `false` leaves the 學分 fact out (not known in this context, e.g. a kept outage copy). */
    showCredits?: boolean;
    /** Marks the title link for scroll/focus restoration (`data-offering`). */
    markLink?: boolean;
    titleText?: Snippet;
    lead?: Snippet;
    actions?: Snippet;
    tags?: Snippet;
    extra?: Snippet;
  }

  let {
    offering, href = `/courses/${offering.id}`, linkLabel, heading = 'h3', hideSchool = false, hideTerm = false, sectionOnly = false, creditsStated = false, seats,
    hideDemo = false, hideCode = false, hideDepartment = false, compact = false, labels = true, hideClass = false, scheduleLimit = 2, lines: givenLines, teacherText, linkTeachers = true, selfName, showCredits = true, markLink = false, titleText, lead, actions, tags, extra
  }: Props = $props();

  let dense = $derived(compact && !lead);
  let lines = $derived(givenLines ?? (compact ? scheduleSlots(offering, undefined, true).map(({ time }) => time) : readableScheduleLines(offering)));
  /** Every meeting in the same room, all of them on screen: the times stay together and the room is said once. */
  let room = $derived.by(() => {
    if (compact || lines.length < 2 || lines.length > scheduleLimit + 3) return '';
    const places = new Set(lines.map((line) => parts(line).slice(1).join(' · ')));
    return places.size === 1 ? [...places][0] : '';
  });
  let shown = $derived(room ? lines.map((line) => parts(line)[0]) : lines.slice(0, scheduleLimit).map((line, i) => {
    const [time, ...place] = parts(line);
    if (!i || !place.length) return line;
    return parts(lines[i - 1]).slice(1).join(' · ') === place.join(' · ') ? `${time} · 同地點` : line;
  }));
  /** Every further meeting still says its day and periods: a clash can sit in any of them. */
  let rest = $derived(lines.slice(room ? lines.length : shown.length).map((line, index) => {
    const [time, ...room] = parts(line);
    const place = room.join(' · ');
    const before = parts(lines[shown.length + index - 1] ?? '').slice(1).join(' · ');
    return place ? [time, place === before ? '同地點' : place] : [time];
  }));
  /** Up to three short lines; a longer timetable folds the remainder behind a disclosure. */
  let brief = $derived(rest.length > 3 ? rest.slice(0, 2) : rest);
  let folded = $derived(rest.slice(brief.length));
  let seatData = $derived(seats === false ? null : seats ?? { enrolled: offering.enrolled, capacity: offering.capacity });
  let kind = $derived(requirement(offering));
  /** On a teacher's own page their name is the page subject: co-teachers move to the meta line instead. */
  let coTeachers = $derived(selfName ? offering.instructors.filter((name) => name !== selfName) : []);
  /** A time that opens with its weekday names itself; 「未定」 or a raw code still needs its label. */
  let timed = $derived(/^週[一二三四五六日]/.test(shown[0] ?? ''));
  /** 「週三 第 3、4 節 · 綜合教學大樓 R312」 → parts that wrap as units, so a room never splits from its number. */
  const parts = (line: string) => line.split(' · ');
</script>

{#snippet titleContent()}{#if sectionOnly}{offering.classCode ? `班次 ${offering.classCode}` : offering.courseCode}{:else if titleText}{@render titleText()}{:else}{offering.title}{/if}{/snippet}
{#snippet teacherContent(name: string)}{#if teacherText}{@render teacherText(name)}{:else}{name}{/if}{/snippet}
{#snippet meeting(pieces: string[])}
  {#each pieces as part, at (at)}
    {#if at > 0}<span class="meeting-separator">{' · '}</span>{/if}<span class="part" class:room={at > 0}>
      {#each part.split(/(（?\d{2}:\d{2}–\d{2}:\d{2}[）、]?)/u) as segment, i (i)}
        {#if i % 2}<span class="clock">{segment}</span>{:else}{segment}{/if}
      {/each}
    </span>
  {/each}
{/snippet}

<div class="section-summary" class:compact class:dense class:with-lead={Boolean(lead)} class:quiet-labels={!labels} class:self-page={Boolean(selfName)} class:section-only={sectionOnly} class:credits-stated={creditsStated}>
  {#if lead}<div class="lead">{@render lead()}</div>{/if}
  <div class="head">
    <svelte:element this={heading} class="title">
      {#if href}<a href={href} aria-label={linkLabel} data-offering={markLink ? offering.id : undefined}>{#if dense}<span class="link-text">{@render titleContent()}</span>{:else}{@render titleContent()}{/if}</a>
      {:else}<span>{@render titleContent()}</span>{/if}
      {#if offering.isDemo && !hideDemo}<Badge label="示範" tone="demo" />{/if}
      {#if offering.active === false}<Badge label="已下架" tone="inactive" />{/if}
    </svelte:element>
    {#if (!sectionOnly && !(hideSchool && hideTerm && hideClass && hideCode)) || coTeachers.length || (!compact && !hideDepartment && offering.department)}<p class="meta">
      {#if !sectionOnly}
      {#if !hideSchool}<span class="school">{compact ? schoolShort(offering.schoolName) : offering.schoolName}</span>{/if}
      {#if !hideTerm}<span class="mono">{offering.term}</span>{/if}
      {#if offering.classCode && !hideClass}<span>班次 <span class="mono">{offering.classCode}</span></span>{/if}
      {#if !hideCode}<span class="mono code">{offering.courseCode}</span>{/if}
      {/if}
      {#if coTeachers.length}<span>與 {coTeachers.join('、')} 合授</span>{/if}
      {#if !compact && !hideDepartment && offering.department}<span class="dept">{offering.department}</span>{/if}
    </p>{/if}
    {#if tags}<div class="tags">{@render tags()}</div>{/if}
  </div>
  {#if actions}<div class="actions">{@render actions()}</div>{/if}
  <dl class="facts">
    {#if !selfName}<div class="fact teachers" class:many={offering.instructors.length > 1} class:named={offering.instructors.length > 0} class:above-fold={folded.length > 0}><dt>教師</dt><dd>
      {#each offering.instructors as name, index (name)}
        <span class="teacher-name">{#if linkTeachers && name !== selfName}<a class="name" href={instructorHref(offering.school, name)}>{#if dense}<span class="link-text">{@render teacherContent(name)}</span>{:else}{@render teacherContent(name)}{/if}</a>{:else}<span class="name">{@render teacherContent(name)}</span>{/if}{#if index < offering.instructors.length - 1}、{/if}</span>
      {:else}<span class="missing">未公布</span>{/each}
    </dd></div>{/if}
    <div class="fact when" class:named={timed}><dt>{compact ? '上課時間' : '時間地點'}</dt><dd>
      {#each shown as line, index (index)}<span class="line">{@render meeting(parts(line))}</span>{:else}<span class="missing">未公布</span>{/each}
      {#each brief as pieces, index (index)}<span class="line">{@render meeting(pieces)}</span>{/each}
      {#if room}<span class="line"><span class="part room">{room}</span></span>{/if}
      {#if folded.length}<details class="folded"><summary>其餘 {folded.length} 時段</summary>{#each folded as pieces, index (index)}<span class="line">{@render meeting(pieces)}</span>{/each}</details>{/if}
    </dd></div>
    {#if showCredits}<div class="fact credits" class:implied={offering.credits != null} class:named={offering.credits != null}><dt>學分</dt><dd>
      {#if offering.credits != null}<span class="ui-tabular">{credits(offering.credits)}</span>{:else}<span class="missing">未公布</span>{/if}{#if kind}<span class="sep" aria-hidden="true">・</span><span>{kind}</span>{/if}
    </dd></div>{/if}
    {#if seatData}
      <div class="fact seats"><dt>修課／名額</dt><dd><SeatFigure enrolled={seatData.enrolled} capacity={seatData.capacity} /></dd></div>
    {/if}
  </dl>
  {#if extra}<div class="extra">{@render extra()}</div>{/if}
</div>

<style>
  /* The list sets the column template (`--summary-cols`) so a header row can align with it. */
  .section-summary {
    container-type: inline-size;
    display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-1) var(--space-3);
    min-inline-size: 0; overflow-wrap: break-word;
  }
  .section-summary.with-lead { grid-template-columns: auto minmax(0, 1fr) auto; }
  .lead { grid-row: 1 / span 2; }
  .compact .lead { grid-row: 1; }
  .compact.with-lead .facts { grid-column: 1 / -1; gap: 0 var(--space-2); padding-inline-start: var(--space-2); }
  .compact .tags:empty, .compact .extra:empty { display: none; }
  .head { min-inline-size: 0; }
  .title { display: flex; flex-wrap: wrap; align-items: center; gap: 2px var(--space-2); margin: 0; font-size: var(--t-md); font-weight: 700; line-height: var(--leading-tight); }
  .title a { color: var(--brand-ink); }
  .title a, .teachers a.name { display: inline-flex; align-items: center; min-block-size: 1.75rem; max-inline-size: 100%; }
  @media (pointer: coarse) {
    .title a, .teachers a.name { min-block-size: var(--target-min); min-inline-size: min(100%, var(--target-min)); }
  }
  .title a:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  /* Dots sit in the gap before each item, so a wrapped line never starts with one (it is clipped). */
  .meta { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); margin: 2px 0 0; overflow: hidden; color: var(--ink-2); font-size: var(--t-sm); }
  .meta > span { position: relative; }
  .meta > span + span::before { content: '・'; position: absolute; inset-inline-end: 100%; inline-size: var(--space-4); color: var(--muted); text-align: center; }
  .meta .school { color: var(--ink); font-weight: 500; }
  .mono { font-family: var(--font-mono); }
  .tags { display: flex; flex-wrap: wrap; gap: var(--space-1); margin-block-start: var(--space-1); }
  .actions { display: flex; align-items: start; justify-content: end; }
  .facts { grid-column: 1 / -1; display: grid; gap: var(--space-1); margin: 0; font-size: var(--t-base); line-height: 1.45; }
  .with-lead .facts { grid-column: 2 / -1; }
  .fact { display: grid; grid-template-columns: 4.75rem minmax(0, 1fr); gap: var(--space-2); min-inline-size: 0; }
  dt { color: var(--muted); font-size: var(--t-xs); line-height: 1.9; }
  dd { margin: 0; min-inline-size: 0; color: var(--ink); word-break: keep-all; overflow-wrap: break-word; }
  .teachers dd { display: flex; align-items: center; flex-wrap: wrap; }
  .teacher-name { display: inline-flex; align-items: center; min-inline-size: 0; max-inline-size: 100%; }
  .name { min-inline-size: 0; word-break: normal; overflow-wrap: anywhere; }
  .line { display: block; }
  .part { display: inline-block; max-inline-size: 100%; }
  /* Keep a text separator when reading or copying the time and room across lines. */
  .meeting-separator { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .part.room { display: block; color: var(--ink-2); }
  .clock { display: inline-block; max-inline-size: 100%; }
  .missing, .sep { color: var(--muted); }
  .folded summary { inline-size: fit-content; min-block-size: var(--target-min); align-content: center; color: var(--brand-ink); font-size: var(--t-sm); font-weight: 500; cursor: pointer; }
  .folded summary:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .extra { grid-column: 1 / -1; }
  .with-lead .extra { grid-column: 2 / -1; }
  /* Narrow: 學分 shares the teacher's line. 「3 學分」 already names itself, so its label is spoken only;
     a missing value keeps the visible label. */
  @container (max-width: 45.99rem) {
    .facts { grid-template-columns: minmax(0, 1fr) fit-content(60%); column-gap: var(--space-3); }
    .fact { grid-column: 1 / -1; }
    .teachers { grid-area: 1 / 1; align-items: baseline; }
    .teachers ~ .credits { grid-area: 1 / 2; align-self: center; grid-template-columns: auto auto; }
    .teachers ~ .credits.implied { display: block; }
    .teachers.many, .teachers.many ~ .credits { grid-area: auto / 1 / auto / -1; }
    .teachers.many ~ .credits, .teachers.many ~ .credits.implied { display: grid; grid-template-columns: 4.75rem minmax(0, 1fr); }
    .teachers:not(.many) ~ .credits.implied dt { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
  /* Narrow search results in the compact view: title and 學校・學期・班次 beside the 候選 button, then the same
     facts in the same order, flowing onto shared lines. A value that names itself (`named`) keeps its label
     for screen readers only; 未公布 always shows which fact is missing. Links keep their full target by
     reaching down over the plain text below them, so it costs no height. */
  @container (max-width: 45.99rem) {
    .dense { --hit: 1.75rem; --reach: max(0px, var(--hit) - 1lh); }
    .dense .title a, .dense .teachers a.name { position: relative; z-index: 1; align-items: start; padding-block-end: var(--reach); }
    .dense .title a { margin-block-end: calc(-1 * var(--reach)); }
    .dense .title { align-items: start; }
    .dense .teachers a.name { min-inline-size: var(--hit); }
    .dense .link-text { min-inline-size: 0; border-radius: 2px; }
    .dense a:focus-visible { outline: none; }
    .dense a:focus-visible .link-text { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
    /* A lone line of facts still contains the teacher's target, away from the next result's title. */
    .dense .facts { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); min-block-size: calc(var(--hit) - var(--space-2)); }
    .section-summary.dense .facts > .fact { display: flex; flex-wrap: wrap; align-self: auto; align-items: baseline; gap: 0 var(--space-1); max-inline-size: 100%; }
    /* The same places on every card: teacher and credits share the first line, then the times, then the seats. */
    .section-summary.dense .facts > .teachers { flex: 1 1 0; order: -2; min-inline-size: 40%; }
    .section-summary.dense .facts > .teachers.many { flex-basis: 100%; }
    .section-summary.dense .facts > .credits { order: -1; }
    .section-summary.dense .facts > .when { flex: 1 0 100%; }
    .dense .teachers dd { align-items: start; }
    .dense .teachers .teacher-name { align-items: start; }
    .dense .teachers.named:not(.above-fold) { margin-block-end: calc(-1 * var(--reach)); }
    .dense dt { flex: none; line-height: inherit; }
    .dense .facts .named dt { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    /* One track length for the whole list, so shares compare between results. */
    .section-summary.dense .facts > .seats { display: grid; flex-basis: 100%; grid-template-columns: auto minmax(0, 1fr); }
    @container (max-width: 15rem) {
      .section-summary.dense .facts > .seats { grid-template-columns: minmax(0, 1fr); }
    }
    .dense .seats :global(.seat-figure) { grid-template-columns: minmax(0, 1fr); }
    .dense .seats :global(.meter) { inline-size: 8rem; max-inline-size: 100%; }
  }
  /* A section under its course heading: 班次 and teacher share the first line, times and seats run under both. */
  @container (max-width: 45.99rem) {
    .section-summary.credits-stated .facts > .fact.credits { display: none; }
    .section-summary.dense.section-only { grid-template-columns: auto minmax(0, 1fr) auto; gap: 0 var(--space-3); }
    .section-summary.dense.section-only .facts { display: contents; }
    .section-only.dense .head { grid-area: 1 / 1; }
    .section-only.dense .actions { grid-area: 1 / 3 / span 3; }
    .section-summary.dense.section-only .facts > .fact { grid-column: 1 / 3; font-size: var(--t-base); line-height: 1.45; }
    .section-summary.dense.section-only .facts > .teachers { grid-area: 1 / 2; align-self: baseline; }
    .section-summary.dense.section-only .facts > .when { grid-row: 2; }
    .section-summary.dense.section-only .facts > .credits { grid-row: 3; }
    .section-summary.dense.section-only .facts > .seats { grid-row: 4; }
  }
  /* Very large text on a narrow phone: the teacher's 44px no longer fits between the section and the button. */
  @container (max-width: 11em) {
    .section-summary.dense.section-only .title a { margin-block-end: 0; }
    .section-summary.dense.section-only .facts > .teachers { grid-area: 2 / 1 / auto / 3; }
    .section-summary.dense.section-only .facts > .when { grid-row: 3; }
    .section-summary.dense.section-only .facts > .credits { grid-row: 4; }
    .section-summary.dense.section-only .facts > .seats { grid-row: 5; }
    .section-only.dense .actions { grid-row-end: span 4; }
  }
  @media (pointer: coarse) {
    @container (max-width: 45.99rem) { .dense { --hit: var(--target-min); } }
  }
  /* Large text: each label sits above its value, so values keep the full width. */
  :global(html[data-large-text]) .facts > .fact, :global(html[data-large-text]) .facts .teachers.many ~ .credits.implied { grid-column: 1 / -1; grid-row: auto; grid-template-columns: 1fr; gap: 0; }
  @container (max-width: 15em) {
    .facts > .fact, .facts > .teachers.many ~ .credits.implied, .facts > .teachers ~ .credits { grid-column: 1 / -1; grid-row: auto; grid-template-columns: 1fr; gap: 0; }
  }
  /* Wide: the four facts in one aligned row. */
  @container (min-width: 46rem) {
    .facts { grid-template-columns: var(--summary-cols, minmax(7rem, 1.1fr) minmax(11rem, 1.8fr) minmax(6.5rem, 0.8fr) minmax(8.5rem, 1fr)); gap: var(--space-1) var(--space-4); }
    .fact { grid-template-columns: 1fr; gap: 0; align-content: start; }
    .self-page .facts { grid-template-columns: var(--summary-cols-self, minmax(11rem, 1.8fr) minmax(6.5rem, 0.8fr) minmax(8.5rem, 1fr)); }
    .quiet-labels dt { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
</style>
