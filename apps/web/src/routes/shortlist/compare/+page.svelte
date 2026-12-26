<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { afterNavigate, beforeNavigate, goto, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { shortlistUi } from '$lib/shortlist-ui.svelte';
  import type { CompareItem, CompareNote } from '@unicourse/api-client';
  import { averageScore } from '$lib/community-format';
  import { compareFields, compareHref, courseAnchor, rememberFolds, rememberPosition, returnedTo, savedFolds, savedPosition, teacherAnchor } from '$lib/compare-return';
  import { compareTerms, fillRatio, nearlyFull, publishedQuota } from '$lib/course-history';
  import { isHttpUrl, requirement, weekday } from '$lib/format';
  import { instructorHref, schoolHref } from '$lib/overview-paths';
  import { recallSections } from '$lib/offline-cache';
  import OfflineList from '$lib/offline-list.svelte';
  import SearchReturnLink from '$lib/search-return-link.svelte';
  import SeatFigure from '$lib/seat-figure.svelte';
  import ShortlistToggle from '$lib/shortlist-toggle.svelte';
  import { legendNames, letters, noteText, noteTone, offeringLabel, schoolShort, unknownTimes } from '$lib/shortlist-format';
  import Badge from '$lib/ui/Badge.svelte';
  import ErrorState from '$lib/ui/ErrorState.svelte';
  import { displayValue } from '$lib/ui/format';
  import { scheduleSlots, timesFrom } from '$lib/schedule';
  import { eligibleForPlanner } from '../offerings';
  import type { PageProps, Snapshot } from './$types';
  import { sharedTerms, trendSlots, type Metric, type Point } from './trend';
  import { clashSummary, clockSpans, compareWeek, type Day, type Meeting } from './week';

  let { data }: PageProps = $props();
  let items = $derived(data.comparison?.items ?? []);
  let notes = $derived(data.comparison?.notes ?? []);
  // `diff=1` opens the differences directly (a return link, a reload or a shared address).
  let differencesOnly = $state(untrack(() => data.differences));
  /** Phones: full names, links and the add/drop actions. Open while a section is still to be added, as a shared link starts. */
  const waiting = () => !data.differences && !data.shortlist.unavailable
    && (data.comparison?.items ?? []).some(({ offering }) => !data.shortlist.ids.includes(offering.id));
  let showCandidates = $state(untrack(waiting));

  function toggleDifferences() {
    differencesOnly = !differencesOnly;
    notesOpen = false;
    showCandidates = !differencesOnly && unsaved.length > 0;
    const url = new URL(location.href);
    if (differencesOnly) url.searchParams.set('diff', '1');
    else url.searchParams.delete('diff');
    replaceState(url, page.state);
  }
  /** The browser's own Back button returns to the same view too. */
  const folds = () => [...document.querySelectorAll<HTMLDetailsElement>('.phone details')];
  const reopen = (open: boolean[] = []) => folds().forEach((fold, i) => { fold.open = open[i] ?? fold.open; });
  const view = () => compareHref(data.ids, differencesOnly);
  beforeNavigate(() => rememberFolds(view(), folds().map((fold) => fold.open)));
  export const snapshot: Snapshot<{ differencesOnly: boolean; showCandidates: boolean; open: boolean[]; top: number }> = {
    capture: () => ({ differencesOnly, showCandidates, open: folds().map((fold) => fold.open), top: scrollY }),
    restore: async (value) => {
      ({ differencesOnly, showCandidates } = value);
      await tick();
      // The router has scrolled already, while everything was still folded.
      reopen(value.open);
      const back = () => scrollTo({ top: value.top, behavior: 'instant' });
      back();
      // With a fragment in the address the router puts its own, folded position back in a timeout. This one follows it.
      setTimeout(back);
    }
  };
  let needsCandidates = $derived(items.length >= 2 && !data.shortlist.unavailable && !data.shortlist.ids.length);
  let changeHref = $derived(items.length >= 2 ? `/shortlist?pick=${items.map(({ offering }) => offering.id).join('.')}` : '/shortlist');
  function important(note: CompareNote) {
    // Times read from published text are already qualified in the answer: only what cannot be read is a warning.
    if (note.kind === 'schedule_unknown' && unknownTimes(note, items).every(([from]) => from === 'text')) return false;
    return noteTone(note) === 'warn' || ['different_schools', 'different_terms', 'schedule_unknown'].includes(note.kind);
  }
  let warnings = $derived(notes.filter(important));
  let info = $derived(notes.filter((note) => !important(note)));
  let notesOpen = $state(false);
  let enhanced = $state(false);
  onMount(() => { enhanced = true; });
  let offline = $derived(enhanced && data.outage ? recallSections(data.ids, data.shortlist.ids) : null);
  let allDemo = $derived(items.length >= 2 && items.every(({ offering }) => offering.isDemo));
  let missing = $derived(data.comparison ? data.ids.length - items.length : 0);
  let unsaved = $derived(items.flatMap(({ offering }, index) => data.shortlist.ids.includes(offering.id) ? [] : [letters[index]]));
  /**
   * Sections of a shared link that were not saved when this page showed them. Their button stays after
   * adding (as a status and a separate 「移出」 button), so focus and the way to take it back do not vanish under the reader.
   */
  const offered = new SvelteSet<string>();
  $effect(() => {
    if (data.shortlist.unavailable) return;
    for (const { offering } of items) if (!data.shortlist.ids.includes(offering.id)) offered.add(offering.id);
  });
  let canAdd = $derived((id: string) => !data.shortlist.unavailable && (offered.has(id) || !data.shortlist.ids.includes(id)));
  let addedHere = $derived(!unsaved.length && items.some(({ offering }) => offered.has(offering.id)));
  let canPlan = $derived(items.some(({ offering }) => eligibleForPlanner(offering)
    && data.shortlist.ids.includes(offering.id)));
  /** Notes come before the columns, so they name each one by letter and short name: 「C（臺師大 線性代數）」. */
  let named = $derived((id: string) => {
    const index = items.findIndex((item) => item.offering.id === id);
    return index < 0 ? id : `${letters[index]}（${legend[index]}）`;
  });
  // Keep separate rows for enrollment and capacity. Keep the capacity fallback for schools
  // that publish no enrollment figures, and show the comparable values for the other columns.
  let showCapacity = $derived(items.some(({ course }) => course.enrolledTotal == null && course.capacityTotal != null));
  /** What the charts of one metric share: every column has the same terms across and the same height. */
  function trendOf(metric: Metric) {
    const drawn = items.filter(({ course }) => (metric === 'enrolled' ? course.enrolledTotal : course.capacityTotal) != null);
    const slots = drawn.flatMap(({ course }) => trendSlots(axis, course.series, metric));
    const shared = new Set(drawn.map(sameCourse)).size > 1;
    const states = new Set(slots.map((slot) => slot.state));
    const hint = [
      shared ? '各班共用同一學期軸與最高刻度' : '',
      states.has('none') ? '空白是該學期沒有紀錄' : '',
      states.has('unpublished') ? `「·」是有開課但未公布${metric === 'enrolled' ? '人數' : '名額'}` : ''
    ].filter(Boolean).join('；');
    return { max: Math.max(0, ...slots.map((slot) => slot.value ?? 0)), shared, hint };
  }
  let axis = $derived(sharedTerms(items.map(({ course }) => course.series)));
  let trends = $derived({ enrolled: trendOf('enrolled'), capacity: trendOf('capacity') });
  // When the capacity fallback is visible, give both rows the same top line without mixing totals.
  let trendMax = $derived(Math.max(trends.enrolled.max, showCapacity ? trends.capacity.max : 0));
  let terms = $derived([...new Set(items.map((item) => item.offering.term))]);
  let planHref = $derived.by(() => {
    const params = new URLSearchParams();
    if (terms.length === 1) params.set('term', terms[0]);
    if (data.ids.length >= 2) {
      const origin = compareFields({ ids: data.ids, differences: differencesOnly, at: data.ids[0] });
      for (const [key, value] of Object.entries(origin)) params.set(key, value);
    }
    return `/shortlist/plan${params.size ? '?' + params : ''}`;
  });
  let legend = $derived(legendNames(items.map((item) => item.offering)).map((name, index) => {
    const { instructors } = items[index].offering;
    if (!sharedTitle || crossSchool || terms.length > 1 || instructors.length !== 1) return name;
    return `${name} ${instructors[0]}`;
  }));
  /** 「清華 01」: what tells the sections apart, when that alone is enough. Repeated beside values and in the pinned bar. */
  let tags = $derived.by(() => {
    const schools = new Set(items.map(({ offering }) => offering.school)).size > 1;
    const short = items.map(({ offering }) => [schools && schoolShort(offering.schoolName), terms.length > 1 && offering.term, offering.classCode].filter(Boolean).join(' '));
    return short.every(Boolean) && new Set(short).size === short.length ? short : legend;
  });
  let sharedTitle = $derived(items.length >= 2 && items.every(({ offering }) => offering.title === items[0].offering.title)
    ? items[0].offering.title : null);

  function without(id: string) {
    const rest = items.map((item) => item.offering.id).filter((other) => other !== id);
    return compareHref(rest, differencesOnly);
  }

  let crossSchool = $derived(notes.some((note) => note.kind === 'different_schools'));

  /** The meetings by weekday: both layouts put the sections of one day next to each other. */
  let week = $derived(compareWeek(items.map(({ offering }) => offering), crossSchool));
  const pairName = ([i, j]: [number, number]) => `${letters[i]}、${letters[j]}`;
  /** 「與 A、B 在週三、週五…」: sections that share their days share a clause. */
  function clauses(others: Map<number, string[]>, what: string) {
    const byDays = new Map<string, string[]>();
    for (const [other, days] of [...others].sort(([a], [b]) => a - b)) byDays.set(days.join('、'), [...(byDays.get(days.join('、')) ?? []), letters[other]]);
    return [...byDays].map(([days, names]) => `與 ${names.join('、')} 在${days}${what}`);
  }
  let sources = $derived(items.map(({ offering }) => timesFrom(offering)));
  /** 「A 時段由校方原文推讀，與 B 在週二可能重疊，請核對」: a hint, never a clash. Each pair is named once. */
  let inferred = $derived(new Map(items.flatMap((_, index): [number, string][] => {
    if (sources[index] !== 'text' && sources[index] !== 'part') return [];
    const others = new Map<number, string[]>();
    for (const { day, overlaps } of week.days) {
      for (const { pair, inferred } of overlaps) {
        const other = pair[0] === index ? pair[1] : pair[1] === index ? pair[0] : -1;
        if (!inferred || other < 0 || (other < index && sources[other] !== 'data') || others.get(other)?.includes(weekday(day))) continue;
        others.set(other, [...(others.get(other) ?? []), weekday(day)]);
      }
    }
    const read = sources[index] === 'part' ? '部分時段無法辨識，其餘由校方原文推讀' : '時段由校方原文推讀';
    return [[index, [`${letters[index]} ${read}`, ...clauses(others, '可能重疊'), '請核對'].join('，')]];
  })));
  /** 「C 鐘點未確認，與 A 在週三、週五同節次，與 B 在週五也無法比對」: said once, in the answer. The table marks each such time itself. */
  let unchecked = $derived.by(() => {
    const found = new Map<number, Map<number, string[]>>();
    for (const { day, unverified } of week.days) {
      for (const { pair, pending } of unverified) {
        for (const index of pending) {
          const others = found.get(index) ?? new Map<number, string[]>();
          const other = pair[0] === index ? pair[1] : pair[0];
          found.set(index, others.set(other, [...(others.get(other) ?? []), weekday(day)]));
        }
      }
    }
    /** Sections of other schools that meet on a day where this one has no clock: different periods settle nothing either. */
    const beside = (index: number) => new Map(items.flatMap(({ offering }, other): [number, string[]][] => {
      const own = items[index].offering;
      if (other === index || offering.school === own.school || offering.term !== own.term) return [];
      const days = week.days.filter(({ day, meetings }) => !found.get(index)?.get(other)?.includes(weekday(day))
        && meetings.some((meeting) => meeting.index === index && meeting.pending) && meetings.some((meeting) => meeting.index === other));
      return days.length ? [[other, days.map(({ day }) => weekday(day))]] : [];
    }));
    return new Map([...found].map(([index, others]) =>
      [index, [`${letters[index]} 鐘點未確認`, ...clauses(others, '同節次'), ...clauses(beside(index), '也無法比對')].join('，')]));
  });
  /** 「A 與 B 在週二、週五」: one clause per pair, however many days they share. */
  let overlapping = $derived.by(() => {
    const byPair = new Map<string, Set<string>>();
    for (const { day, overlaps } of week.days) {
      for (const { pair: [i, j], inferred } of overlaps) {
        if (inferred) continue;
        const name = `${letters[i]} 與 ${letters[j]}`;
        byPair.set(name, (byPair.get(name) ?? new Set()).add(weekday(day)));
      }
    }
    return [...byPair].map(([name, days]) => `${name} 在${[...days].join('、')}`);
  });
  /** What equal period codes do and do not say on this day, beside the times they are about. */
  function dayNotes({ shifted, overlaps }: Day) {
    return [...new Set([
      ...overlaps.map(({ pair, time, inferred }) => `${pairName(pair)} ${time} ${inferred ? '可能重疊' : '上課時間重疊'}`),
      ...shifted.map(({ pair, period }) => `${pairName(pair)} 同為第 ${period} 節，鐘點不同`)
    ])];
  }
  /** Sections with nothing under a weekday keep one cell for the whole week in the table. */
  let listed = $derived(new Set(week.days.flatMap(({ meetings }) => meetings.map(({ index }) => index))));
  let otherTimes = $derived(week.unlisted.some(({ index }) => listed.has(index)));
  /** Beside a letter on the phone: the school and section, and the term when it differs. */
  function sectionTag({ offering }: CompareItem) {
    return [crossSchool ? `${schoolShort(offering.schoolName)} ${offering.classCode ?? ''}`.trim() : '', terms.length > 1 ? offering.term : '']
      .filter(Boolean).join(' ');
  }

  /** Whether the sections can be taken together, said once for the whole comparison. */
  let verdict = $derived.by(() => {
    const columns = (kind: CompareNote['kind']) => notes.filter((note) => note.kind === kind)
      .map((note) => note.offeringIds.map((id) => items.findIndex(({ offering }) => offering.id === id)));
    const { clashes, open, clear } = clashSummary(items.map(({ offering }) => offering), week, columns('schedule_overlap'), columns('schedule_unknown').flat());
    const list = (indexes: number[]) => indexes.map((index) => letters[index]).join('、');
    const vague = open.filter((index) => !unchecked.has(index) && !inferred.has(index));
    // Alone in its term: nothing above is about it.
    const apart = items.flatMap(({ offering }, i) => items.some((other, j) => j !== i && other.offering.term === offering.term) ? [] : [i]);
    const rest = [...new Set(clear.flat())].sort((a, b) => a - b);
    // 「A、B、D 彼此」 only when every pair among them was compared.
    const all = clear.length === rest.length * (rest.length - 1) / 2;
    return [
      ...clashes.map(([i, j]) => ({ tone: 'warn', text: `${letters[i]} 與 ${letters[j]} 上課時間重疊` })),
      ...open.flatMap((index) => unchecked.has(index) ? [{ tone: 'open', text: unchecked.get(index)! }] : []),
      ...open.flatMap((index) => inferred.has(index) ? [{ tone: 'open', text: inferred.get(index)! }] : []),
      ...(vague.length ? [{ tone: 'open', text: `${list(vague)} 時間待確認` }] : []),
      ...(!clear.length ? [] : all ? [{ tone: 'clear', text: `${list(rest)} 已知時段${rest.length > 2 ? '彼此' : ''}未見重疊` }]
        : clear.map(([i, j]) => ({ tone: 'clear', text: `${letters[i]} 與 ${letters[j]} 已知時段未見重疊` }))),
      ...(terms.length > 1 ? [{ tone: 'apart', text: apart.length ? `${list(apart)} 為不同學期，未比對` : '不同學期的班次未互相比對' }] : [])
    ];
  });
  /** A clash, or a hint of one: the times it is about open with it. */
  let meets = $derived(verdict.some(({ tone }) => tone === 'warn') || week.days.some(({ overlaps }) => overlaps.length));
  let questioned = $derived(verdict.some(({ tone }) => tone === 'warn' || tone === 'open'));
  /** Rows the glance table already states in full. Phones do not repeat them further down. */
  let covered = $derived(new Set(['credits', 'requirement', ...(items.every(({ offering }) => offering.instructors.length < 2) ? ['teacher'] : [])]));

  /** Rows with more to say further down lead there, so the table is the page's contents too. */
  const more = new Map([['history', '#p-course'], ['ratings', '#p-reviews'], ['external', '#p-reviews']]);
  /** One published value for every section. Missing facts are no match, and 「見下方」 stands for words that may differ. */
  function sharedValue({ key, cells }: { key: string; cells: { text: string; note: string; match: string; missing: boolean; warn: boolean }[] }) {
    const [first] = cells;
    return key !== 'teacher' && cells.length > 1 && !first.missing && !/見下方|未公布/u.test(first.text)
      && cells.every(({ match, note, missing, warn }) => !missing && match === first.match && note === first.note && warn === first.warn);
  }

  /** The facts most choices turn on, one short value each. Full times, rooms and counts follow below. */
  let glance = $derived.by(() => {
    const cell = (text: string | null | undefined, note = '') => ({ text: text || '未公布', note, match: text || '未公布', missing: !text, warn: false });
    const days = items.map((_, index) => {
      // 「三 10:10–12:00」, or the periods where no clock is verified.
      const listed = week.days.flatMap(({ day, meetings }) => {
        const own = meetings.filter((meeting) => meeting.index === index);
        if (!own.length) return [];
        const known = own.filter(({ pending }) => !pending);
        // Beside a verified clock, a period without one may come before or after it: only the full times can say so.
        const when = !known.length ? own.some(({ periods }) => periods.length) ? `第 ${own.flatMap(({ periods }) => periods).join('、')} 節` : '見下方'
          : known.length < own.length ? '見下方' : clockSpans(known.flatMap(({ main }) => main.split('、'))).join('、');
        return [`${weekday(day).replace('週', '')} ${when}`];
      });
      // Published words without a readable weekday are not 「未公布」: they are printed in full below.
      if (week.unlisted.some((entry) => entry.index === index && entry.text)) listed.push('見下方');
      return listed.join('\n');
    });
    const rows = [
      { key: 'teacher', label: '教師', cells: items.map(({ offering: { instructors } }) => cell(instructors.length > 1 ? `${instructors[0]}等 ${instructors.length} 位` : instructors[0])) },
      // Period numbers are each school's own, and may change with the timetable: equal ones are no equal time.
      { key: 'days', label: '上課時間', cells: days.map((text, index) => {
        const { school, term } = items[index].offering;
        const read = sources[index] === 'text' || sources[index] === 'part';
        return { ...cell(text, read ? '原文推讀' : ''), match: `${/第 .+ 節/u.test(text) ? `${text}|${school}|${term}` : text}${read ? '|text' : ''}` };
      }) },
      { key: 'seats', label: '修課／名額', cells: items.map(({ seats }) => {
        const { enrolled } = seats;
        const capacity = publishedQuota(enrolled, seats.capacity);
        const ratio = fillRatio(enrolled, capacity);
        // Each number stands on its own: a missing quota does not hide a published headcount.
        return { ...cell(enrolled == null && capacity == null ? null : `${enrolled ?? '未公布'}／${capacity ?? '未公布'}`, ratio == null ? '' : `${Math.round(ratio * 100)}%`),
          warn: ratio != null && ratio >= nearlyFull };
      }) },
      { key: 'credits', label: '學分', cells: items.map(({ offering }) => cell(offering.credits == null ? null : displayValue(offering.credits))) },
      { key: 'requirement', label: '必選修', cells: items.map(({ offering }) => cell(requirement(offering))) },
      // The history and the reviews are folded below: one figure each says whether they are worth opening.
      { key: 'history', label: '歷年人次', cells: items.map(({ course }) => cell(course.enrolledTotal == null ? null : displayValue(course.enrolledTotal),
        course.enrolledTotal != null && course.enrolledTerms < course.terms ? `${course.enrolledTerms}/${course.terms} 期` : '')) },
      ...(noRatings ? [] : [{ key: 'ratings', label: '站內評價', cells: items.map(({ ratings }) => ratings.count ? cell(`★ ${averageScore(ratings.average)}`, `${ratings.count} 則`) : { ...cell('尚無'), missing: true }) }]),
      ...(noArticles ? [] : [{ key: 'external', label: '外站討論', cells: items.map((item) => articleCount(item) ? cell(`${articleCount(item)} 篇`)
        : { ...cell(item.external.indexed ? '0 篇' : '未收錄'), missing: !item.external.indexed }) }])
    ];
    if (!differencesOnly) return rows;
    // The same test as the rows below, on the full values: two shortened names can look alike.
    return rows.filter(({ key }) => {
      // Words that cannot be read as a weekday are compared in full, like the times below.
      if (key === 'days' && !days.some((text) => text.includes('見下方'))) return new Set(rows.find((row) => row.key === 'days')!.cells.map(({ match }) => match)).size > 1;
      if (key === 'external') return new Set(rows.find((row) => row.key === key)!.cells.map(({ text }) => text)).size > 1;
      const row = groups.flatMap((group) => group.rows).find((candidate) => candidate.key === (key === 'days' ? 'schedule' : key));
      return !row || !same(row);
    });
  });

  function comparisonSlots({ offering }: CompareItem) {
    return scheduleSlots(offering, crossSchool ? offering.term : undefined);
  }

  /** Equal words are equal times within one school. Without a verified clock they are only so within one term: timetables change. */
  function scheduleValue(item: CompareItem) {
    const slots = comparisonSlots(item);
    if (!slots.length) return '—';
    const index = items.indexOf(item);
    const pending = week.unlisted.some((entry) => entry.index === index)
      || week.days.some(({ meetings }) => meetings.some((meeting) => meeting.index === index && meeting.pending));
    return `${item.offering.school}|${pending ? item.offering.term : ''}|${sources[index] === 'data' ? '' : 'text'}|${JSON.stringify(slots)}`;
  }

  /** Both numbers unpublished is 「no data」 ('—'), which never counts as the same value as another column. */
  function seatsValue(item: CompareItem) {
    const { enrolled, capacity } = item.seats;
    return enrolled == null && capacity == null ? '—' : `${enrolled ?? '—'}/${capacity ?? '—'}`;
  }

  const units = { enrolled: '人', capacity: '個名額' } as const;
  /** 「113-1 至 115-1 共 5 期，每期 120–140 人；共用學期軸另有 4 期沒有紀錄；圖頂為共同最高 210 人」 */
  function barsLabel(points: Point[], metric: Metric) {
    const unit = units[metric];
    const known = points.map((point) => point[metric]).filter((value): value is number => value != null);
    const span = points.length > 1 ? `${points[0].term} 至 ${points.at(-1)?.term} 共 ${points.length} 期` : `${points[0]?.term ?? ''} 1 期`;
    if (!known.length) return `${span}，都未公布`;
    const low = Math.min(...known);
    const high = Math.max(...known);
    const missingCount = points.length - known.length;
    const blanks = axis.length - points.length;
    return `${span}，每期 ${low === high ? displayValue(low) : `${displayValue(low)}–${displayValue(high)}`} ${unit}${missingCount ? `，${missingCount} 期未公布` : ''}${blanks ? `；共用學期軸另有 ${blanks} 期沒有紀錄` : ''}；圖頂為${topLabel(metric)}`;
  }
  /** The value at the top line of every chart in the row. */
  function topLabel(metric: Metric) {
    if (showCapacity && trends.enrolled.max > 0) return `共用刻度 ${displayValue(trendMax)} ${units[metric]}`;
    return `${trends[metric].shared ? '共同' : ''}最高 ${displayValue(trendMax)} ${units[metric]}`;
  }

  function newerTerm(item: CompareItem) {
    const latest = item.course.latestActiveTerm;
    return latest && compareTerms(latest, item.offering.term) > 0 ? latest : null;
  }

  interface RowValues {
    cell: Snippet<[item: CompareItem, wide?: boolean]>;
    /** Comparable text per item; equal everywhere means the row says 「相同」. */
    value?: (item: CompareItem) => string;
    /** Equal widths keep seat meters and history charts on their respective shared scales. */
    chart?: boolean;
  }
  interface Row extends RowValues {
    key: string;
    label: string;
    /** Tag for columns sharing a value, e.g. 「同一門課」 for course-wide rows (default 「相同」). */
    matchLabel?: string;
    /** A short caveat under the row name. */
    hint?: string;
  }
  /** Course-wide rows are equal for sections of the same course (same school and 課號). */
  const sameCourse = (item: CompareItem) => `${item.offering.school}|${item.offering.courseCode}`;
  interface Group { key: string; title: string; note?: string; rows: Row[] }

  // Describe missing coverage once, outside the value matching and difference filters.
  // No articles on an indexed board and an unindexed board are distinct states.
  let oneCourse = $derived(items.length >= 2 && items.every((item) => sameCourse(item) === sameCourse(items[0])));
  let noRatings = $derived(items.every(({ ratings }) => ratings.count === 0));
  function articleCount(item: CompareItem) {
    return item.external.sources.reduce((sum, source) => sum + source.count, 0);
  }
  let noArticles = $derived(items.every(({ external }) =>
    external.indexed === items[0].external.indexed && external.sources.every(({ count }) => count === 0)
  ));
  let reviewNote = $derived([
    noRatings ? '各班皆無站內評價' : '站內評價涵蓋整門課的各學期',
    noArticles ? (items[0]?.external.indexed ? '已收錄看板，查無相關文章' : '尚未收錄各校看板') : ''
  ].filter(Boolean).join('・'));

  let groups = $derived<Group[]>([
    {
      key: 'offering', title: terms.length === 1 ? `${terms[0]} 學期的班次` : '各自學期的班次',
      rows: [
        // Teachers and rooms belong to a school (instructor pages are /instructors/<school>/<name>), so the
        // same name or room at two schools is not 「相同」.
        { key: 'teacher', label: '教師', cell: teacherCell, value: (item) => item.offering.instructors.length ? `${item.offering.school}|${item.offering.instructors.join('、')}` : '—' },
        // 節次 are numbered per school (第 3 節 is not the same clock time everywhere), so equal period
        // numbers at two schools are never tagged as the same time.
        { key: 'schedule', label: '上課時間地點', hint: crossSchool || week.days.some((day) => day.meetings.some((meeting) => meeting.periods.length)) ? '鐘點依清大、陽明交大 115 學年度一般學期節次表。其他班次請查校方鐘點表。' : undefined, cell: scheduleCell, value: scheduleValue },
        { key: 'seats', label: '修課人數／名額', hint: '匯入時資料，非即時名額', chart: true, cell: seatsCell, value: seatsValue },
        { key: 'credits', label: '學分', cell: creditsCell, value: (item) => String(item.offering.credits ?? '—') },
        { key: 'requirement', label: '必選修', cell: requirementCell, value: (item) => requirement(item.offering) ?? '—' },
        { key: 'language', label: '授課語言', cell: languageCell, value: (item) => item.offering.language ?? '—' }
      ]
    },
    {
      key: 'course', title: '這門課的歷年資料', note: differencesOnly ? undefined : '同校同課號，合計各學期',
      rows: [
        { key: 'history', label: '開課紀錄', cell: historyCell, value: sameCourse, matchLabel: '同一門課' },
        { key: 'trend', label: '歷年修課人數', hint: trends.enrolled.hint || undefined, chart: true, cell: trendCell, value: sameCourse, matchLabel: '同一門課' },
        ...(showCapacity ? [{ key: 'capacity', label: '歷年名額', hint: ['名額是開放選課的上限，與人數分列、共用刻度', trends.capacity.hint].filter(Boolean).join('；'), chart: true, cell: capacityCell, value: sameCourse, matchLabel: '同一門課' }] : []),
        // The latest term is course-wide, but the link to a newer section depends on this offering.
        { key: 'latest', label: '最新學期', cell: latestCell, value: (item) => `${sameCourse(item)}|${newerTerm(item)}|${item.offering.active}`, matchLabel: '同一門課' }
      ]
    },
    {
      key: 'reviews', title: '評價來源', note: reviewNote,
      rows: [
        ...(noRatings ? [] : [{ key: 'ratings', label: '站內評價', cell: ratingsCell, value: sameCourse, matchLabel: '同一門課' }]),
        ...(noArticles ? [] : [{ key: 'external', label: '外站討論', cell: externalCell }]),
        { key: 'links', label: differencesOnly && oneCourse && !noRatings ? '評價與校方資料' : '校方資料', cell: linksCell }
      ]
    }
  ]);

  /**
   * Columns that share a value when not all do, e.g.「A、C 相同」 for two sections meeting at the same
   * time. Unpublished values ('—') never count as a match.
   */
  function matches(row: Row) {
    if (!row.value || items.length < 3) return [] as string[];
    const byValue = new Map<string, string[]>();
    items.forEach((item, index) => {
      const value = row.value!(item);
      if (value === '—') return;
      byValue.set(value, [...(byValue.get(value) ?? []), letters[index]]);
    });
    return [...byValue.values()].filter((group) => group.length > 1 && group.length < items.length).map((group) => group.join('、'));
  }

  /** 「同一門課」 is said once per group (in its header), not on every course-wide row. */
  function courseTag(rows: Row[]) {
    const row = rows.find((candidate) => candidate.matchLabel);
    if (!row || items.length < 2) return null;
    if (same(row)) return `全部${row.matchLabel}`;
    const pairs = matches(row);
    return pairs.length ? pairs.map((group) => `${group} ${row.matchLabel}`).join('；') : null;
  }

  // A colspan may only cover adjacent sections. The latest-term link can differ by section,
  // so use the row's own course key (including newerTerm and active for that row).
  function desktopCells(row: Row, group: Group) {
    const columns: { item: CompareItem; span: number }[] = [];
    for (const item of items) {
      const previous = columns.at(-1);
      if (previous && group.key === 'course' && row.value && row.value(previous.item) === row.value(item)) {
        previous.span++;
      } else columns.push({ item, span: 1 });
    }
    return columns;
  }

  /** Phone cells: columns with the same value share one cell (「A B」), in first-appearance order. */
  function cells(row: RowValues) {
    const shared = new Map<string, number[]>();
    const result: number[][] = [];
    items.forEach((item, index) => {
      const value = row.value?.(item);
      if (value === undefined || value === '—') return result.push([index]);
      const group = shared.get(value);
      if (group) group.push(index);
      else { const fresh = [index]; shared.set(value, fresh); result.push(fresh); }
    });
    return result;
  }

  /** 「不比這班」 changes only this view: say so, and offer the previous set back. */
  function dropped(index: number) {
    const previous = data.ids;
    // An undo notice: it stays until closed or the reader leaves the comparison (no 8-second timeout).
    const saved = data.shortlist.ids.includes(items[index].offering.id);
    shortlistUi.notify({ text: `已從這次比較拿掉 ${letters[index]}${saved ? '，它仍在候選清單' : ''}`, tone: 'done', undo: { label: '復原', run: () => { shortlistUi.dismiss(); void goto(compareHref(previous, differencesOnly)); } } });
  }
  let heading = $state<HTMLHeadingElement>();
  function compareQuery(at: string) {
    return new URLSearchParams(compareFields({ ids: data.ids, differences: differencesOnly, at }));
  }

  function courseLink(id: string, wide = false) {
    // Without enhancement the browser needs the fragment of the visible layout.
    const query = compareQuery(id);
    if (wide && !enhanced) query.set('link', 'wide-course');
    return `/courses/${id}?${query}`;
  }

  /** Back from a course or teacher: the link that was followed takes focus, at the same height on the screen. */
  function resumeAt({ target, id }: NonNullable<ReturnType<typeof returnedTo>>, name: string | undefined) {
    document.querySelectorAll(`.phone [data-${target}="${id}"]`).forEach(unfold);
    const links = [...document.querySelectorAll<HTMLElement>(`[data-${target}="${id}"]`)].filter((link) => link.getClientRects().length);
    const link = links.find((candidate) => candidate.textContent === name) ?? links[0];
    if (!link) return heading?.focus();
    if (target === 'key') {
      const previous = savedPosition(`key-${id}`);
      if (previous != null) scrollTo({ top: previous, behavior: 'instant' });
      else link.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (link.getBoundingClientRect().top < pinnedTop(link.closest('.key') ?? link)) {
        // Opened from the pinned bar: the names it listed are shown again, at the same place in the comparison.
        keyAway = keyOpen = true;
        void tick().then(() => bar?.querySelector<HTMLElement>(`[data-key="${id}"]`)?.focus({ preventScroll: true }));
        return;
      }
      link.focus({ preventScroll: true });
      return;
    }
    const top = savedPosition(`${target}-${id}`);
    if (top != null && top >= 0 && top < innerHeight - link.offsetHeight) scrollBy({ top: link.getBoundingClientRect().top - top, behavior: 'instant' });
    else link.scrollIntoView({ block: 'center', behavior: 'instant' });
    link.focus({ preventScroll: true });
  }

  /** Open every fold around an element. */
  function unfold(element: Element) {
    for (let fold = element.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) fold.open = true;
  }
  /** A jump to a folded part opens it on the way. */
  function jumps(node: HTMLElement) {
    const follow = ({ target }: Event) => {
      const link = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
      const part = link && document.getElementById(decodeURIComponent(link.hash.slice(1)));
      if (part) unfold(part);
    };
    node.addEventListener('click', follow);
    return () => node.removeEventListener('click', follow);
  }

  afterNavigate(({ from, type }) => {
    const linked = page.url.hash.startsWith('#p-') && document.getElementById(page.url.hash.slice(1));
    if (linked) unfold(linked);
    const returned = type === 'link' || type === 'enter' ? returnedTo(page.url.hash) : null;
    // The return links lead back to the comparison as it was left, like the browser's own Back button.
    if (returned || (page.url.hash === '#compare-plan' && (type === 'link' || type === 'enter'))) reopen(savedFolds(view()));
    if (returned) {
      if (returned.target === 'course') showCandidates = true;
      // After the router's own fragment handling, which runs in a timeout and would take the focus away.
      setTimeout(() => resumeAt(returned, from?.params?.name));
      return;
    }
    if (page.url.hash === '#compare-plan' && (type === 'link' || type === 'enter')) {
      setTimeout(() => {
        const link = document.getElementById('compare-plan');
        const top = savedPosition('compare-plan');
        if (link && top != null && top >= 0 && top < innerHeight - link.offsetHeight) scrollBy({ top: link.getBoundingClientRect().top - top, behavior: 'instant' });
        link?.focus({ preventScroll: true });
      });
      return;
    }
    // The columns were re-lettered: start reading again at the heading instead of a link that is gone.
    if ((type === 'link' || type === 'goto') && from?.url.pathname === '/shortlist/compare'
        && from.url.search !== page.url.search) heading?.focus();
  });

  function same(row: RowValues) {
    if (!row.value || items.length < 2) return false;
    const first = row.value(items[0]);
    // Nothing published anywhere is not a match either.
    if (first === '—') return false;
    return items.every((item) => row.value!(item) === first);
  }

  /**
   * Differences first: a plain row (no 「同一門課」 meaning) that is identical in every column folds into one
   * 「全部相同」 line at the end of its group, so the rows that decide lead. Course-wide rows shared by every
   * column stay as rows (their content is a chart, not a word).
   */
  function split(rows: Row[]) {
    // A clash or an open question points at the times, so they stay in full even when every section shares them.
    const kept = (row: Row) => row.key === 'schedule' && questioned;
    if (differencesOnly) return { shown: rows.filter((row) => !same(row) || kept(row)), folded: [] };
    const folded = rows.filter((row) => !row.matchLabel && same(row) && !kept(row));
    return { shown: rows.filter((row) => !folded.includes(row)), folded };
  }

  let hasMatches = $derived(groups.some((group) => group.rows.some(same)));
  /** Times that every section shares may fold into 「全部相同」, or leave the differences view: then nothing links to them. */
  let timesBelow = $derived(Object.values(split(groups[0].rows)).some((rows) => rows.some(({ key }) => key === 'schedule')));

  /** Phone: once the full key has scrolled away, one line of letters stays pinned. Jumps stop below it. */
  let barHeight = $state(0);
  let keyAway = $state(false);
  let keyOpen = $state(false);
  let bar = $state<HTMLElement>();
  /** Where pinned bars start: below the site header where that is pinned too. */
  const pinnedTop = (key: Element) => parseFloat(getComputedStyle(key).top) || 0;
  function watchKey(key: HTMLElement) {
    let observer: IntersectionObserver | undefined;
    // The line takes over as soon as the first names reach it, so no letter is ever left without one.
    // The large bottom margin counts a key below the fold as present: only passing the top matters.
    const watch = () => {
      observer?.disconnect();
      const top = pinnedTop(key);
      observer = new IntersectionObserver(() => {
        // Read now: an entry can predate the scroll that restores a returning reader's place.
        const box = key.getBoundingClientRect();
        keyAway = box.height > 0 && box.top < top;
        if (!keyAway) keyOpen = false;
      }, { rootMargin: `${-top}px 0px 1000000px 0px`, threshold: [0, 1] });
      observer.observe(key);
    };
    watch();
    addEventListener('resize', watch);
    return () => {
      observer?.disconnect();
      removeEventListener('resize', watch);
    };
  }
  function closeKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !keyOpen) return;
    keyOpen = false;
    bar?.querySelector('button')?.focus();
  }
