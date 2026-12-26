<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { navigating, page } from '$app/state';
  import type { Offering, School } from '@unicourse/api-client';
  import type { PageData } from '../routes/$types';
  import { offeringLabel, schoolShort } from './shortlist-format';
  import { courseDays, overviewSearchHref, searchSorts } from './overview-paths';
  import OverviewSearchForm, { applyMenu, refocusMenu } from './overview-search-form.svelte';
  import { lastSearch, rememberSearch, takeRestore } from './search-return';
  import { recall, remember, type CachedList } from './offline-cache';
  import OfflineList from './offline-list.svelte';
  import SectionSummary from './section-summary.svelte';
  import ShortlistToggle from './shortlist-toggle.svelte';
  import Badge from './ui/Badge.svelte';
  import ErrorState from './ui/ErrorState.svelte';
  import EmptyState from './ui/EmptyState.svelte';
  import FilterChip from './ui/FilterChip.svelte';
  import FilterSelect from './ui/FilterSelect.svelte';
  import Pagination from './ui/Pagination.svelte';
  import { detailsPopover } from './details-popover';
  import { displayValue } from './ui/format';
  import { courseParts, type CoursePart, type TermPart } from './result-groups';

  let { schools, terms, search }: { schools: School[]; terms: string[]; search: Extract<PageData['content'], { kind: 'search' }> } = $props();

  let { filters, departments, result, invalid, totalPages } = $derived(search);
  let schoolName = $derived(schools.find((school) => school.slug === filters.school)?.name ?? filters.school);
  let href = $derived(overviewSearchHref(filters));
  let url = $derived(new URL(href, page.url));
  let basic = $derived({ query: filters.query, sort: filters.sort, group: filters.group });
  let relaxed = $derived(overviewSearchHref({ ...basic, term: 'all' }));
  let withoutExtra = $derived(overviewSearchHref({ ...basic, school: filters.school, term: filters.term, department: filters.department }));
  /** For an invalid field: the teacher is not among the conditions this names, so it stays. */
  let withoutTimes = $derived(overviewSearchHref({ ...basic, school: filters.school, term: filters.term, department: filters.department, instructor: filters.instructor }));
  let extraLabels = $derived([
    { name: 'instructor', label: filters.instructor ? `教師 ${filters.instructor}` : '' },
    { name: 'day', label: filters.day == null ? '' : courseDays[filters.day - 1] ?? '星期無效' },
    { name: 'period', label: filters.period ? `第 ${filters.period} 節` : '' },
    { name: 'credits', label: filters.credits == null ? '' : `${filters.credits} 學分` },
    { name: 'openSeats', label: filters.openSeats ? '匯入時尚有名額' : '' }
  ].filter(({ label }) => label));
  let allTerms = $derived(overviewSearchHref({ ...filters, term: 'all' }));
  let allSchools = $derived(overviewSearchHref({ ...filters, school: '', department: '' }));
  let hasFilters = $derived(Boolean(extraLabels.length || filters.school || filters.department || filters.term !== 'all'));
  /** Surface the catalog default explicitly so it is easy to widen the search. */
  let termDefault = $derived(filters.term !== 'all' && !page.url.searchParams.get('term'));
  let courses = $derived(result?.courses ?? []);
  let groupMode = $derived(filters.group ?? 'none');
  let groups = $derived.by(() => {
    const grouped = new Map<string, Offering[]>();
    for (const course of courses) {
      const key = groupMode === 'title' ? course.title : groupMode === 'term' ? course.term : course.id;
      let bucket = grouped.get(key);
      if (!bucket) grouped.set(key, bucket = []);
      bucket.push(course);
    }
    const entries = [...grouped];
    return groupMode === 'term' ? entries.sort(([left], [right]) => right.localeCompare(left, 'zh-TW', { numeric: true })) : entries;
  });
  let hasDemo = $derived(courses.some((course) => course.isDemo));
  let allDemo = $derived(courses.length > 1 && courses.every((course) => course.isDemo));
  let quickSchools = $derived(tally(courses, (course) => course.school).sort((left, right) => right[1] - left[1]));
  let quickTerms = $derived(tally(courses, (course) => course.term).sort((left, right) => right[0].localeCompare(left[0])));
  let facetKind = $derived(quickSchools.length > 1 ? 'school' : 'term');
  let facetEntries = $derived(facetKind === 'school' ? quickSchools : quickTerms);
  let facetLabel = $derived(facetKind === 'school' ? '學校' : '學期');

  let canWiden = $derived(
    extraLabels.length > 0 || filters.department ||
    (filters.term !== 'all' && search.wider.allTerms !== 0) ||
    (filters.school && allSchools !== relaxed && search.wider.allSchools !== 0) ||
    (relaxed !== allTerms && search.wider.everywhere !== 0)
  );
  let isEmpty = $derived(result?.total === 0);
  /** The catalog is unreachable (not a bad query): show the error first and the last results this browser kept. */
  let down = $derived(!result && !invalid);
  let saved = $derived((page.data.shortlist?.ids ?? []).length);
  // The list is newest first. Keep just one in-row shortcut when several sections are saved.
  let latestSaved = $derived(page.data.shortlist?.ids.find((id: string) => courses.some((course) => course.id === id)));
  let offline = $state<CachedList | null>(null);
  $effect(() => {
    const key = `search:${page.url.search}`;
    if (result?.total) {
      remember(key, filters.query, courses);
      remember('search:last', filters.query, courses);
      offline = null;
    } else if (search.preview.length && search.alternatives[0]) {
      // Keep the preview under the original URL without replacing the last full search.
      remember(key, `建議班次：${search.alternatives[0].query}`, search.preview);
      offline = null;
    } else if (down) {
      offline = recall(key) ?? recall('search:last');
    }
  });
  /** No hits for a long keyword: its first two characters (e.g.「量子烹飪學」→「量子」) often find the course. */
  let shorterQuery = $derived.by(() => {
    const chars = Array.from(filters.query.trim());
    // Chinese titles only: shortening a course code or an English word to two letters would not help.
    return isEmpty && chars.length >= 3 && /^\p{Script=Han}{3,}$/u.test(chars.join('')) ? chars.slice(0, 2).join('') : '';
  });
  let range = $derived(result && totalPages > 1 ? `第 ${displayValue(result.offset + 1)}–${displayValue(result.offset + courses.length)} 筆` : '');
  let pending = $derived(navigating.to?.url.pathname === '/' && navigating.to.url.search !== page.url.search
    && (navigating.to.url.searchParams.has('q') || navigating.to.url.searchParams.has('term')));
  let browseSchools = $derived(search.browseSchools);
  let sortOptions = $derived(searchSorts.map(({ value, label }) => ({
    value, label: value === 'relevance' ? filters.query ? '關聯性' : '學期新到舊' : label
  })));
  let sortLabel = $derived(sortOptions.find(({ value }) => value === filters.sort)?.label.replace(/^依|排序$|（.*）$/g, '') ?? '');
  let pendingFilters = $state(false);
  let formVersion = $state(0);
  /** One status for every state of the page: it stays mounted, so each change of the list is read out. */
  let suggested = $derived(isEmpty && search.preview.length > 0 && !pendingFilters);
  let announcement = $derived(pending ? '正在搜尋…' : !result ? '' : suggested ? `原關鍵字無完全相符的班次，建議查詢有 ${search.alternatives[0].total} 班` : isEmpty ? '0 班次，沒有符合條件的課程'
    : `找到 ${displayValue(result.total)} 個班次：${[schoolName || '所有學校', filters.term === 'all' ? '全部學期' : filters.term, filters.department, ...extraLabels.map(({ label }) => label),
      `依${sortOptions.find(({ value }) => value === filters.sort)?.label.replace(/^依/, '')}`, totalPages > 1 ? `第 ${search.page} 頁，共 ${totalPages} 頁` : ''].filter(Boolean).join('、')}`);
  // Even a short list can scroll the site navigation out of view on a phone.
  let pinned = $derived(courses.length > 1 || saved > 0);
  let expanded = $state(false);

  // Shortcuts edit the same controls as the menus. With a draft, leave the
  // current result set and URL intact until the whole form is submitted.
  async function editMenu(event: MouseEvent, name: string, value: string) {
    if (!pendingFilters || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const form = document.getElementById('course-search');
    const menu = form instanceof HTMLFormElement ? form.elements.namedItem(name) : null;
    if (!(menu instanceof HTMLSelectElement)) return;
    event.preventDefault();
    menu.value = value;
    menu.dispatchEvent(new Event('change', { bubbles: true }));
    expanded = true;
    // The order waits in the display menu: show it there, or nothing would say that it was chosen.
    if (displayMenu?.contains(menu)) displayMenu.open = true;
    await tick();
    menu.focus();
  }

  let enhanced = $state(false);
  let preference = $state<boolean>();
  let narrow = $state(false);
  let longPhoneList = $derived(narrow && courses.length >= 5);
  let compact = $derived(preference ?? (longPhoneList && (Boolean(filters.query) || (courses.length >= 10 && totalPages > 1))));
  onMount(() => {
    enhanced = true;
    const phone = matchMedia('(max-width: 39rem)');
    const resize = () => narrow = phone.matches;
    resize();
    phone.addEventListener('change', resize);
    try {
      const value = sessionStorage.getItem('uc:compact-search');
      if (value !== null) preference = value === '1';
    } catch { /* Optional display preference. */ }
    return () => phone.removeEventListener('change', resize);
  });

  function setCompact(value: boolean) {
    preference = value;
    try { sessionStorage.setItem('uc:compact-search', value ? '1' : '0'); } catch { /* Keep it for this view. */ }
  }

  let displayMenu = $state<HTMLDetailsElement>();
  /** The search under way came from the display menu, which leaves the filter panel as it is. Judged again at every
   *  submit: a search that replaces an unfinished one never sees that one arrive. */
  let byMenu = false;
  let applying = false;
  onMount(() => {
    const note = ({ target }: SubmitEvent) => {
      if (target instanceof HTMLFormElement && target.id === 'course-search') byMenu = applying;
    };
    document.addEventListener('submit', note, true);
    return () => document.removeEventListener('submit', note, true);
  });
  function closeDisplay() {
    if (!displayMenu?.open) return;
    const restoreFocus = displayMenu.contains(document.activeElement);
    displayMenu.open = false;
    if (restoreFocus) displayMenu.querySelector('summary')?.focus({ preventScroll: true });
  }
  /** A new order or grouping: out of the way at once, so the list and its 「正在搜尋」 are in view while it loads. */
  function applyDisplay(event: Event & { currentTarget: HTMLSelectElement }) {
    applying = true;
    applyMenu(event.currentTarget);
    applying = false;
    // A keyboard choice is applied as the focus leaves the menu: let it arrive first.
    if (!pendingFilters) requestAnimationFrame(closeDisplay);
  }
  /** The section last clicked or focused in the list (a title, a teacher link, 加入…). */
  let operated: string | undefined;
  function trackOperated(list: HTMLElement) {
    const note = ({ target }: Event) => {
      const id = target instanceof Element ? target.closest('article')?.querySelector<HTMLElement>('[data-offering]')?.dataset.offering : undefined;
      if (id) operated = id;
    };
    list.addEventListener('click', note);
    list.addEventListener('focusin', note);
    return () => {
      list.removeEventListener('click', note);
      list.removeEventListener('focusin', note);
    };
  }

  /** Where the student is in the list: the section they last used if it is on screen, otherwise the first one that is. */
  function readingAnchor(goingToShortlist: boolean) {
    const titles = [...document.querySelectorAll<HTMLElement>('.results-list [data-offering], .preview [data-offering]')]
      .filter((title) => !title.closest('details:not([open])'));
    const top = Math.max(0, document.querySelector('.list-head')?.getBoundingClientRect().bottom ?? 0);
    const onScreen = (title: HTMLElement) => {
      const row = (title.closest('article') ?? title).getBoundingClientRect();
      return row.bottom > top && row.top < window.innerHeight;
    };
    // A phone user may need to scroll to the site navigation before opening the shortlist.
    const place = titles.find((title) => title.dataset.offering === operated && (goingToShortlist || onScreen(title)))
      ?? titles.find((title) => title.getBoundingClientRect().top >= top && title.getBoundingClientRect().bottom <= window.innerHeight)
      ?? titles.find(onScreen)
      ?? ((titles[0]?.getBoundingClientRect().top ?? 0) > top ? titles[0] : titles.at(-1));
    return place?.dataset.offering;
  }

  /** A section opened from an older term: that term is open again on the way back. */
  function unfold(id: string | undefined) {
    const fold = id && document.querySelector(`.results-list [data-offering="${id}"]`)?.closest<HTMLDetailsElement>('details.older');
    if (fold) fold.open = true;
  }

  function focusSection(id: string | undefined, instructorPath?: string) {
    const title = id ? [...document.querySelectorAll<HTMLElement>(`[data-offering="${id}"]`)].find((element) => element.offsetParent !== null) : undefined;
    if (!title) return;
    // A teacher can still be visible when the title has already scrolled behind the page header.
    const links = title.closest('article')?.querySelectorAll<HTMLAnchorElement>('.teachers a');
    const target = instructorPath && links ? [...links].find((link) => link.pathname === instructorPath) ?? title : title;
    // A saved pixel offset can land several rows away after a rotation, text resize or
    // desktop ↔ phone layout change. Keep the original offset when the original link is still in view.
    const box = target.getBoundingClientRect();
    const top = Math.max(0, ...[...document.querySelectorAll('.site-header, .list-head')]
      .filter((bar) => getComputedStyle(bar).position === 'sticky').map((bar) => bar.getBoundingClientRect().bottom));
    if (box.top < top || box.bottom > innerHeight) target.scrollIntoView({ block: 'center', behavior: 'instant' });
    target.focus({ preventScroll: true });
    target.closest('article')?.classList.add('returned');
  }

  // Leaving the results for a course, teacher or the shortlist: remember the search, the scroll position
  // and the opened result (or the reading position), so「回到搜尋結果」 elsewhere comes back here (search-return.ts).
  beforeNavigate(({ to }) => {
    // Full document navigation has no destination here. It still leaves a reading position in this tab.
    if (!result || (to?.url.pathname === '/' && to.url.search)) return;
    const opened = /^\/courses\/(\d+)$/.exec(to?.url.pathname ?? '')?.[1];
    rememberSearch({
      href: page.url.pathname + page.url.search, query: filters.query, page: search.page,
      scope: [schoolName && schoolShort(schoolName), filters.term !== 'all' && filters.term, filters.department,
        ...extraLabels.map(({ label }) => label), !result.total && '0 班次'].filter(Boolean).join('・'),
      scrollY: Math.round(window.scrollY),
      instructorPath: to?.url.pathname.startsWith('/instructors/') ? to.url.pathname : undefined,
      anchor: opened && (courses.length ? courses : search.preview).some((course) => course.id === opened) ? opened : readingAnchor(to?.url.pathname === '/shortlist')
    });
  });

  afterNavigate(({ type, from }) => {
    if (type === 'form' && !byMenu) {
      // The results lead again. The applied conditions stay above them as chips.
      expanded = false;
      pendingFilters = false;
    } else if (type === 'popstate' && pendingFilters) {
      // Back or forward shows another applied search: its form starts from that search, not from the draft.
      pendingFilters = false;
      formVersion++;
    }
    const restore = type === 'goto' || type === 'link' || type === 'enter' ? takeRestore(page.url.pathname + page.url.search) : null;
    if (restore) {
      // Back to the remembered place: the same scroll position, focus on the result that was opened or in view.
      requestAnimationFrame(() => {
        unfold(restore.anchor);
        window.scrollTo({ top: restore.scrollY, behavior: 'instant' });
        focusSection(restore.anchor, restore.instructorPath);
      });
    } else if (type === 'popstate' && from && from.url.pathname !== '/') {
      // The browser's own Back restores the scroll position but leaves the focus on the page body.
      const last = lastSearch();
      if (last?.href === page.url.pathname + page.url.search) requestAnimationFrame(() => { unfold(last.anchor); focusSection(last.anchor, last.instructorPath); });
    }
    refocusMenu();
    closeDisplay();
    if (type === 'form') {
      requestAnimationFrame(() => {
        // Changing a select preserves its own focus. Explicit submission hands off to the results or the input to fix.
        if (document.activeElement !== document.body) return;
        const problem = document.querySelector<HTMLElement>('#course-search [aria-invalid="true"]');
        if (problem) problem.focus();
        else document.querySelector<HTMLElement>('.jump-results, .results')?.focus({ preventScroll: true });
      });
    }
  });

  /** Several sections share a title, so the link's name says which one it opens. */
  function which(course: Offering) {
    return `${course.title}（${course.schoolName} ${course.term}${course.classCode ? ` 班次 ${course.classCode}` : ` ${course.courseCode}`}${course.isDemo ? '，示範資料' : ''}）`;
  }
  /** Under a course heading the row shows only its section, so the name starts with that and adds the rest. */
  function whichSection(course: Offering) {
    return `${course.classCode ? `班次 ${course.classCode}` : course.courseCode} ${course.title}（${course.schoolName} ${course.term}${course.isDemo ? '，示範資料' : ''}）`;
  }
  function keywordMatch(text: string) {
    const query = search.matchedSpelling ?? filters.query;
    const start = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
    return start < 0 ? null : [text.slice(0, start), text.slice(start, start + query.length), text.slice(start + query.length)] as const;
  }
  function tally(offerings: Offering[], group: (course: Offering) => string) {
    const counts = new Map<string, number>();
    for (const offering of offerings) {
      const key = group(offering);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()];
  }
</script>

<header class="search-header" class:has-results={!!result?.total} id="search-top" tabindex="-1">
  <h1 aria-label={result?.total && filters.query ? `搜尋「${filters.query}」` : undefined}
    title={filters.query && Array.from(filters.query).length > 24 ? filters.query : undefined}>{invalid ? '無法使用這個搜尋條件' : !result ? '暫時無法搜尋' : suggested ? `搜尋建議「${filters.query}」` : isEmpty ? filters.query ? `查無「${filters.query}」` : '找不到符合條件的課程'
    : filters.query ? '搜尋' : '搜尋課程'}{#if result?.total && filters.query}<span>「{filters.query}」</span>{/if}</h1>
  {#if result?.total}
    <div class="result-actions">
      {#if allDemo}<Badge label={totalPages > 1 ? '本頁皆為示範資料' : '全為示範資料'} tone="demo" />{/if}
      <a class="jump-results ui-tabular" href="#search-results"><span class="sr-only">看結果，</span><span>共 {displayValue(result.total)} 班次</span> ↓</a>
    </div>
  {/if}
  {#if search.asked}
    <p class="dek"><span>{filters.query ? `已把「${search.asked.query}」拆成關鍵字與篩選條件。` : `已把「${search.asked.query}」當成篩選條件。`}</span> <a class="text-action" href={search.asked.href}>改回原搜尋</a></p>
  {/if}
  {#if search.matchedSpelling}
    <p class="dek"><span>「{filters.query}」沒有相符班次，以下是<strong>「{search.matchedSpelling}」</strong>的結果。</span></p>
  {/if}
  <!-- The scope is said once: here when nothing matched, otherwise by the menus and chips below. -->
  {#if isEmpty || !result}
  <p class="dek">
    {#if suggested}<strong>原關鍵字無完全相符的班次</strong>{:else if isEmpty}<strong class="ui-tabular">0 班次</strong>{/if}
    <span>{schoolName || '所有學校'}</span>
    <span>{filters.term === 'all' ? '全部學期' : `${filters.term} 學期`}</span>
    {#if filters.department}<span>{filters.department}</span>{/if}
    {#each extraLabels as { label }}<span>{label}</span>{/each}
  </p>
  {/if}
</header>
<p class="sr-only" role="status">{announcement}</p>

{#snippet toolbar()}
<section class="toolbar" aria-label="搜尋與篩選">
  {#key formVersion}<OverviewSearchForm {schools} {terms} {filters} {departments} bind:expanded bind:pendingFilters collapsible={Boolean(result?.total)}
    invalidDay={search.invalidDay} invalidCredits={search.invalidCredits} externalSort={Boolean(result)} invalidId={invalid && !search.invalidExtra ? 'search-problem' : undefined}
    keywordHint={invalid && !search.invalidExtra ? `目前 ${displayValue(Array.from(filters.query).length)} 字${/\n/.test(filters.query) ? '、含換行' : ''}；最多 100 字、不可換行` : undefined} applied={hasFilters ? activeFilters : undefined} />{/key}
</section>
{/snippet}

<!-- The form stays on top in every state, an outage included, so changing the search never means
     scrolling past the cached list. -->
{#if !isEmpty}{@render toolbar()}{/if}

{#snippet activeFilters()}
  {#if hasFilters}
    <div class="active-filters" role="group" aria-label="已套用的篩選">
      {#if extraLabels.length || filters.school || filters.department || !termDefault}<span class="applied-word">已套用</span>{/if}
      {#if filters.school}<a class="active-chip" href={overviewSearchHref({ ...filters, school: '' })} aria-label={`移除篩選：${schoolName}`}>{schoolName} <span aria-hidden="true">×</span></a>{/if}
      {#if filters.term !== 'all'}
        <a class="active-chip" class:default-chip={termDefault} href={allTerms} aria-label={termDefault ? undefined : `移除篩選：${filters.term} 學期`}>
          <span>{filters.term}<span class="term-word">{' 學期'}</span>{#if termDefault}（預設）<span class="sr-only">改查全部學期</span>{/if}</span>
          <span aria-hidden="true">×</span>
        </a>
      {/if}
      {#if filters.department}<FilterChip {url} name="department" label={filters.department} />{/if}
      {#each extraLabels as { name, label }}<FilterChip {url} {name} {label} />{/each}
      {#if !isEmpty && (extraLabels.length || filters.school || filters.department || !termDefault)}<a class="clear" href={relaxed} aria-label="清除篩選">清除<span class="clear-word">篩選</span></a>{/if}
    </div>
  {/if}
{/snippet}

{#snippet facets()}
  <nav class="quick-filters" aria-label={`依${facetLabel}縮小範圍`}>
    {#each facetEntries as [key, count] (key)}
      <a class="quick-chip" aria-current={facetKind === 'term' && filters.term === key ? 'true' : undefined}
        onclick={(event) => editMenu(event, facetKind, key)}
        href={overviewSearchHref({ ...filters, [facetKind]: key })}>
        {facetKind === 'school' ? schools.find(({ slug }) => slug === key)?.name ?? key : key} <span class="ui-tabular">{displayValue(count)} 班</span>
      </a>
    {/each}
  </nav>
{/snippet}

{#snippet markMatch(text: string)}
  {@const match = keywordMatch(text)}{#if match}{match[0]}<mark>{match[1]}</mark>{match[2]}{:else}{text}{/if}
{/snippet}

{#snippet sortLink(sort: 'title' | 'enrolled', label: string)}
  {@const active = filters.sort === sort}
  {@const order = searchSorts.find((option) => option.value === sort)!.label}
  <a class="sort-link" onclick={(event) => editMenu(event, 'sort', sort)} class:active aria-current={active ? 'true' : undefined} href={overviewSearchHref({ ...filters, sort })} data-sveltekit-keepfocus>{label}
    {#if active}<span>・{order}</span><span class="sr-only">（目前排序）</span>
    {:else}<span aria-hidden="true">↕</span><span class="sr-only">，切換為{order}</span>{/if}
  </a>
{/snippet}

{#snippet unavailable()}
  <!-- The catalog is down: retry first, and what still works without it. -->
  <div class="fix-actions">
    <a class="button primary" href={overviewSearchHref({ ...filters, page: search.page }) + (page.url.searchParams.has('exact') ? '&exact=1' : '')} data-sveltekit-reload>再試一次</a>
    {#if saved}<a class="text-action" href="/shortlist">看候選清單（<span class="ui-tabular">{saved}</span> 班）</a>{/if}
  </div>
{/snippet}

<!-- A wider scope with its number of sections; the ones that would find something stand out. -->
{#snippet widen(to: string, label: string, count: number | null)}
  {#if count !== 0}
    <a class="widen" class:found={count} href={to}>
      {label}{#if count !== null} <span class="ui-tabular">{displayValue(count)} 班</span>{/if}
      {#if to === allSchools && filters.department}（不限單位）{/if}
    </a>
  {/if}
{/snippet}

{#snippet fixQuery()}
  {@const long = Array.from(filters.query).length > 100}
  <div class="fix-actions">
    <!-- One primary fix: trimming when the text is only too long, otherwise editing it. -->
    <a class="button" class:primary={!long} class:secondary={long} href="#course-keyword" onclick={(event) => {
      const input = document.getElementById('course-keyword');
      if (!(input instanceof HTMLInputElement)) return;
      event.preventDefault();
      input.focus();
      input.select();
    }}>修改關鍵字</a>
    {#if long}
      <a class="button primary" href={overviewSearchHref({ ...filters, query: Array.from(filters.query.replace(/\s+/g, ' ')).slice(0, 100).join('').trim() })}>改用前 100 字搜尋</a>
    {/if}
    {#if !long}<a class="button secondary" href={overviewSearchHref({ ...filters, query: '' })}>清除關鍵字</a>{/if}
  </div>
{/snippet}

<!-- aria-busy sits on the result lists only, so the 「正在搜尋」 status above them is read at once. -->
<section class="results" aria-label="搜尋結果" tabindex="-1">
  {#if !result}
    <div id="search-problem">
    {#if search.invalidExtra}
      <EmptyState level={2} title="請檢查進階條件" description={[search.invalidDay && '星期請選週一到週日。', search.invalidCredits && '學分需為非負數。', search.invalidPeriod && '一次請輸入一個節次代號。'].filter(Boolean).join('') || '請檢查時段、學分和名額條件。'}>
        {#snippet action()}
          {#if search.invalidPeriod && !search.invalidDay && !search.invalidCredits && !pendingFilters}
            {#each [...new Set(filters.period?.split(/[、,，]/u).map((value) => value.trim()).filter(Boolean))] as period}
              <a class="button secondary" href={overviewSearchHref({ ...filters, period })}>改查第 {period} 節</a>
            {/each}
          {/if}
          <a class="button secondary" href={withoutTimes}>清除時段、學分與名額條件</a>
        {/snippet}
      </EmptyState>
    {:else if invalid}
      <!-- An input to fix, not an outage: a neutral panel (the field itself carries the error). -->
      <EmptyState level={2} title="關鍵字太長或含有換行" description="請依搜尋框下的說明修改；學校與學期條件會保留。" action={fixQuery} />
    {:else}
      <ErrorState level={2} title="暫時無法取得搜尋結果"
        description={'目前無法連線到課程資料庫，搜尋條件已保留。' + (saved ? `候選清單裡的 ${saved} 個班次仍在，但班次細節可能暫時無法顯示。` : '')}
        action={unavailable} />
    {/if}
    {#if offline?.items.length}
      <OfflineList list={offline} title={offline.label === filters.query ? '上次在這個瀏覽器查到的班次' : `上次搜尋「${offline.label}」查到的班次`}
        note="資料庫恢復前，可以在看過的班次裡找、加入候選，或開校方課程頁確認；本站課程頁、人數與歷年要等恢復。" action="add" searchable={filters.query} />
    {/if}
    </div>
  {:else if !result.total}
    {@const alternative = search.alternatives[0]}
    <div class="empty-recovery">
      {#key formVersion}<OverviewSearchForm {schools} {terms} {filters} {departments} bind:expanded bind:pendingFilters empty collapsible={Boolean(alternative)}
        departmentHint={search.departmentProblem === 'missing'
          ? `${schoolName}的收錄資料沒有「${filters.department}」。請更改或移除開課單位。`
          : search.departmentProblem === 'ambiguous' ? `${schoolName}有多個單位符合「${filters.department}」，請選擇完整名稱。` : undefined}
        keywordHint={search.wider.withoutExtra
          ? `有 ${displayValue(search.wider.withoutExtra)} 班符合基本條件，但沒有一班符合「${extraLabels.map(({ label }) => label).join('、')}」。${filters.period ? '請確認學校使用的節次代號。' : ''}`
          : alternative ? undefined
          : search.wider.allTerms === 0 ? '目前條件下，全部學期都查無符合的班次。'
          : '可改用較短的課名、完整課號或教師姓名。'} />{/key}
      {#if alternative && !pendingFilters}
        <nav class="empty-examples" aria-label="搜尋建議">
          <strong>{alternative.label}{#if suggested} · <span id="apply-suggestion">套用建議，查看全部班次</span>{/if}</strong>
          {#if alternative.unapplied.length}<span class="left-out">未套用：{alternative.unapplied.join('、')}</span>{/if}
          {#if alternative.classCode}<span>查詢未限定班次 {alternative.classCode}，班數包含所有班次。</span>{/if}
          {#each search.alternatives as choice, index (overviewSearchHref({ ...filters, ...choice }))}
            {#if index > 0 && choice.label !== search.alternatives[index - 1].label}
              <strong class="separate">{choice.label}</strong>
            {/if}
            <a class="widen" class:found={choice.label === alternative.label} href={overviewSearchHref({ ...filters, ...choice })}
              aria-describedby={suggested && index === 0 ? 'apply-suggestion' : undefined}>
              <span>{[choice.query || '不限課名', choice.schoolName, choice.instructor && `教師 ${choice.instructor}`, choice.credits != null && choice.credits !== filters.credits && `${choice.credits} 學分`, choice.day && choice.day !== filters.day && courseDays[choice.day - 1], choice.period && choice.period !== filters.period && `第 ${choice.period} 節`, choice.term === 'all' && choice.askedTerm ? `全部學期（${choice.askedTerm} 沒有符合的班次）` : choice.term !== filters.term && (choice.term === 'all' ? '全部學期' : `${choice.term} 學期`)].filter(Boolean).join('・')}</span>
              <span class="ui-tabular">{displayValue(choice.total)} 班</span>
            </a>
          {/each}
        </nav>
        {#if search.preview.length}
          <section class="preview" aria-label="建議班次" {@attach trackOperated}>
            <div class="preview-heading">
              <h2>預覽{alternative.classCode ? `班次 ${alternative.classCode}` : ` ${search.preview.length} 班`}{alternative.instructor ? ` · ${alternative.query} · ${alternative.instructor}` : ''}</h2>
              <a class="text-action" href="#course-keyword">修改原搜尋</a>
            </div>
            <p class="imported-note">名額為匯入時資料，非即時。</p>
            {#each search.preview as course (course.id)}
              <article>
                <SectionSummary offering={course} linkLabel={which(course)} heading="h3" markLink linkTeachers>
                  {#snippet actions()}<ShortlistToggle id={course.id} label={offeringLabel(course)} size="compact" />{/snippet}
                </SectionSummary>
              </article>
            {/each}
          </section>
        {/if}
      {/if}
      {#if !pendingFilters}
        {#if hasFilters && canWiden}
          <div class="empty-actions">
            <strong>放寬條件</strong>
            {#if extraLabels.length}
              {@render widen(withoutExtra, filters.instructor ? '不限教師、時段、學分與名額' : '不限時段、學分與名額', search.wider.withoutExtra)}
              {#each extraLabels as { name, label }}<FilterChip {url} {name} {label} />{/each}
            {/if}
            {#if filters.term !== 'all'}{@render widen(allTerms, '查全部學期', search.wider.allTerms)}{/if}
            {#if filters.school && allSchools !== relaxed}{@render widen(allSchools, '改搜所有學校', search.wider.allSchools)}{/if}
            {#if filters.department}<FilterChip {url} name="department" label={filters.department} />{/if}
            {#if relaxed !== allTerms && (!extraLabels.length || relaxed !== withoutExtra)}{@render widen(relaxed, filters.query ? '保留關鍵字，清除篩選' : '清除篩選', search.wider.everywhere)}{/if}
          </div>
        {/if}
        {#if !alternative && !search.departmentProblem && !search.wider.withoutExtra && !search.suggestions.length && shorterQuery}
          <nav class="empty-examples" aria-label="較短的關鍵字">
            <strong>試試較短的關鍵字</strong>
            <a class="button secondary" href={overviewSearchHref({ ...filters, query: shorterQuery })}>{shorterQuery}</a>
          </nav>
        {/if}
        {#if !search.wider.withoutExtra && (search.suggestions.length || search.exampleQueries.length)}
          <nav class="empty-examples" aria-label="搜尋建議">
            <strong>{search.suggestions.length ? '相近的關鍵字' : '跨學期搜尋範例'}</strong>
            {#each search.suggestions as query (query)}
              <a class="button secondary" href={overviewSearchHref({ ...filters, query })}>{query}</a>
            {/each}
            {#if !search.suggestions.length}
              {#each search.exampleQueries as query (query)}
                <a class="button secondary" href={overviewSearchHref({ query, term: 'all' })}>{query}</a>
              {/each}
            {/if}
          </nav>
        {/if}
      {/if}
      <nav class="empty-browse" aria-label="依學校瀏覽">
        {#if browseSchools.length}
          <h2>依校瀏覽：{filters.school ? '其他學校中' : ''}收錄學期最多的 {browseSchools.length} 校</h2>
          <ul>{#each browseSchools as school (school.slug)}<li><a class="quick-chip" href={`/schools/${encodeURIComponent(school.slug)}`}><span class="browse-name">{school.name}</span><span class="ui-tabular">收錄 {school.termCount} 期</span><span aria-hidden="true">→</span></a></li>{/each}</ul>
        {/if}
        <a class="text-action" href="/schools?view=all#directory">看所有學校 <span aria-hidden="true">→</span></a>
      </nav>
    </div>
  {:else}
    <div class="result-top">
      <div class="result-summary">
        {#if pending}
          <p class="range pending"><span class="spinner" aria-hidden="true"></span>正在搜尋…下方仍是上一批結果</p>
        {:else if range}
          <p class="ui-tabular range">{range}</p>
        {/if}
        {#if totalPages > 1}
          <Pagination {url} page={search.page} {totalPages} label="班次分頁（結果前）" compact showPageWords />
        {/if}
      </div>
      <!-- How the list looks is one menu: its button says what is in use, and the results start one row higher. -->
      <details name="result-display" bind:this={displayMenu} {@attach detailsPopover}>
        <summary>排序與顯示 <span class="display-now">{[sortLabel, groupMode === 'title' ? '依課名分組' : groupMode === 'term' ? '依學期分組' : '', enhanced && compact ? '精簡' : ''].filter(Boolean).join('・')}</span></summary>
        <div class="display-options">
          <div class="display-menus">
            <FilterSelect name="sort" form="course-search" label={groupMode === 'none' ? '排序' : groupMode === 'title' ? '各學期內排序' : '組內排序'} options={sortOptions} allLabel={null} value={filters.sort}
              onchange={applyDisplay} />
            <FilterSelect name="group" form="course-search" label="分組方式" allLabel="不分組" value={filters.group ?? ''}
              options={[{ value: 'title', label: '依課名' }, { value: 'term', label: '依學期' }]} onchange={applyDisplay} />
            <noscript><button class="button secondary" form="course-search">套用排序與分組</button></noscript>
            {#if enhanced && (courses.length > 1 || compact)}
              <!-- Both views are named, and the current one is marked: neither has to be guessed from the other. -->
              <div class="density" role="group" aria-label="顯示方式">
                <button type="button" aria-label="精簡顯示" aria-pressed={compact} onclick={() => setCompact(true)}>精簡</button>
                <button type="button" aria-label="完整顯示" aria-pressed={!compact} onclick={() => setCompact(false)}>完整</button>
              </div>
            {/if}
          </div>
          {#if groupMode === 'title'}<p>學期由新到舊，同學期再依學校與課號分開。</p>{/if}
          {#if facetEntries.length > 1}
            <p><strong>本頁{facetLabel}</strong> {pendingFilters ? '選取後，和其他修改一起套用。' : `選取後篩選全部結果。`}</p>
            {@render facets()}
          {/if}
        </div>
      </details>
      <p class="imported-note" class:pinned class:solo={totalPages === 1} class:waiting={pending && !pinned && totalPages === 1}><span>名額為匯入時資料，非即時</span>{#if pending && !pinned && totalPages === 1}<strong>搜尋中…</strong>{/if}</p>
    </div>
    {#if pinned || totalPages > 1}
      <!-- Keep the shortcuts in normal flow. Saved rows repeat the path into comparison. -->
      <div class="page-pin" class:single={totalPages === 1}>
        <span class="pin-context ui-tabular" class:pending>{pending ? '搜尋中…' : range || '匯入時名額，非即時'}</span>
        <a class="pin-saved text-action" href="/shortlist" aria-label={`候選 ${saved} 班，查看全部候選`}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.75h11a.75.75 0 0 1 .75.75v15.6l-6.25-4.2-6.25 4.2V4.5a.75.75 0 0 1 .75-.75Z" /></svg>
          候選 <span class="ui-tabular">{saved}</span></a>
        {#if totalPages > 1}<a class="mobile-jump text-action" href="#search-pagination"
          aria-label={`第 ${search.page}/${totalPages} 頁：跳到分頁`}>第 {search.page}/{totalPages} 頁 <span aria-hidden="true">↓</span></a>{/if}
      </div>
    {/if}
    <!-- One result component on every viewport (SectionSummary): wide lists lay each section out in one row
         under a sticky column header; narrow ones stack the same facts as label/value pairs. -->
    <div class="results-list" id="search-results" tabindex="-1" aria-busy={pending} {@attach trackOperated}>
      <!-- Outside the keyed rows, so a sort link keeps the focus after it re-sorts them. -->
      <div class="list-head">
        <span class="head-course">{@render sortLink('title', '課程')}</span>
        <span class="head-facts">
          <span aria-hidden="true">教師</span>
          <span aria-hidden="true">{compact ? '上課時間' : '時間地點'}</span>
          <span aria-hidden="true">學分</span>
          <span>{@render sortLink('enrolled', '修課／名額')}</span>
        </span>
        <span class="head-save">{#if totalPages > 1}<a class="head-page ui-tabular" href="#search-pagination" aria-label={`第 ${search.page}/${totalPages} 頁：跳到分頁`}>第 {search.page}/{totalPages} 頁 <span aria-hidden="true">↓</span></a>{:else}<span aria-hidden="true">候選</span>{/if}</span>
      </div>
      {#key `${href}|${result.offset}`}
      {#each groups as [key, rows] (key)}
        {#if groupMode === 'title' && rows.length > 1}
          <section class="course-group" aria-label={key}>
            <h2 class="group-heading">{key} <span class="group-count">本頁 {new Set(rows.map(({ school }) => school)).size} 校、{rows.length} 班</span></h2>
            {#each courseParts(rows) as part (part.term)}
              {#if part.folded}
                <details class="older">
                  <summary>{part.term} 學期 <span class="group-count">{part.schools > 1 ? `${part.schools} 校、` : ''}{part.count} 班</span></summary>
                  {@render termPart(part)}
                </details>
              {:else}{@render termPart(part)}{/if}
            {/each}
          </section>
        {:else if groupMode === 'term'}
          <section class="course-group" aria-label={`${key} 學期`}>
            <h2 class="group-heading">{key} 學期 <span class="group-count">本頁 {rows.length} 班</span></h2>
            {#each rows as course (course.id)}{@render resultItem(course, 'h3', true)}{/each}
          </section>
        {:else}
          {#each rows as course (course.id)}{@render resultItem(course, groupMode === 'none' ? 'h2' : 'h3')}{/each}
        {/if}
      {/each}
      {/key}
    </div>
    {#snippet termPart({ term, folded, parts }: TermPart)}
      {#each parts as part (part.key)}
        <h3 class="part-heading">
          {#if !filters.school}<strong>{schoolShort(part.schoolName)}</strong>{/if}
          {#if !folded && filters.term === 'all'}<span class="mono">{term}</span>{/if}
          <span class="mono">{part.courseCode}</span>
          {#if part.credits}<span>{part.credits}</span>{/if}
        </h3>
        {#each part.rows as course (course.id)}{@render resultItem(course, 'h4', true, part)}{/each}
      {/each}
    {/snippet}
    {#snippet resultItem(course: Offering, level: 'h2' | 'h3' | 'h4', inTerm = false, part?: CoursePart)}
      <article class="result">
        <SectionSummary {compact} hideDemo={allDemo} offering={course} linkLabel={part ? whichSection(course) : which(course)} heading={level} hideSchool={Boolean(filters.school)} hideTerm={inTerm || filters.term !== 'all'}
          sectionOnly={Boolean(part)} creditsStated={Boolean(part?.credits)}
          scheduleLimit={1} linkTeachers markLink>
          {#snippet titleText()}<span class="course-title" title={course.title}>{@render markMatch(course.title)}</span>{/snippet}
          {#snippet teacherText(name: string)}{@render markMatch(name)}{/snippet}
          {#snippet actions()}<ShortlistToggle id={course.id} label={offeringLabel(course)} size="compact" />{/snippet}
        </SectionSummary>
        {#if latestSaved === course.id}
          <div class="saved-actions">
            <a href="/shortlist">看候選清單（{saved} 班）→</a>
            {#if totalPages > 1}<a href="#search-pagination">跳到分頁 ↓</a>{/if}
          </div>
        {/if}
      </article>
    {/snippet}
    <div class="result-footer" class:paged={totalPages > 1} id="search-pagination" tabindex="-1">
      {#if totalPages > 1}
        {#key `${href}|${result.offset}`}
          <Pagination {url} page={search.page} {totalPages} label="班次分頁（結果後）" jump compact showPageWords />
        {/key}
      {/if}
      <a class="back-to-top text-action" href="#search-top">回到頂端 ↑</a>
    </div>
    {#if hasDemo}<p class="demo-note">{allDemo ? '本頁' : '標示「示範」的'}班次不是校方實際開課資料。</p>{/if}
  {/if}
</section>

<!-- While the catalog is down, changing the search comes after the error and the kept results. -->

<style>
  .search-header { overflow-wrap: anywhere; container-type: inline-size; }
  .has-results { display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; align-items: center; }
  .result-actions { display: flex; align-items: center; flex-wrap: wrap; justify-content: end; column-gap: var(--space-2); }
  .jump-results { display: inline-flex; gap: var(--space-1); align-items: center; min-block-size: var(--target-min); font-size: var(--t-sm); font-weight: 500; }
  @media (max-width: 56rem) {
    .results-list { scroll-margin-block-start: calc(var(--target-min) + var(--space-2)); }
  }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  h1 { margin: 0; font-size: var(--t-3xl); line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); overflow-wrap: anywhere; text-wrap: balance; }
  /* A very long query must not push the results (or an error about it) below the fold. */
  .search-header h1 { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .toolbar { container-type: inline-size; }
  /* While new results load, the old ones stay readable but clearly stale. */
  /* Stale results lose their colour, not their contrast: text stays readable while the new page loads. */
  .fix-actions { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: var(--space-2) var(--space-4); }
  .dek { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-2); margin: var(--space-1) 0 0; color: var(--muted); font-size: var(--t-base); }
  .dek strong { color: var(--ink); }
  .toolbar { margin-block-start: var(--space-2); padding: var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); }
  .active-filters { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-1) var(--space-2); color: var(--muted); font-size: var(--t-sm); }
  .active-chip, .clear, .quick-chip { display: inline-flex; align-items: center; gap: var(--space-2); min-height: var(--target-min); padding-inline: var(--space-3); border-radius: var(--radius-pill); font-weight: 500; }
  .active-chip { background: var(--brand-wash); color: var(--brand-ink); text-decoration: none; }
  .active-chip.default-chip { background: transparent; box-shadow: inset 0 0 0 1px var(--control-line); color: var(--ink-2); font-weight: 550; }
  .active-filters .clear { gap: 0; }
  .clear:hover, .active-chip:hover { text-decoration: underline; }
  .density { display: inline-flex; border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); overflow: clip; }
  .density button { min-block-size: calc(var(--target-min) - 2px); min-inline-size: var(--target-min); padding-inline: var(--space-2); border: 0; background: transparent; color: var(--ink-2); font: inherit; font-size: var(--t-sm); cursor: pointer; }
  .density button + button { border-inline-start: 1px solid var(--control-line); }
  .density button[aria-pressed='true'] { background: var(--brand-wash); color: var(--brand-ink); font-weight: 650; }
  .density button:hover { text-decoration: underline; }
  .density button:focus-visible { outline: var(--focus-ring); outline-offset: -3px; }
  .imported-note strong { display: none; color: var(--brand-ink); }
  .imported-note { margin: 0; color: var(--muted); font-size: var(--t-sm); }
  .result-top { position: relative; z-index: 5; }
  .result-top summary { min-height: var(--target-min); padding-inline: var(--space-1); align-content: center; cursor: pointer; color: var(--brand-ink); font-size: var(--t-sm); font-weight: 500; }
  .result-top details[open] summary { color: var(--ink); }
  .display-options { display: grid; gap: var(--space-2); position: absolute; inset: 100% 0 auto auto; z-index: 3; width: min(24rem, 100%); max-block-size: min(26rem, 45vh); overflow: auto; padding: var(--space-3); border: 1px solid var(--control-line); border-radius: var(--radius-card); background: var(--panel-raised); color: var(--ink-2); font-size: var(--t-sm); }
  .display-now { color: var(--ink-2); font-weight: 450; }
  .display-menus { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .display-options p { margin: 0; text-wrap: pretty; }
  .quick-chip[aria-current] { background: var(--brand-wash); color: var(--brand-ink); }
  .quick-filters { display: flex; flex-wrap: wrap; min-width: 0; align-items: center; gap: var(--space-1); margin: 0; font-size: var(--t-sm); }
  .quick-chip { max-width: 100%; padding-inline: var(--space-2); border: 1px solid var(--line); background: var(--panel-raised); color: var(--ink-2); font-size: var(--t-sm); overflow-wrap: anywhere; text-decoration: none; }
  .quick-chip span { min-width: 1.4rem; border-radius: var(--radius-pill); background: var(--panel-raised); text-align: center; }
  .quick-chip:hover { background: var(--brand-wash); color: var(--brand-ink); text-decoration: underline; }
  .results { min-width: 0; margin-block-start: var(--space-2); }
  .result-top { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); align-items: center; margin-block-end: var(--space-1); }
  .result-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); margin-inline-end: auto; }
  .result-summary:empty { display: none; }
  .result-summary :global(nav) { font-size: var(--t-sm); }
  .result-top > .imported-note { order: -1; margin-inline-end: auto; }
  .range { margin: 0; color: var(--ink-2); font-size: var(--t-sm); }
  .range.pending { display: inline-flex; align-items: center; gap: var(--space-1); padding: 2px var(--space-2); border-radius: var(--radius-pill); background: var(--brand-wash); color: var(--brand-ink); font-weight: 650; }
  .spinner { inline-size: 0.85em; block-size: 0.85em; border: 2px solid currentColor; border-inline-end-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
  /* Stale rows are inert while the next page loads: their buttons look it too. */
  /* A match reads as emphasis, not as a selected or visited state. */
  mark { background: none; color: inherit; font-weight: 750; text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 0.18em; text-decoration-color: color-mix(in srgb, var(--brand) 70%, transparent); }
  .mobile-jump.text-action { display: none; }
  .saved-actions { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 0 var(--space-2); padding-inline: var(--space-2); background: var(--brand-wash); }
  .saved-actions a { display: inline-flex; align-items: center; min-height: var(--target-min); font-size: var(--t-sm); font-weight: 500; }
  .page-pin, .pin-saved.text-action { display: none; }
  .pin-context.pending { color: var(--brand-ink); font-weight: 650; }
  .pin-context { flex: 1 1 auto; min-inline-size: 0; overflow: hidden; color: var(--ink-2); font-size: var(--t-sm); text-overflow: ellipsis; white-space: nowrap; }
  /* Large text: the two links fill the bar, so the position gives way rather than showing half a character. */
  .page-pin { container-type: inline-size; }
  @container (max-width: 16em) { .pin-context:not(.pending) { display: none; } .pin-context.pending ~ .mobile-jump.text-action { display: none; } }
  .head-page { color: var(--brand-ink); font-weight: 500; text-decoration: none; white-space: nowrap; }
  .head-page:hover { text-decoration: underline; }
  .result-footer { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin-block-start: var(--space-2); }
  .demo-note { margin: 0; color: var(--muted); font-size: var(--t-base); }
  .demo-note { margin-block-start: var(--space-1); font-size: var(--t-sm); }
  .empty-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-block-start: var(--space-3); font-size: var(--t-base); }
  .empty-actions strong { flex-basis: 100%; }
  .widen { display: inline-flex; align-items: center; gap: var(--space-2); min-block-size: var(--target-min); padding-inline: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--panel-raised); font-weight: 500; text-decoration: none; }
  .widen .ui-tabular { white-space: nowrap; color: var(--ink-2); font-size: var(--t-sm); }
  .widen.found { border-color: var(--brand); background: var(--brand-wash); }
  .widen.found .ui-tabular { color: var(--ink); font-weight: 700; }
  .widen:hover { border-color: var(--brand-ring); text-decoration: underline; }
  .left-out { flex-basis: 100%; color: var(--ink); font-size: var(--t-base); }
  .separate { flex-basis: 100%; font-size: var(--t-sm); color: var(--ink-2); }
  .preview { margin-block: var(--space-3); }
  .preview-heading { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--space-2); }
  .preview h2 { font-size: var(--t-md); margin: 0; }
  .preview article { padding-block: var(--space-2); border-block-start: 1px solid var(--line); }
  .preview a { display: inline-flex; align-items: center; min-block-size: var(--target-min); }
  .empty-recovery { container-type: inline-size; margin: var(--space-3) 0 0; padding: clamp(.75rem, 3vw, 1.5rem); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); overflow-wrap: anywhere; }
  .empty-examples { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); margin-block-start: var(--space-4); font-size: var(--t-base); }
  .empty-examples .button { border-radius: var(--radius-pill); }
  .empty-browse { margin-block-start: var(--section-content-gap); padding-block-start: var(--space-3); border-block-start: 1px solid var(--line); }
  .empty-browse h2 { margin: 0 0 var(--space-2); color: var(--ink); font-size: var(--t-base); }
  .empty-browse .quick-chip { display: inline-flex; gap: var(--space-2); padding-inline: 0; border-color: transparent; background: transparent; color: var(--brand-ink); }
  .empty-browse .quick-chip .ui-tabular { color: var(--muted); font-weight: 450; }
  .empty-browse .quick-chip span { background: transparent; min-width: 0; }
  .empty-browse .browse-name { text-align: start; font-size: var(--t-base); }

  .empty-browse ul { display: grid; grid-template-columns: repeat(2, minmax(0, max-content)); column-gap: var(--space-5); list-style: none; padding: 0; margin: 0; }
  .text-action { display: inline-flex; align-items: center; gap: var(--space-1); min-block-size: var(--target-min); }
  .button { display: inline-flex; align-items: center; justify-content: center; min-height: var(--target-min); padding-inline: var(--space-3); border: 1px solid transparent; border-radius: var(--radius-control); text-decoration: none; font: inherit; font-weight: 500; cursor: pointer; }
  .button:hover { text-decoration: underline; }
  .secondary { border-color: var(--control-line); background: transparent; color: var(--brand-ink); }
  .button.primary { font-weight: 650; border-color: var(--brand); background: var(--brand); color: var(--on-brand); }
  /* Results: one list of SectionSummary rows on every viewport. The list owns the column template, so the
     wide header row and each row's facts share the same tracks (SectionSummary reads --summary-cols). */
  .results-list {
    --search-grid: minmax(0, 1.25fr) minmax(0, 3.4fr) 5.5rem;
    --search-facts: minmax(0, .7fr) minmax(0, 2.1fr) minmax(0, .8fr) minmax(11rem, 1.1fr);
    --search-pad: var(--space-2) var(--space-3);
    container: results / inline-size;
    border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel-raised);
  }
  /* Stale results lose their colour, not their contrast: text stays readable while the new page loads. */
  /* The previous batch stays readable and usable while the next one loads; only its colour is muted. */
  .results-list[aria-busy='true'] { filter: saturate(0.35); transition: filter 120ms ease 150ms; }
  .list-head { display: none; }
  .result { position: relative; min-inline-size: 0; padding: var(--search-pad); overflow-wrap: anywhere; }
  /* The shell already reserves its height. Leave room for the pinned page or column header too. */
  :global(html:not([data-large-text])) .result :global(:is(a, button, summary, input, select)) {
    scroll-margin-block-start: calc(var(--target-min) + var(--space-4));
  }
  .result + .result, .course-group + .result, .course-group + .course-group, .result + .course-group, .list-head + .course-group { border-block-start: 1px solid var(--line); }
  .list-head + .result { border-block-start: 0; }
  .result:global(.returned), .preview article:global(.returned) { background: var(--brand-wash); box-shadow: inset 3px 0 0 var(--brand); }
  .result :global(.section-summary) { --summary-cols: var(--search-facts); }
  .result :global(.section-summary .title a:not(:hover, :focus-visible)) { text-decoration: none; }
  .course-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .group-heading { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-2); margin: 0; padding: var(--space-1) var(--space-3); border-block-end: 1px solid var(--line); background: var(--brand-wash); color: var(--ink); font-size: var(--t-base); line-height: var(--leading-tight); }
  .course-group:first-of-type .group-heading { border-start-start-radius: inherit; border-start-end-radius: inherit; }
  /* What the sections below share, once. */
  .part-heading { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); margin: 0; padding: var(--space-2) var(--space-3) var(--space-1); border-block-start: 1px solid var(--line); background: var(--panel); color: var(--ink-2); font-size: var(--t-sm); font-weight: 500; }
  .part-heading strong { color: var(--ink); }
  .part-heading .mono { font-family: var(--font-mono); }
  .group-heading + .part-heading { border-block-start: 0; }
  .part-heading + .result { border-block-start: 1px solid var(--line); }
  .older { border-block-start: 1px solid var(--line); }
  .older > summary { min-block-size: var(--target-min); padding-inline: var(--space-3); align-content: center; color: var(--brand-ink); font-size: var(--t-sm); font-weight: 500; cursor: pointer; }
  .older > summary:hover { background: var(--hover-row); }
  .older > summary:focus-visible { outline: var(--focus-ring); outline-offset: -3px; }
  .group-count { color: var(--ink-2); font-size: var(--t-sm); font-weight: 450; }
  .sort-link { display: inline-flex; align-items: center; gap: 2px; min-block-size: var(--target-min); color: var(--brand-ink); font-weight: 500; text-decoration: none; }
  .sort-link span { font-size: var(--t-xs); font-weight: 500; }
  .sort-link:hover { text-decoration: underline; }
  .sort-link.active { font-weight: 750; text-decoration: underline; text-underline-offset: .25em; }
  /* Wide: each section on one row — course | the four facts | 候選 — under a sticky header with the same tracks. */
  @container results (min-width: 60rem) {
    .list-head {
      display: grid; grid-template-columns: var(--search-grid); gap: 0 var(--space-3); align-items: center;
      position: sticky; top: var(--shell-height); z-index: 4;
      padding: 0 var(--space-3); border-block-end: 1px solid var(--line); border-start-start-radius: var(--radius-panel); border-start-end-radius: var(--radius-panel);
      background: var(--table-head); color: var(--ink-2); font-size: var(--t-sm); font-weight: 500;
    }
    .head-facts { display: grid; grid-template-columns: var(--search-facts); align-items: center; gap: 0 var(--space-4); }
    .head-save { text-align: end; }
    .result { padding-block: var(--space-2); }
    .result :global(.section-summary) { grid-template-columns: var(--search-grid); align-items: start; }
    .result :global(.section-summary .head) { grid-area: 1 / 1; }
    .result :global(.section-summary .facts) { grid-area: 1 / 2; font-size: var(--t-base); }
    .result :global(.section-summary .actions) { grid-area: 1 / 3; }
    .result :global(.section-summary .title) { font-size: var(--t-base); }
    .result :global(.section-summary .fact:not(.teachers) dd) { padding-block-start: .2rem; }
    /* The header names each column, so the per-row labels are spoken but not shown. */
    .result :global(.section-summary dt) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
  /* Large text: nothing is pinned, so the header and the key scroll with the list. */
  :global(html[data-large-text]) .list-head, :global(html[data-large-text]) .page-pin { position: static; box-shadow: none; }
  @media (max-width: 56rem) {
    .result-summary { gap: 0 var(--space-2); }
    .page-pin:not(.single) { display: flex; }
    .page-pin { align-items: center; gap: var(--space-2); margin-inline: calc(-1 * var(--space-1)); padding-inline: var(--space-1); border-block-end: 1px solid var(--line); background: var(--bg); box-shadow: 0 8px 8px -8px rgb(0 0 0 / 0.28); }
    .mobile-jump.text-action { display: inline-flex; flex: none; min-block-size: var(--target-min); margin-inline-start: auto; padding-inline: var(--space-1); font-size: var(--t-sm); }

    .page-pin ~ .result-footer { scroll-margin-block-start: var(--target-min); }
    .result-footer.paged { justify-content: center; padding: var(--space-1) var(--space-2); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel); }
    .result-footer.paged .back-to-top { justify-content: center; flex-basis: 100%; }
    .result-footer :global(.compact details form) { position: static; border: 0; padding-inline: 0; }
  }
  /* The same width at which the site header stops being sticky, and with it its own 候選 link. */
  @media (max-width: 39rem) {
    .page-pin.single { display: flex; }
    :global(html:not([data-large-text])) .result-top > .imported-note.pinned.solo { display: none; }

    .pin-context { order: 1; text-align: end; }
    .pin-saved.text-action { display: inline-flex; flex: none; min-block-size: var(--target-min); padding-inline: var(--space-1); color: var(--brand-ink); font-size: var(--t-sm); font-weight: 500; }
    .pin-saved svg { flex: none; inline-size: 1.15em; block-size: 1.15em; }
    .pin-saved + .mobile-jump.text-action { margin-inline-start: 0; }
  }
  @media (max-width: 37rem) {
    h1 { font-size: var(--t-2xl); }
    .has-results h1 { display: block; line-clamp: none; }
    /* A short query shares its line with the count; a longer one takes the width it needs and the count moves down. */
    .has-results h1 { flex: 0 1 auto; max-inline-size: 100%; }
    .has-results .result-actions { margin-inline-start: auto; }
    .has-results h1 span { font-size: var(--t-lg); }
    .result-top > details > summary { min-inline-size: var(--target-min); }
    :global(html[data-large-text]) .has-results { flex-wrap: wrap; gap: 0; }
    .toolbar { margin-block-start: var(--space-2); }
    .applied-word { display: none; }
    .active-filters { column-gap: var(--space-1); }
    .active-filters :is(.active-chip, .clear) { padding-inline: var(--space-1); gap: var(--space-1); }
    .active-filters .clear { min-inline-size: var(--target-min); justify-content: center; }
    .term-word, .clear-word { display: none; }
    .toolbar { padding-inline: var(--space-2); }
    .results { margin-block-start: var(--space-1); }
    /* The context row carries the page range on phones. */
    .result-top { gap: 0 var(--space-2); }
    .result-summary { order: 1; flex-basis: auto; margin-inline-end: 0; }
    .result-top > .imported-note { order: 1; margin-inline: auto 0; }
    /* The bar right above the list says it on phones, in the place of the range, so nothing moves while loading. */
    .result-summary { display: none; }
    /* A single result has no bar: the note beside the menu gives way, on its own line. */
    .imported-note.waiting span { display: none; }
    .imported-note.waiting strong { display: inline; }
    .result-top summary { padding-inline: 0; }
    .empty-browse ul { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--space-2); }
    .empty-browse .quick-chip { display: grid; grid-template-columns: minmax(0, 1fr) auto; width: 100%; align-content: center; gap: 0 var(--space-1); line-height: var(--leading-tight); }
    .empty-browse .quick-chip :is(.browse-name, .ui-tabular) { grid-column: 1; text-align: start; }
    .empty-browse .quick-chip span:last-child { grid-area: 1 / 2 / 3; align-self: center; }
    .empty-recovery, .empty-examples, .empty-browse { margin-block-start: var(--space-2); }
  }
</style>