</script>

{#snippet foldedLine(rows: Row[], phone = false)}
  <ul class="folded">
    {#each rows as row (row.key)}<li id={row.key === 'teacher' ? teacherAnchor(items[0].offering.id, !phone) : phone && row.key === 'schedule' ? 'p-schedule' : undefined}><span class="folded-label">{row.label}</span> {@render row.cell(items[0], !phone)}</li>{/each}
  </ul>
{/snippet}

{#snippet missingText(text = '未公布')}<span class="missing">{text}</span>{/snippet}

{#snippet teacherCell(item: CompareItem, wide = false)}
  {@const id = item.offering.id}
  {#each item.offering.instructors as name, index (name)}{#if index > 0}、{/if}<a class="teacher"
    href={`${instructorHref(item.offering.school, name)}?${compareQuery(id)}${wide && !enhanced ? '&link=wide-teacher' : ''}`} data-teacher={id}
    onclick={(event) => rememberPosition(teacherAnchor(id), event.currentTarget.getBoundingClientRect().top)}>{name}</a>{:else}{@render missingText('校方未公布教師')}{/each}
{/snippet}

{#snippet clockText(text: string)}{#each text.split(/(\d{2}:\d{2}–\d{2}:\d{2})/u) as part, i (i)}{#if i % 2}<span class="clock">{part}</span>{:else}{part}{/if}{/each}{/snippet}

<!-- A verified clock and 「鐘點未確認」 take the same place, so neither can be read as the other. -->
{#snippet meetingBody(meeting: Meeting, tag = '')}
  <span class="when">
    {#if meeting.pending}<span class="pending">{meeting.main}</span>{:else}<span class="known">{@render clockText(meeting.main)}</span>{/if}
    {#if meeting.periods.length}<span class="periods">第 {meeting.periods.join('、')} 節</span>{/if}
    {#if meeting.inferred}<span class="inferred">原文推讀</span>{/if}
  </span>
  {#if tag || meeting.location}
    <span class="where">
      {#if tag}<span class="section-tag" aria-hidden="true">{tag}</span>{/if}
      {#if meeting.location}<span class="room"><span class="sr-only">地點 </span>{meeting.location}</span>{/if}
    </span>
  {/if}
{/snippet}

{#snippet unlistedText(text: string | null)}{#if text}{@render clockText(text)}{:else}{@render missingText('校方未公布上課時間')}{/if}{/snippet}

{#snippet weekIdentity(index: number)}
  <span class="identity">
    <span class="letter small">{letters[index]}</span>
    <span class="cell-name" aria-hidden="true">{tags[index]}</span>
    <span class="sr-only">{offeringLabel(items[index].offering)}</span>
  </span>
{/snippet}

<!-- Phone: one block per weekday, one line per section meeting that day. -->
{#snippet weekList()}
  <ul class="week">
    {#each week.days as day (day.day)}
      <li class="day">
        <strong class="day-name">{weekday(day.day)}</strong>
        <div class="day-body">
          <ul class="meets">
            {#each day.meetings as meeting, i (i)}
              <li class="meet">{@render weekIdentity(meeting.index)}<div class="meet-body">{@render meetingBody(meeting, sectionTag(items[meeting.index]))}</div></li>
            {/each}
          </ul>
          {#each dayNotes(day) as note (note)}<p class="day-note">{note}</p>{/each}
        </div>
      </li>
    {/each}
    {#if week.unlisted.length}
      <li class="day unlisted">
        <span class="day-name"><span class="sr-only">沒有列出星期</span></span>
        <ul class="meets day-body">
          {#each week.unlisted as { index, text }, i (i)}
            {@const tag = sectionTag(items[index])}
            <li class="meet">{@render weekIdentity(index)}<div class="meet-body"><span class="when">{@render unlistedText(text)}</span>{#if tag}<span class="where"><span class="section-tag" aria-hidden="true">{tag}</span></span>{/if}</div></li>
          {/each}
        </ul>
      </li>
    {/if}
  </ul>
{/snippet}

<!-- Table: one row per weekday, so the same day lines up across the columns. -->
{#snippet weekRows(row: Row)}
  {#each week.days as day, n (day.day)}
    <tr class="week-row">
      <th scope="row">
        {#if n === 0}<span class="week-label">{row.label}{#if same(row)}<span class="same-tag">全部相同</span>{/if}{#each matches(row) as group (group)}<span class="match-tag">{group} 相同</span>{/each}</span>{:else}<span class="sr-only">{row.label} </span>{/if}
        <strong class="day-name">{weekday(day.day)}</strong>
        {#each dayNotes(day) as note (note)}<span class="day-note">{note}</span>{/each}
      </th>
      {#each items as item, index (item.offering.id)}
        {#if listed.has(index)}
          {@const meetings = day.meetings.filter((meeting) => meeting.index === index)}
          <td>
            {#each meetings as meeting, i (i)}<div class="meet-body">{@render meetingBody(meeting)}</div>{:else}<span class="missing">無已知時段</span>{/each}
          </td>
        {:else if n === 0}
          <td rowspan={week.days.length + (otherTimes ? 1 : 0)}>
            {#each week.unlisted.filter((entry) => entry.index === index) as { text }, i (i)}<div>{@render unlistedText(text)}</div>{/each}
          </td>
        {/if}
      {/each}
    </tr>
  {/each}
  {#if otherTimes}
    <tr class="week-row">
      <th scope="row"><span class="sr-only">{row.label} </span>未列星期的時間</th>
      {#each items as item, index (item.offering.id)}
        {#if listed.has(index)}
          <td>{#each week.unlisted.filter((entry) => entry.index === index) as { text }, i (i)}<div>{@render unlistedText(text)}</div>{:else}<span class="missing">無</span>{/each}</td>
        {/if}
      {/each}
    </tr>
  {/if}
  {#if row.hint}<tr class="same-line week-hint"><td colspan={items.length + 1}>{row.hint}</td></tr>{/if}
{/snippet}

{#snippet scheduleCell(item: CompareItem)}
  {@const slots = comparisonSlots(item)}
  {#if slots.length}
    <ul class="lines">
      {#each slots as { time, location }, index (index)}
        <li>
          {@render clockText(time)}
          {#if location}<span class="room">地點 {location}</span>{/if}
        </li>
      {/each}
    </ul>
  {:else}{@render missingText('校方未公布上課時間')}{/if}
{/snippet}

{#snippet creditsCell(item: CompareItem)}
  {#if item.offering.credits != null}<span class="num">{displayValue(item.offering.credits)}</span> 學分{:else}{@render missingText()}{/if}
{/snippet}

{#snippet requirementCell(item: CompareItem)}
  {requirement(item.offering) ?? ''}{#if !requirement(item.offering)}{@render missingText()}{/if}
{/snippet}

{#snippet languageCell(item: CompareItem)}
  {item.offering.language ?? ''}{#if !item.offering.language}{@render missingText()}{/if}
{/snippet}

{#snippet seatsCell(item: CompareItem)}
  <SeatFigure enrolled={item.seats.enrolled} capacity={item.seats.capacity} />
{/snippet}

{#snippet historyCell(item: CompareItem)}
  {@const course = item.course}
  <span class="num">{course.terms}</span> 期{#if course.terms > 1}<span class="sub mono">{course.firstTerm}–{course.lastTerm}</span>{:else}<span class="sub mono">{course.firstTerm}</span>{/if}
  <span class="sub">共 {displayValue(course.offerings)} 班・<span class="mono">{course.courseCode}</span></span>
{/snippet}

{#snippet bars(points: Point[], metric: Metric)}
  {@const slots = trendSlots(axis, points, metric)}
  {@const blanks = slots.filter((slot) => slot.state === 'none')}
  <!-- Same terms, width and top line in every column; the axis labels name the shared axis, not this course's own span. -->
  <span class="trend" style:--n={axis.length}>
    <span class="bar-top" aria-hidden="true">{topLabel(metric)}</span>
    <span class="bars" class:capacity={metric === 'capacity'} role="img" aria-label={barsLabel(points, metric)}>
      {#each slots as { term, state, value } (term)}
        <span class="slot {state}" title={`${term}：${state === 'none' ? '沒有紀錄' : state === 'unpublished' ? '未公布' : `${displayValue(value)} ${units[metric]}`}`}>
          {#if state === 'value'}<span class="bar" style:block-size={`${(100 * (value ?? 0)) / trendMax}%`}></span>
          {:else if state === 'zero'}0{:else if state === 'unpublished'}·{/if}
        </span>
      {/each}
    </span>
    <span class="bar-axis mono" aria-hidden="true"><span>{axis[0]}</span>{#if axis.length > 1}<span>{axis.at(-1)}</span>{/if}</span>
  </span>
  <!-- The exact value of every term, for touch and keyboard readers (the bars' titles need a mouse). -->
  {#if axis.length > 1}
    <details class="series-data">
      <summary>逐期數值</summary>
      <ul class="ui-tabular">
        {#each points as point (point.term)}{@const value = point[metric]}<li><span class="mono">{point.term}</span> {value == null ? '未公布' : `${displayValue(value)} ${units[metric]}`}</li>{/each}
      </ul>
      {#if blanks.length}<p class="blank-terms">沒有紀錄：{blanks.map((slot) => slot.term).join('、')}</p>{/if}
    </details>
  {/if}
{/snippet}

{#snippet trendCell(item: CompareItem)}
  {@const course = item.course}
  {#if course.enrolledTotal != null}
    {@render bars(course.series, 'enrolled')}
    <span class="sub">累計 <span class="num">{displayValue(course.enrolledTotal)}</span> 人次・{course.enrolledTerms}/{course.terms} 期有公布</span>
  {:else}{@render missingText(course.capacityTotal != null ? '未公布人數，名額見下列' : '歷年人數與名額都未公布')}{/if}
{/snippet}

{#snippet capacityCell(item: CompareItem)}
  {@const course = item.course}
  {#if course.capacityTotal != null}
    {@render bars(course.series, 'capacity')}
    <span class="sub">累計 <span class="num">{displayValue(course.capacityTotal)}</span> 個名額・{course.capacityTerms}/{course.terms} 期有公布</span>
  {:else}{@render missingText('歷年名額未公布')}{/if}
{/snippet}

{#snippet latestCell(item: CompareItem)}
  {@const course = item.course}
  {@const newer = newerTerm(item)}
  {#if !course.latestActiveTerm}{@render missingText('目前沒有開課中的班次')}
  {:else if newer && course.latestActiveOfferingId}
    <span class="mono">{newer}</span> 有 {course.latestActiveSections} 班<a class="sub-link" href={`/courses/${course.latestActiveOfferingId}`}>看最新班次 →</a>
  {:else}<span class="mono">{course.latestActiveTerm}</span>・該學期共 {course.latestActiveSections} 班{#if !item.offering.active}<span class="sub">本班已下架</span>{/if}{/if}
{/snippet}

{#snippet ratingsCell(item: CompareItem, wide = false)}
  {#if item.ratings.count > 0}
    <span class="num">★ {averageScore(item.ratings.average)}</span><span class="sub">{item.ratings.count} 則評價（整門課）</span>
    <a class="sub-link" href={`${courseLink(item.offering.id, wide)}#ratings`}>看評價 →</a>
  {:else}{@render missingText('還沒有站內評價')}{/if}
{/snippet}

{#snippet externalCell(item: CompareItem, wide = false)}
  {@const total = articleCount(item)}
  {#if total > 0}
    {#each item.external.sources as source (source.source)}<span class="num">{source.count}</span> 篇 {source.sourceLabel.replace(/\s*批踢踢$/u, '')}{/each}
    {#if item.offering.instructors.length}<span class="sub">其中 {item.external.teacherPosts} 篇提到本班教師</span>{/if}
    <a class="sub-link" href={`${courseLink(item.offering.id, wide)}#external-reviews`}>看文章 →</a>
  {:else if item.external.indexed}{@render missingText('已收錄該校看板，沒有找到這門課的文章')}
  {:else}{@render missingText('沒有收錄這所學校的評價看板')}{/if}
{/snippet}

{#snippet linksCell(item: CompareItem, wide = false)}
  <span class="links">
    {#if differencesOnly && oneCourse && item.ratings.count > 0}
      <a href={`${courseLink(item.offering.id, wide)}#ratings`}>看評價 →</a>
    {/if}
    {#if !isHttpUrl(item.offering.sourceUrl) && !(item.offering.syllabusUrl && isHttpUrl(item.offering.syllabusUrl))}
      {@render missingText('未提供校方連結')}
    {/if}
    {#if isHttpUrl(item.offering.sourceUrl)}<a href={item.offering.sourceUrl} target="_blank" rel="noopener noreferrer">校方課程頁<span aria-hidden="true"> ↗</span><span class="sr-only">（外部網站）</span></a>{/if}
    {#if item.offering.syllabusUrl && isHttpUrl(item.offering.syllabusUrl)}<a href={item.offering.syllabusUrl} target="_blank" rel="noopener noreferrer">課綱<span aria-hidden="true"> ↗</span><span class="sr-only">（外部網站）</span></a>{/if}
  </span>
{/snippet}

{#snippet phoneValues(row: RowValues, showSection = false, anchors = false)}
  {#if same(row)}
    <div class="p-cell only" class:chart={row.chart}>{@render row.cell(items[0])}</div>
  {:else}
    <dl>
      {#each cells(row) as group (group.join())}
        <div class="p-cell" class:chart={row.chart} id={anchors ? teacherAnchor(items[group[0]].offering.id) : undefined}>
          <dt>
            {#each group as index (index)}
              <span class="identity">
                <span class="letter small">{letters[index]}</span>
                <span class="cell-name" aria-hidden="true">{tags[index]}</span>
                {#if showSection}
                  {@const o = items[index].offering}
                  <span class="section-tag" aria-hidden="true">{schoolShort(o.schoolName)} {o.classCode ?? ''}</span>
                {/if}
                <span class="sr-only">{offeringLabel(items[index].offering)}</span>
              </span>
            {/each}
          </dt>
          <dd>{@render row.cell(items[group[0]])}</dd>
        </div>
      {/each}
    </dl>
  {/if}
{/snippet}

{#snippet candidate(item: CompareItem, index: number, phone = false)}
  {@const id = item.offering.id}
  {@const shortName = schoolShort(item.offering.schoolName)}
  <div class="cand-box" class:two-actions={canAdd(id) && items.length > 2}>
  <span class="letter" aria-hidden="true">{letters[index]}</span>
  <span class="cand-text">
    <a class="cand-title" id={courseAnchor(id, !phone)} data-course={id} href={courseLink(id, !phone)}
      onclick={(event) => rememberPosition(courseAnchor(id), event.currentTarget.getBoundingClientRect().top)}><span class="sr-only">{letters[index]}：</span>{item.offering.title}</a>
    <span class="cand-school">
      <a href={schoolHref(item.offering.school)}>
        <span class="long-school">{item.offering.schoolName}</span>
        <span class="short-school">{shortName}{#if shortName !== item.offering.schoolName}<span class="sr-only">（{item.offering.schoolName}）</span>{/if}</span>
      </a>
    </span>
    <span class="cand-code"><span class:common-term={terms.length === 1}><span class="mono token">{item.offering.term}</span>・</span><span class="token"><span class="mono">{item.offering.courseCode}</span>{#if item.offering.classCode}・{/if}</span>{#if item.offering.classCode}<span class="token">班次 <span class="mono">{item.offering.classCode}</span></span>{/if}</span>
    {#if (item.offering.isDemo && !allDemo) || !item.offering.active}
      <span class="badges">{#if item.offering.isDemo && !allDemo}<Badge label="示範" tone="demo" />{/if}{#if !item.offering.active}<Badge label="已下架" tone="inactive" />{/if}</span>
    {/if}
  </span>
  <!-- 「加入」 saves an unsaved section and leaves the view alone; 「不比這班」 changes only the view. -->
  {#if canAdd(id) || items.length > 2}
    <span class="cand-actions">
      {#if canAdd(id)}<ShortlistToggle {id} size="compact" label={`${letters[index]}（${offeringLabel(item.offering)}）`} />{/if}
      {#if items.length > 2}<a class="drop" href={without(id)} onclick={() => dropped(index)} aria-label={`不比這班：${letters[index]}（${offeringLabel(item.offering)}），不會更動候選清單`}>不比<span>這班</span></a>{/if}
    </span>
  {/if}
  </div>
{/snippet}

<!-- What limits the comparison. Wide screens read it first; phones after the answers it is about. -->
{#snippet caveats()}
  {#if notes.length}
    <!-- Conflicts and withdrawn sections always stay visible, even if other notes are folded. -->
    <section class="notes" aria-label="比較前先看：資料口徑不同的地方">
      {#if warnings.length}
        <ul>
          {#if overlapping.length}
            <li class="warn">{overlapping.join('；')}上課時間重疊。請核對<a href="#p-schedule" class="on-phone">對應時段</a><span class="on-wide">下方時段</span>與實際上課週次。</li>
          {/if}
          {#each warnings as note}
            <li class="warn">
              {#if note.kind === 'different_schools'}跨校比較：節次、學分與人數統計方式不同。
              {:else if note.kind === 'different_terms'}班次來自不同學期（{note.terms.join('、')}），人數與名額的統計時間不同。
              {:else}{noteText(note, named, items)}{/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if info.length}
        <details bind:open={notesOpen}>
          <summary><h2>比較資料說明<span class="notes-count">（{info.length} 項）</span></h2></summary>
          <ul>
            {#each info as note}<li>{noteText(note, named, items)}</li>{/each}
          </ul>
        </details>
      {/if}
    </section>
  {/if}
{/snippet}

<svelte:head>
  <title>{items.length ? `比較 ${items.length} 個班次` : '比較候選班次'}｜UniCourse</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<div class="compare-page" {@attach jumps}>
  <nav class="back" aria-label="返回">
    {#if needsCandidates}
      <a class="on-wide" href="#compare-save-wide">加入候選再換班 ↓</a>
      <a class="on-phone" href="#compare-save" onclick={() => showCandidates = true}>加入候選再換班 ↓</a>
    {:else}
      <a href={changeHref}><span aria-hidden="true">←</span> 候選清單</a>
    {/if}
    <SearchReturnLink fallback={items.length >= 2 || data.error ? { href: '/#course-search', label: '去查課' } : undefined} />
  </nav>
  <header class="head">
    <div class="heading">
      <h1 tabindex="-1" bind:this={heading}>{items.length >= 2 ? `並排比較 ${items.length} 個班次` : '比較候選班次'}</h1>
      {#if enhanced && (hasMatches || differencesOnly)}
        <button class="button filter" onclick={toggleDifferences}>
          {differencesOnly ? '顯示全部' : '只看差異'}
        </button>
      {:else if hasMatches || differencesOnly}
        <a class="button filter" href={compareHref(data.ids, !differencesOnly)}>{differencesOnly ? '顯示全部' : '只看差異'}</a>
      {/if}
    </div>
    {#if sharedTitle}
      <p class="shared-title"><strong>{sharedTitle}</strong>{#if !crossSchool}<span>{items[0].offering.schoolName}</span>{/if}</p>
    {/if}
    {#if allDemo || (items.length && !unsaved.length && !data.shortlist.unavailable)}
      <p class="stored">
        {#if allDemo}<Badge label="全為示範資料" tone="demo" />{/if}
        {#if !unsaved.length && !data.shortlist.unavailable}
          <span class="on-wide">{data.shortlist.source === 'account' ? `候選清單存在帳號 @${data.user?.username ?? ''}` : '候選清單存在這個瀏覽器（未登入）'}</span>
        {/if}
      </p>
    {/if}
  </header>

  {#if data.error}
    <ErrorState level={2} title="暫時無法取得比較資料" description="請稍後再試，或回候選清單換班。" retryHref={`/shortlist/compare${page.url.search}`} />
    {#if offline}
      {@const absent = data.ids.flatMap((id, index) => offline.savedAt.has(id) ? [] : [index + 1])}
      <OfflineList list={offline} title={`上次讀到的班次摘要（${offline.items.length}／${data.ids.length} 班）`}
        note={`${data.requested > data.ids.length ? '只比較前 4 班。' : ''}${absent.length ? `第 ${absent.join('、')} 筆沒有摘要。` : ''}教師和上課時間可能已變動，最新名額與修課人數請等連線恢復後再查。`} />
    {/if}
  {:else if items.length < 2}
    <div class="empty">
      <h2>{items.length === 1 ? '再選一班才能比較' : '選 2–4 班來比較'}</h2>
      <p>{missing > 0 ? `有 ${missing} 個班次已找不到。` : ''}到候選清單勾選 2–4 個班次，或在搜尋結果按「加入候選」。</p>
      <div class="empty-actions"><a class="button primary" href="/shortlist">到候選清單</a><a class="button" href="/#course-search">去查課</a></div>
    </div>
  {:else}
    {#if data.shortlist.unavailable}
      <p class="limit-note">暫時無法確認哪些班次已存到帳號，仍可查看這次比較。</p>
    {:else if unsaved.length}
      <p class="limit-note">其中 {unsaved.length} 班未加入候選（{unsaved.join('、')}）。{#if !needsCandidates}<a class="on-phone" href="#compare-sections">去加入 ↓</a>{/if}</p>
    {:else if addedHere}
      <p class="limit-note done">這次比較的 {items.length} 班都已在候選清單。</p>
    {/if}
    {#if data.requested > items.length + missing || missing > 0}
      <p class="limit-note">{data.requested > data.ids.length ? `一次最多比較 ${data.ids.length} 班，只顯示前 ${data.ids.length} 班。` : ''}{missing > 0 ? `有 ${missing} 個班次已找不到，沒有列出。` : ''}</p>
    {/if}
    <div class="desktop">
      {#if needsCandidates}<p class="limit-note save-hint" id="compare-save-wide" tabindex="-1">先在要保留的班次旁按「加入」，再換班。</p>{/if}
      {#if verdict.length}
        <!-- The answer first; the table below is where it comes from. -->
        <div class="verdict">
          <strong id="verdict-title">時段</strong>
          <ul aria-labelledby="verdict-title">{#each verdict as { tone, text } (text)}<li class={tone}>{text}</li>{/each}</ul>
        </div>
      {/if}
      {@render caveats()}
      <div class="table-scroll" role="region" aria-label="班次比較表">
        <table class="grid">
          <caption class="sr-only">並排比較 {items.length} 個班次；欄是班次，列是比較項目</caption>
          <thead>
            <tr>
              <th scope="col" class="corner">比較項目</th>
              {#each items as item, index (item.offering.id)}<th scope="col" class="cand">{@render candidate(item, index)}</th>{/each}
            </tr>
          </thead>
          {#each groups as group (group.key)}
            {@const parts = split(group.rows)}
            <tbody>
              <tr class="group"><th scope="rowgroup" colspan={items.length + 1}>{group.title}{#if courseTag(group.rows)}<span class="match-tag">{courseTag(group.rows)}</span>{/if}{#if group.note}<span class="group-note">{group.note}</span>{/if}</th></tr>
              {#if !parts.shown.length && !parts.folded.length}
                <tr class="same-line"><td colspan={items.length + 1}>這組項目全部相同</td></tr>
              {/if}
              {#each parts.shown as row (row.key)}
                {#if row.key === 'schedule' && week.days.length}
                  {@render weekRows(row)}
                {:else}
                  {@const allSame = same(row)}
                  {@const pairs = matches(row)}
                  <tr class:same={allSame}>
                    <th scope="row">{row.label}{#if !row.matchLabel}{#if allSame}<span class="same-tag">全部{row.matchLabel ?? '相同'}</span>{/if}{#each pairs as group (group)}<span class="match-tag">{group} {row.matchLabel ?? '相同'}</span>{/each}{/if}{#if row.hint}<span class="row-hint">{row.hint}</span>{/if}</th>
                    {#each desktopCells(row, group) as { item, span } (item.offering.id)}
                      <td id={row.key === 'teacher' ? teacherAnchor(item.offering.id, true) : undefined} colspan={span} class:shared={span > 1} style:--span={span}>{@render row.cell(item, true)}</td>
                    {/each}
                  </tr>
                {/if}
              {/each}
              {#if parts.folded.length}
                <tr class="same-line">
                  <th scope="row">全部相同<span class="row-hint">{parts.folded.length} 項，各班一樣</span></th>
                  <td colspan={items.length}>{@render foldedLine(parts.folded)}</td>
                </tr>
              {/if}
            </tbody>
          {/each}
        </table>
      </div>
    </div>

    <div class="phone" class:enhanced class:inline-labels={legend.some((name) => name.length > 18)} style:--key-height={enhanced ? `${barHeight}px` : undefined}>
      {#if enhanced}
        <!-- svelte-ignore a11y_no_static_element_interactions (Escape closes the panel its own button opens.) -->
        <div class="key-bar" class:shown={keyAway} bind:this={bar} onkeydown={closeKey}>
          <div class="key-panel">
            <button type="button" aria-expanded={keyOpen} bind:offsetHeight={barHeight} onclick={() => keyOpen = !keyOpen}>
              {#each tags as name, index (index)}<span class="bar-item"><span class="letter tiny">{letters[index]}</span><span class="bar-name">{name}</span></span>{/each}
              <span class="sr-only">{keyOpen ? '收合' : '展開'}班次全名</span>
              <span class="bar-more" aria-hidden="true">{keyOpen ? '▴' : '▾'}</span>
            </button>
            {#if keyOpen}
              <ul>
                {#each items as item, index (item.offering.id)}
                  {@const id = item.offering.id}
                  <li><a data-key={id} href={`${courseLink(id)}&link=key`} onclick={() => rememberPosition(`key-${id}`, scrollY)}><span class="letter tiny">{letters[index]}</span><span>{offeringLabel(item.offering)}</span></a></li>
                {/each}
              </ul>
            {/if}
          </div>
        </div>
      {/if}
      <!-- The names in full, once. Without JavaScript they stay pinned; otherwise the one-line bar below takes over,
           so the letters are never left unexplained. Names half under that bar cannot be tapped by mistake. Large text names every value instead (see the styles). -->
      <ul class="key" aria-label="班次代號" inert={keyAway} {@attach watchKey}>
        {#each items as item, index (item.offering.id)}
          {@const id = item.offering.id}
          <li>
            <a id={`key-${id}`} data-key={id} href={`${courseLink(id)}&link=key`} title={offeringLabel(item.offering)}
              onclick={() => rememberPosition(`key-${id}`, scrollY)}>
              <span class="letter tiny">{letters[index]}</span><span class="legend-name">{legend[index]}</span>
              <span class="sr-only">，查看{offeringLabel(item.offering)}</span>
            </a>
          </li>
        {/each}
      </ul>
      <!-- The deciding facts side by side, so four sections compare without remembering letters down the page. -->
      <!-- svelte-ignore a11y_no_redundant_roles (Large text lays the cells out as a grid, and Safari then drops the table semantics.) -->
      <table class="glance ui-tabular" role="table" id="compare-glance" tabindex="-1">
        <caption>重點對照</caption>
        <thead><tr role="row"><td></td>{#each items as item, index (item.offering.id)}<th role="columnheader" scope="col"><span class="letter tiny" aria-hidden="true">{letters[index]}</span><span class="cell-name" aria-hidden="true">{tags[index]}</span><span class="sr-only">{letters[index]} {offeringLabel(item.offering)}</span></th>{/each}</tr></thead>
        <tbody>
          {#if verdict.length}
            <tr role="row" class="together"><th role="rowheader" scope="row">{#if timesBelow}<a href="#p-schedule">時段<span class="sr-only">，看各日時段</span> <span aria-hidden="true">↓</span></a>{:else}時段{/if}</th><td role="cell" colspan={items.length}>
              {#each verdict as { tone, text } (text)}<span class={tone}>{text}</span>{/each}
            </td></tr>
          {/if}
          {#each glance as row (row.label)}
            <tr role="row" class:shared={sharedValue(row)} id={row.key === 'teacher' && covered.has('teacher') ? 'p-teacher' : undefined}><th role="rowheader" scope="row">{#if more.has(row.key)}<a href={more.get(row.key)}>{row.label}<span aria-hidden="true">↓</span></a>{:else}{row.label}{/if}</th>{#each row.cells as cell, index (index)}
              {@const id = items[index].offering.id}
              <td role="cell" data-letter={letters[index]} data-name={tags[index]} class:warn={cell.warn} class:missing={cell.missing} id={row.key === 'teacher' && covered.has('teacher') ? teacherAnchor(id) : undefined}>
                {#if row.key === 'teacher' && covered.has('teacher') && !cell.missing}{@render teacherCell(items[index])}{:else}<span class="fact">{#each cell.text.split(row.key === 'days' ? /(?<=[、\n])|(?=–)/u : /(?<=／)/u) as part, i (i)}{#if i}<wbr>{/if}{#if row.key === 'days'}<span class="unit">{part}</span>{:else}{part}{/if}{/each}{#if cell.note}{' '}<small>{cell.note}</small>{/if}</span>{/if}
              </td>
            {/each}</tr>
          {/each}
        </tbody>
      </table>
      {@render caveats()}
      {#each groups as group (group.key)}
        {@const parts = split(group.rows.filter((row) => !covered.has(row.key)))}
        {@const fold = group.key === 'reviews' || (group.key === 'course' && parts.shown.some((row) => row.key === 'history'))}
        <section class="p-group" aria-labelledby={fold ? `${group.key}-title` : `p-${group.key}`}>
          {#snippet title()}<h2 {...(fold ? { id: `${group.key}-title` } : { id: `p-${group.key}`, tabindex: -1 })}>{group.title}{#if courseTag(group.rows)}<span class="match-tag">{courseTag(group.rows)}</span>{/if}{#if group.note}<span class="group-note">{group.note}</span>{/if}</h2>{/snippet}
          {#snippet fullRows()}
            {#if !parts.shown.length && !parts.folded.length}
              <div class="p-row">{group.rows.every(same) ? '這組項目全部相同' : '差異都在上方的重點對照'}</div>
            {/if}
            {#each parts.shown as row (row.key)}
              {@const allSame = same(row)}
              {@const pairs = matches(row)}
              <div class="p-row" class:brief={['teacher', 'credits', 'requirement', 'language'].includes(row.key)} class:same={allSame} {...(row.key === 'schedule' ? {} : { id: `p-${row.key}`, tabindex: -1 })}>
                {#if row.key === 'schedule' || row.key === 'seats'}<a class="jump-back" href="#compare-glance">回重點對照 ↑</a>{/if}
                {#snippet heading()}<h3>{row.label}{#if !row.matchLabel}{#if allSame}<span class="same-tag">全部{row.matchLabel ?? '相同'}</span>{/if}{#each pairs as group (group)}<span class="match-tag">{group} {row.matchLabel ?? '相同'}</span>{/each}{/if}{#if row.hint && row.key !== 'schedule'}<span class="row-hint">{row.hint}</span>{/if}</h3>{/snippet}
                {#if row.key === 'schedule'}
                  <!-- The glance table says whether they meet. A clash opens the times it is about. -->
                  <details class="fold" open={differencesOnly || items.length === 2 || meets}>
                    <summary>{@render heading()}</summary>
                    <!-- The jump lands inside: browsers open a fold around a fragment by themselves, also without scripting. -->
                    <div id="p-schedule" tabindex="-1">
                      {@render weekList()}
                      <!-- The source of the clocks follows them: the times themselves come first. -->
                      {#if row.hint}<p class="row-hint week-source">{row.hint}</p>{/if}
                    </div>
                  </details>
                {:else if row.key === 'seats'}
                  <!-- The numbers are in the glance table: this adds the bars, for whoever wants them. -->
                  <details class="fold" open={differencesOnly || items.length === 2}>
                    <summary>{@render heading()}</summary>
                    {@render phoneValues(row, crossSchool)}
                  </details>
                {:else}
                  {@render heading()}
                  {@render phoneValues(row, false, row.key === 'teacher')}
                {/if}
              </div>
            {/each}
            {#if parts.folded.length}
              <div class="p-row p-same">
                <h3>全部相同<span class="row-hint">{parts.folded.length} 項，各班一樣</span></h3>
                {@render foldedLine(parts.folded, true)}
              </div>
            {/if}
          {/snippet}
          {#if fold}
            <!-- The jump target is inside, so that a browser without scripting opens the fold around it. -->
            <details class="p-fold">
              <summary>{@render title()}</summary>
              <div id={`p-${group.key}`} tabindex="-1">{@render fullRows()}</div>
            </details>
          {:else}
            {@render title()}
            {@render fullRows()}
          {/if}
        </section>
      {/each}
      <!-- Full names, course links and the add/drop actions follow the values they would push off the first screen. -->
      <section class="p-group" aria-labelledby="sections-title">
        <details class="p-fold" bind:open={showCandidates}>
        <summary><h2 id="sections-title">班次資訊與操作<span class="group-note">完整名稱、學校頁{items.length > 2 ? '、不比這班' : ''}</span></h2></summary>
        <div id="compare-sections" tabindex="-1">
        {#if needsCandidates}<p class="p-row save-hint" id="compare-save" tabindex="-1">先在要保留的班次旁按「加入」，再換班。</p>{/if}
        <ol class="cands" id="compare-candidates" aria-label="比較的班次">
          {#each items as item, index (item.offering.id)}<li class="cand">{@render candidate(item, index, true)}</li>{/each}
        </ol>
        </div>
        </details>
      </section>
    </div>
    <!-- After a long comparison (phones especially) the next steps are here too, not only at the top. -->
    <nav class="back bottom" aria-label="比較完之後">
      {#if needsCandidates}
        <a class="on-wide" href="#compare-save-wide">先加入要保留的班次再換班 ↑</a>
        <a class="on-phone" href="#compare-save" onclick={() => showCandidates = true}>先加入要保留的班次再換班 ↑</a>
      {:else}
        <a href={changeHref}><span aria-hidden="true">←</span> 回候選清單換班</a>
      {/if}
      {#if canPlan}<a id="compare-plan" href={planHref} onclick={(event) => rememberPosition('compare-plan', event.currentTarget.getBoundingClientRect().top)}>用候選清單排課 →</a>{/if}
      <SearchReturnLink fallback={{ href: '/#course-search', label: '去查課' }} />
    </nav>
  {/if}
</div>

<style>
  .compare-page { container: comparison / inline-size; display: grid; grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; gap: var(--space-4); min-width: 0; }
  .back { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); }
  .back > a { display: inline-flex; align-items: center; gap: var(--space-1); min-block-size: var(--target-min); font-size: var(--t-base); font-weight: 500; text-decoration: none; }
  .back > a:hover { text-decoration: underline; }
  .back.bottom { padding-block-start: var(--space-3); border-block-start: 1px solid var(--line); }
  .heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-1); }
  .heading .filter { font-size: var(--t-sm); cursor: pointer; }
  .head h1 { margin: 0; font-size: var(--t-2xl); line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); }
  .limit-note { margin: 0; padding-inline-start: var(--space-3); border-inline-start: 3px solid var(--warn); color: var(--ink-2); font-size: var(--t-base); }
  .limit-note.done { border-inline-start-color: var(--up); }
  .notes { padding: var(--space-1) var(--space-4); border: 1px solid color-mix(in srgb, var(--info) 30%, var(--line)); border-radius: var(--radius-panel); background: color-mix(in srgb, var(--info) 5%, var(--panel-raised)); }
  .notes h2 { display: inline; margin: 0; font-size: var(--t-base); }
  .notes summary { display: flex; align-items: center; gap: var(--space-2); min-block-size: var(--target-min); cursor: pointer; list-style: none; }
  .notes summary::-webkit-details-marker { display: none; }
  .notes summary::before { content: '▸'; color: var(--muted); transition: transform 120ms; }
  .notes details[open] summary::before { transform: rotate(90deg); }
  .notes summary:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .notes-count { color: var(--muted); font-weight: 450; }
  .notes details[open] ul { margin-block-end: var(--space-1); }
  .notes ul { display: grid; gap: var(--space-1); margin: 0; padding-inline-start: var(--space-5); color: var(--ink-2); font-size: var(--t-base); }
  .notes li.warn { color: var(--ink); font-weight: 600; }
  .notes li.warn::marker { color: var(--warn); }
  .empty { padding: var(--space-8) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); text-align: center; }
  .empty h2 { margin: 0; font-size: var(--t-lg); }
  .empty p { margin: var(--space-2) 0 var(--space-4); color: var(--ink-2); font-size: var(--t-base); }
  .empty-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-2); }
  .button { display: inline-flex; align-items: center; justify-content: center; min-block-size: var(--target-min); padding-inline: var(--space-3); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--brand-ink); font-weight: 500; text-decoration: none; }
  .button.primary { font-weight: 650; border-color: var(--brand); background: var(--brand); color: var(--on-brand); }

  .letter { display: inline-grid; place-items: center; flex: none; inline-size: 1.75rem; block-size: 1.75rem; border-radius: 50%; background: var(--brand); color: var(--on-brand); font-weight: 750; font-size: var(--t-base); }
  .letter.small { inline-size: 1.5rem; block-size: 1.5rem; font-size: var(--t-sm); }
  .cand-box { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-1) var(--space-2); align-items: start; }
  .cand-box .cand-actions { grid-column: 2; }
  .cand-text { display: grid; gap: 2px; min-width: 0; }
  .cand-title, .cand-school a { display: inline-flex; align-items: center; min-block-size: max(24px, 1.5rem); }
  .cand-title { font-size: var(--t-md); font-weight: 700; line-height: var(--leading-tight); text-decoration: none; }
  .cand-title:hover { text-decoration: underline; }
  .cand-school a { color: var(--ink); font-weight: 500; text-decoration: none; }
  .cand-school a:hover { text-decoration: underline; }
  .short-school { display: none; }
  .cand-code { color: var(--muted); font-size: var(--t-sm); font-weight: 450; }
  .badges { display: flex; flex-wrap: wrap; gap: var(--space-1); }
  .cand-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); }
  .drop { display: inline-flex; align-items: center; min-block-size: var(--target-min); padding-inline: var(--space-1); color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
  .mono { font-family: var(--font-mono); }
  .num { font-weight: 700; font-variant-numeric: tabular-nums; }
  .missing { color: var(--muted); font-size: var(--t-sm); }
  .sub { display: block; color: var(--muted); font-size: var(--t-sm); }
  .sub-link { display: inline-flex; align-items: center; min-block-size: 2rem; font-size: var(--t-sm); font-weight: 500; }
  .sub + .sub-link { display: flex; }
  .lines { margin: 0; padding: 0; list-style: none; }
  .clock { white-space: nowrap; }
  .room { display: block; color: var(--ink-2); font-size: var(--t-sm); }
  .lines li + li { margin-block-start: var(--space-1); }
  .week, .meets { margin: 0; padding: 0; list-style: none; }
  .meet-body { min-width: 0; }
  .meet-body + .meet-body { margin-block-start: var(--space-1); }
  .when, .where { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-2); }
  .when > *, .where > * { min-width: 0; }
  .known { color: var(--ink); font-weight: 650; font-variant-numeric: tabular-nums; }
  /* Unlike a clock in shape as well as colour: a dashed outline around words, never a bold time. */
  .pending { padding-inline: .35rem; border: 1px dashed var(--warn); border-radius: var(--radius-control); color: var(--ink-2); font-size: var(--t-sm); }
  .inferred { padding-inline: .35rem; border: 1px dashed var(--control-line); border-radius: var(--radius-control); color: var(--ink-2); font-size: var(--t-sm); white-space: nowrap; }
  .periods { color: var(--ink-2); font-size: var(--t-sm); }
  .day-name { color: var(--ink); font-size: var(--t-sm); font-weight: 700; }
  .day-note { display: block; margin: var(--space-1) 0 0; padding-inline-start: var(--space-2); border-inline-start: 2px solid var(--warn); color: var(--ink-2); font-size: var(--t-xs); font-weight: 450; }
  .folded { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: 0; padding: 0; list-style: none; color: var(--ink); font-size: var(--t-base); }
  .folded li { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-1); }
  .folded-label { color: var(--muted); font-size: var(--t-sm); font-weight: 500; }
  .grid tr.same-line th, .grid tr.same-line td { background: var(--panel); }
  .series-data { margin-block-start: var(--space-1); font-size: var(--t-sm); }
  .series-data summary { display: inline-flex; align-items: center; min-block-size: var(--target-min); color: var(--brand-ink); font-weight: 500; cursor: pointer; }
  .series-data ul { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin: 0; padding: 0; list-style: none; color: var(--ink-2); }
  .series-data li { white-space: nowrap; }
  .blank-terms { margin: 0; color: var(--muted); }
  /* --n is the shared axis, so every column's chart has the same width and the same term at the same place. */
  .trend { display: block; inline-size: min(100%, 12rem, calc(var(--n) * 1.25rem + (var(--n) - 1) * 2px)); min-inline-size: 5.5rem; }
  .bar-top { display: block; color: var(--muted); font-size: var(--t-xs); line-height: 1.4; white-space: nowrap; }
  .bars { display: flex; align-items: stretch; gap: 2px; block-size: 2.5rem; border-block-start: 1px dashed var(--axis); border-block-end: 1px solid var(--axis); }
  .slot { display: flex; flex: 1 1 0; flex-direction: column; justify-content: end; align-items: center; min-inline-size: 0; color: var(--ink-2); font-size: var(--t-xs); font-weight: 700; line-height: 1; }
  /* A small number next to a large maximum still shows: only a term without a record is blank. */
  .bar { inline-size: 100%; min-block-size: 2px; border-radius: 2px 2px 0 0; background: var(--series-1); }
  /* Capacity drawn in place of enrolment: outlined, so it never reads as students. */
  .bars.capacity .bar { box-sizing: border-box; min-block-size: 3px; border: 1.5px solid var(--series-1); border-block-end: 0; background: color-mix(in srgb, var(--series-1) 14%, transparent); }
  .bar-axis { display: flex; justify-content: space-between; gap: var(--space-1); color: var(--muted); font-size: var(--t-xs); white-space: nowrap; }
  .stored { margin: var(--space-1) 0 0; color: var(--muted); font-size: var(--t-sm); }
  .links { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); }
  .links a { display: inline-flex; align-items: center; min-block-size: 2rem; font-size: var(--t-sm); font-weight: 500; }
  .token { display: inline-block; max-inline-size: 100%; overflow-wrap: anywhere; }
  .match-tag { display: inline-block; max-inline-size: 100%; margin-inline-start: var(--space-1); padding-inline: .35rem; border-radius: var(--radius-pill); background: var(--brand-wash); color: var(--brand-ink); font-size: var(--t-xs); font-weight: 500; }
  .grid th .match-tag, .grid th .same-tag { margin: 2px 0 0; }
  .group .match-tag, .p-group h2 .match-tag { background: var(--panel-raised); }
  .row-hint { display: block; margin-block-start: 2px; color: var(--muted); font-size: var(--t-xs); font-weight: 450; }
  .same-tag { display: inline-block; margin-inline-start: var(--space-1); padding-inline: .35rem; border-radius: var(--radius-pill); background: var(--chip); color: var(--muted); font-size: var(--t-xs); font-weight: 500; white-space: nowrap; }
  .group-note { display: block; color: var(--muted); font-size: var(--t-sm); font-weight: 450; }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

  .table-scroll { border: 1px solid var(--line); border-radius: var(--radius-panel); }
  .grid { --gutter: var(--space-3); inline-size: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: var(--t-base); line-height: var(--leading-table); overflow-wrap: anywhere; }
  /* CJK names and rooms break at 、／spaces, not inside 「劉測試」 or 「綜合教學大樓」. */
  .grid td, .p-cell dd { word-break: keep-all; overflow-wrap: break-word; }
  .grid :is(th, td) { padding: var(--space-2) var(--gutter); border-block-end: 1px solid var(--line); text-align: start; vertical-align: top; }
  .grid thead th, .grid .corner { position: sticky; inset-block-start: var(--shell-height); z-index: 2; background: var(--table-head); border-block-end: 2px solid var(--line); }
  .grid .corner { inline-size: 10rem; vertical-align: bottom; font-size: var(--t-sm); color: var(--muted); }
  .grid tbody :is(a, summary, [id^="wide-teacher-"]) { scroll-margin-block-start: 13rem; }
  .grid tbody tr:not(.group):hover > :is(th, td) { background: var(--hover-row); }
  :global(html[data-large-text]) .grid thead th { position: static; }
  /* At tablet widths four columns still fit if the label and cell gutters give way. Keep the
     document as the scrolling ancestor so the column headers stay pinned below the shell. */
  @container comparison (max-width: 62.25rem) {
    .grid .corner { inline-size: 7.5rem; }
    .grid { --gutter: var(--space-2); }
    .grid .cand-box { column-gap: var(--space-1); }
    .grid .cand-box .cand-actions { grid-column: 1 / -1; column-gap: 0; }
    .grid .bar-top, .grid .series-data li, .grid :global(.seat-figure .nums) { white-space: normal; }
  }
  .grid thead .cand { font-weight: 450; }
  .grid tbody th[scope='row'] { overflow-wrap: normal; position: sticky; inset-inline-start: 0; z-index: 1; background: var(--panel); color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
  .grid tr.group th { padding-block: var(--space-2) var(--space-1); background: var(--brand-wash); color: var(--brand-ink); font-size: var(--t-base); font-weight: 750; }
  .grid tr.group .group-note { display: inline; margin-inline-start: var(--space-2); }
  .grid tr.same td { color: var(--ink-2); }
  .grid .week-row :is(th, td) { border-block-end-style: dashed; }
  .week-label { display: block; margin-block-end: var(--space-1); }
  .grid .week-row .day-name { display: block; font-size: var(--t-base); }
  .grid .week-hint td { color: var(--muted); font-size: var(--t-xs); }
  .grid td { background: var(--panel-raised); }
  .grid td.shared { text-align: center; background: var(--panel); }
  /* Even in a merged cell the plot occupies at most one column, including its two gutters. */
  .grid .shared .trend { margin-inline: auto; max-inline-size: calc((100% + 2 * var(--gutter)) / var(--span) - 2 * var(--gutter)); }
  .grid .shared .series-data ul { justify-content: center; }
  .grid tbody:last-child tr:last-child :is(th, td) { border-block-end: 0; }
  .save-hint { margin: 0; color: var(--ink-2); font-size: var(--t-base); }
  .verdict { display: flex; align-items: baseline; gap: var(--space-4); margin-block-end: var(--space-3); padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); font-size: var(--t-md); }
  .verdict strong { flex: none; color: var(--ink-2); font-size: var(--t-base); }
  .verdict ul { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-5); margin: 0; padding: 0; list-style: none; }
  .verdict .warn, .verdict .open { font-weight: 650; }
  .verdict .warn { color: var(--ink); }
  .verdict .warn::before { content: '⚠ '; color: var(--warn); }
  .verdict .open::before { content: '? '; color: var(--warn); }
  .verdict .clear::before { content: '✓ '; color: var(--up); }
  .desktop > .notes { margin-block-end: var(--space-3); }
  .desktop .save-hint { margin-block-end: var(--space-3); }
  .phone, .shared-title, .key-bar, .glance, .back > .on-phone, .limit-note .on-phone, .notes .on-phone { display: none; }
  @media (pointer: coarse) {
    .grid :is(.teacher, .links a, .sub-link, .cand-title, .cand-school a) { display: inline-flex; align-items: center; min-block-size: var(--target-min); min-inline-size: var(--target-min); }
  }
  @media (max-width: 48rem) {
    .compare-page { gap: var(--space-2); }
  }

  @container comparison (max-width: 47.99rem) {
    .desktop { display: none; }
    .shared-title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-2); margin: var(--space-1) 0 0; }
    .shared-title span { color: var(--ink-2); font-size: var(--t-sm); }
    .phone { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
    .notes { padding: 0 var(--space-2); }
    .notes ul { padding-block: var(--space-1); }
    .p-cell dd { word-break: normal; overflow-wrap: anywhere; }
    .back > .on-wide, .notes .on-wide, .stored .on-wide, .stored:not(:has(.badge)) { display: none; }
    .back > .on-phone { display: inline-flex; }
    .limit-note .on-phone { display: inline-flex; align-items: center; min-block-size: var(--target-min); font-weight: 500; }
    .notes .on-phone { display: inline; }
    /* One compact row per candidate: full name, school, section and its actions. */
    .cands { display: grid; gap: 0; margin: 0; padding: 0; border-block-start: 1px solid var(--line); list-style: none; }
    .phone .teacher, .cands .cand-title, .cands .cand-school a { display: inline-flex; align-items: center; min-block-size: var(--target-min); min-inline-size: var(--target-min); }
    .cands .cand { padding: var(--space-1) var(--space-2); overflow-wrap: anywhere; }
    .cands .cand + .cand { border-block-start: 1px solid var(--line); }
    .p-group { display: grid; gap: 0; border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel-raised); overflow: hidden; }
    .p-group h2 { margin: 0; padding: var(--space-2) var(--space-3); background: var(--brand-wash); color: var(--brand-ink); font-size: var(--t-base); }
    .p-row { padding: var(--space-2) var(--space-3); border-block-start: 1px solid var(--line); }
    #p-history .sub { display: inline-block; margin-inline-start: var(--space-2); }
    .fold > summary { min-block-size: var(--target-min); align-content: center; color: var(--brand-ink); cursor: pointer; }
    .fold > summary h3 { display: inline; margin: 0; color: inherit; }
    .fold > [id]:focus-visible { outline-offset: 2px; }
    .p-fold > summary { display: flex; align-items: center; min-block-size: var(--target-min); padding-inline: var(--space-3); background: var(--brand-wash); color: var(--brand-ink); cursor: pointer; list-style: none; }
    .p-fold > summary::-webkit-details-marker { display: none; }
    .p-fold > summary::after { content: '▾'; margin-inline-start: auto; }
    .p-fold[open] > summary::after { content: '▴'; }
    .p-fold > summary:focus-visible { outline-offset: -3px; }
    /* A jump lands on the content: leave room for the heading it belongs to. */
    .p-fold > [id] { scroll-margin-block-start: calc(var(--key-height, 6.75rem) + 4.5rem); }
    :global(html[data-large-text]) .p-fold > [id] { scroll-margin-block-start: calc(var(--key-height, 6.75rem) + 6.5rem); }
    .p-fold > [id]:focus-visible { outline-offset: -3px; }
    .glance .fact { white-space: pre-line; word-break: keep-all; }
    /* 「三 10:10」 and 「–12:00」 each stay whole, so a narrow column breaks a range in one place only. */
    .glance .unit { white-space: pre; }
    .glance tbody th a { display: inline-flex; align-items: center; min-block-size: var(--target-min); white-space: nowrap; }
    .glance:focus-visible { outline-offset: 2px; }
    .glance small { color: var(--ink-2); font-size: var(--t-xs); font-weight: 450; white-space: nowrap; }
    .p-fold h2 { flex: 1; padding-inline: 0; background: none; }
    .p-row h3 { margin: 0 0 var(--space-1); color: var(--ink-2); font-size: var(--t-sm); }
    /* One letter column for the whole row, so charts and meters below each other start at the same x. */
    .p-row dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-2); margin: 0; }
    .identity { display: inline-flex; align-items: baseline; gap: var(--space-1); max-inline-size: 100%; }
    .p-cell dt { display: flex; flex-wrap: wrap; align-content: start; gap: 2px; max-inline-size: 5.5rem; }
    .p-cell { display: grid; grid-column: 1 / -1; grid-template-columns: auto minmax(0, 1fr); grid-template-columns: subgrid; gap: var(--space-2); align-items: start; font-size: var(--t-base); overflow-wrap: anywhere; }
    .p-cell.only { display: block; }
    /* Weekday, letter, time: the times of every section start at the same x. */
    .day { display: grid; grid-template-columns: 1.75rem minmax(0, 1fr); gap: var(--space-2); padding-block: var(--space-2); font-size: var(--t-base); }
    .day:first-child { padding-block-start: var(--space-1); }
    .day + .day { border-block-start: 1px solid var(--line); }
    .day-name { line-height: 1.5rem; }
    .day-body { min-width: 0; }
    .meet { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-1); align-items: start; }
    .meet + .meet { margin-block-start: var(--space-2); }
    .meet .letter { inline-size: 1.25rem; block-size: 1.25rem; font-size: var(--t-xs); }
    .week-source { margin: 0; }
    .p-cell dd { margin: 0; min-width: 0; }
    .trend { inline-size: min(100%, calc(var(--n) * 2.5rem)); }
    .bars { block-size: 3rem; }
    .jump-back { display: inline-flex; align-items: center; justify-content: center; min-block-size: var(--target-min); font-size: var(--t-sm); font-weight: 500; }
    .p-row .jump-back { display: none; }
    .p-row:target { box-shadow: inset 3px 0 var(--brand); }
    .p-row:is(:target, :has(:target)) .jump-back { display: inline-flex; float: right; margin-inline-start: var(--space-1); }
    .p-row:target :is(dl, .week) { clear: both; }
    /* The fallback is the height of two rows of names, for pages where no script can measure them.
       Added to the page's own scroll padding, so a jump or a focused link stops below the key. */
    .p-group h2, .p-cell, .glance [id], .fold [id], .folded li, .p-row, .phone :is(summary, a, button) { scroll-margin-block-start: calc(var(--key-height, 6.75rem) - var(--space-2)); }
    .p-row:focus-visible, .p-group h2:focus-visible { outline-offset: -3px; }
    .p-row :is(.links a, .sub-link) { min-block-size: var(--target-min); min-inline-size: var(--target-min); }
    .key { position: sticky; inset-block-start: var(--shell-height, 0px); z-index: 5; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(8.5rem, 100%), 1fr)); gap: 2px var(--space-2); margin: 0; padding: var(--space-1) var(--space-2); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--bg); box-shadow: 0 6px 8px -8px rgb(0 0 0 / .35); font-size: var(--t-sm); font-weight: 500; line-height: 1.4; list-style: none; }
    /* `auto`: a grid item keeps its z-index even when static, and would cover the bar while the two pass each other. */
    .glance { display: table; inline-size: 100%; table-layout: fixed; border-collapse: collapse; font-size: var(--t-base); }
    .glance caption { padding-block-end: var(--space-1); color: var(--ink); font-size: var(--t-base); font-weight: 700; text-align: start; }
    .glance :is(th, td) { padding: var(--space-1) 2px; border-block-end: 1px solid var(--line); text-align: center; overflow-wrap: anywhere; }
    .glance :is(thead td, tbody th) { inline-size: 4.25rem; color: var(--ink-2); font-size: var(--t-xs); font-weight: 500; text-align: start; }
    .glance th .cell-name { display: none; }
    :is(:global(html[data-large-text]) .glance, .inline-labels .glance) th .cell-name { display: block; font-weight: 500; }
    .glance .warn { background: var(--warn-wash); font-weight: 700; }
    .glance .missing { color: var(--muted); }
    .glance .teacher { justify-content: center; }
    .glance .together td { text-align: start; }
    .together td > span { display: block; }
    .together .warn { padding-inline: var(--space-1); border-radius: var(--radius-control); }
    .together .open { font-weight: 600; }
    .together .warn::before { content: '⚠ '; color: var(--warn); }
    .together a { display: inline-flex; align-items: center; min-block-size: var(--target-min); min-inline-size: var(--target-min); font-size: var(--t-sm); font-weight: 500; }
    .enhanced .key { position: static; z-index: auto; margin-block-start: calc(-1 * var(--space-3)); box-shadow: none; }
    /* No height of its own, so nothing below moves when it appears or opens. */
    .key-bar { position: sticky; inset-block-start: var(--shell-height, 0px); z-index: 5; display: block; block-size: 0; visibility: hidden; }
    .key-bar.shown { visibility: visible; }
    .key-panel { border: 1px solid var(--line); border-block-start: 0; border-radius: 0 0 var(--radius-card) var(--radius-card); background: var(--bg); box-shadow: 0 6px 8px -8px rgb(0 0 0 / .35); }
    .key-panel button { display: flex; align-items: center; gap: var(--space-1); inline-size: 100%; min-block-size: var(--target-min); padding: 0 var(--space-1); border: 0; background: none; color: var(--ink); font: inherit; font-size: var(--t-sm); font-weight: 500; cursor: pointer; }
    .key-panel button:focus-visible { outline: var(--focus-ring); outline-offset: -3px; }
    .bar-item { display: flex; flex: 1 1 0; align-items: center; gap: var(--space-1); min-inline-size: 0; }
    /* Two short lines instead of a cut name: 「臺灣師範」 over 「01」. */
    .bar-name { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; min-inline-size: 0; overflow: hidden; font-size: var(--t-xs); line-height: 1.25; text-align: start; word-break: keep-all; overflow-wrap: anywhere; }
    .bar-more { flex: none; color: var(--brand-ink); }
    .key-panel ul { margin: 0; padding: 0 var(--space-2) var(--space-1); border-block-start: 1px solid var(--line); list-style: none; }
    .key-panel a { display: flex; align-items: center; gap: var(--space-2); min-block-size: var(--target-min); font-size: var(--t-sm); font-weight: 500; }
    .key li { min-width: 0; }
    .key a { display: flex; min-block-size: var(--target-min); color: var(--brand-ink); text-underline-offset: .18em; align-items: center; gap: var(--space-1); min-width: 0; }
    .legend-name, .cell-name, .section-tag, .lines { min-width: 0; word-break: keep-all; overflow-wrap: anywhere; }
    .letter.tiny { inline-size: 1.25rem; block-size: 1.25rem; font-size: var(--t-xs); }
    .cands .cand-box { grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; }
    .cands .cand-box .cand-actions { grid-column: 3; }
    /* Two buttons go under the text: beside it they would squeeze the course name. */
    .cands .two-actions .cand-actions { grid-column: 2 / -1; }
    .cands .cand-text { display: block; font-size: var(--t-sm); line-height: 1.45; }
    .cands .cand-text > * { display: inline; }
    .cands .cand-title { display: inline-flex; max-inline-size: 100%; margin-inline-end: var(--space-1); font-size: var(--t-base); }
    .cands .cand-school { margin-inline-end: var(--space-1); }
    .cands .badges { margin-inline-start: var(--space-1); }
    .cands .letter { inline-size: 1.5rem; block-size: 1.5rem; font-size: var(--t-sm); }
  }
  @container comparison (20rem <= width < 48rem) {
    /* Short facts fit in pairs when the pinned key identifies each letter. */
    :global(html:not([data-large-text])) .phone:not(.inline-labels) .brief dl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    :global(html:not([data-large-text])) .phone:not(.inline-labels) .brief .p-cell { grid-column: auto; grid-template-columns: auto minmax(0, 1fr); }
    .brief .p-cell { align-items: center; }
  }
  @container comparison (18rem <= width < 24rem) {
    /* A shared term is already in the group heading. Keep both terms for a cross-term pair. */
    .cands .common-term, .cands .long-school { display: none; }
    .cands .short-school { display: inline; }
    .cands .drop { min-inline-size: 44px; justify-content: center; }
    .cands .drop span { display: none; }
  }
  @container comparison (18rem <= width < 48rem) {
    .cands .two-actions .cand-actions { grid-column: 3; column-gap: var(--space-1); }
  }
  @container comparison (width < 18rem) {
    .cands .cand-box { grid-template-columns: auto minmax(0, 1fr); }
    .cands .cand-box .cand-actions { grid-column: 2; }
  }
  /* Short answers can sit beside their labels. Longer values wrap onto their own line. */
  @container comparison (max-width: 18rem) {
    /* Pinned names would cover too much of the screen at large text: every value is named in place. */
    .key, .key-bar { display: none; }
    .p-fold > [id] { scroll-margin-block-start: calc(var(--key-height, 6.75rem) + 6.5rem); }
    .glance th .cell-name { display: block; font-weight: 500; }
    .p-row { padding: var(--space-2); }
    .p-row dl { gap: var(--space-1); }
    .p-cell { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-2); }
    .p-cell dd { max-inline-size: 100%; }
    .p-cell.chart dd { flex: 1 1 100%; }
    .p-cell :global(.nums) { white-space: normal; }
    .p-cell dt { max-inline-size: none; align-items: center; gap: 2px var(--space-2); }
    .day, .meet { display: block; }
    .meet .identity { align-items: center; }
    :is(.p-cell, .meet) .cell-name { display: inline; color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
  }
  :global(html[data-large-text]) :is(.key, .key-bar), .inline-labels :is(.key, .key-bar) { display: none; }
  /* Large text: one fact at a time, one section to a line, its letter and name on the left and the value on the right. */
  :global(html[data-large-text]) .glance thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
  :global(html[data-large-text]) .glance :is(tbody, caption) { display: block; }
  :global(html[data-large-text]) .glance tbody tr { display: block; padding-block: var(--space-1); border-block-end: 1px solid var(--line); }
  :global(html[data-large-text]) .glance tbody :is(th, td) { inline-size: auto; padding: 0; border: 0; text-align: start; }
  :global(html[data-large-text]) .glance tbody th { display: block; font-weight: 600; }
  :global(html[data-large-text]) .glance .together td { display: block; }
  :global(html[data-large-text]) .glance td[data-name] { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 var(--space-2); }
  :global(html[data-large-text]) .glance td[data-name]::before { content: attr(data-letter) ' ' attr(data-name); color: var(--ink-2); font-size: var(--t-sm); }
  :global(html[data-large-text]) .glance .teacher { justify-content: start; }
  :global(html[data-large-text]) .glance td[data-name] .fact { margin-inline-start: auto; text-align: end; }
  /* The same value for every section takes one line; the others stay for screen readers. */
  :global(html[data-large-text]) .glance .shared td ~ td { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
  :global(html[data-large-text]) .glance .shared td::before { content: '各班相同'; }
  /* The same where the text is large for the width, however tall the window is. */
  @container comparison (max-width: 17rem) {
    .phone .glance thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .phone .glance :is(tbody, caption) { display: block; }
    .phone .glance tbody tr { display: block; padding-block: var(--space-1); border-block-end: 1px solid var(--line); }
    .phone .glance tbody :is(th, td) { inline-size: auto; padding: 0; border: 0; text-align: start; }
    .phone .glance tbody th { display: block; font-weight: 600; }
    .phone .glance .together td { display: block; }
    .phone .glance td[data-name] { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 var(--space-2); }
    .phone .glance td[data-name]::before { content: attr(data-letter) ' ' attr(data-name); color: var(--ink-2); font-size: var(--t-sm); }
    .phone .glance .teacher { justify-content: start; }
    .phone .glance td[data-name] .fact { margin-inline-start: auto; text-align: end; }
    .phone .glance .shared td ~ td { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .phone .glance .shared td::before { content: '各班相同'; }
  }
  /* Without the key, keep each short name beside its column letter. */
  .cell-name, .section-tag { display: none; }
  @media (min-width: 23rem) {
    /* Only beside a bare letter: at large text the short name is already there. */
    @container comparison (width > 18rem) {
      :global(html:not([data-large-text])) .phone:not(.inline-labels) .section-tag { display: inline; font-size: var(--t-xs); color: var(--ink-2); }
    }
  }
  :global(html[data-large-text]) .p-cell:not(.only), .inline-labels .p-cell:not(.only) { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-2); }
  /* Full names need the width: the weekday and each name go above the times they belong to. */
  :global(html[data-large-text]) :is(.day, .meet), .inline-labels :is(.day, .meet) { display: block; }
  /* With names beside the letters, a chart takes its own full line so all of them keep one width. */
  :global(html[data-large-text]) .p-cell.chart:not(.only) dd, .inline-labels .p-cell.chart:not(.only) dd { flex: 1 1 100%; }
  :global(html[data-large-text]) .p-cell dt, .inline-labels .p-cell dt { max-inline-size: none; align-items: center; gap: 2px var(--space-2); }
  :global(html[data-large-text]) .cell-name, .inline-labels .cell-name { display: inline; color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
</style>
