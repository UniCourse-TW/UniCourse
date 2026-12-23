<script module lang="ts">
  /** The menu whose change started the current search, until the results arrive. */
  let changed: string | null = null;

  /** Applies a menu at once: the page neither scrolls nor takes the focus away from the menu being used. */
  export function applyMenu(select: HTMLSelectElement) {
    const { form } = select;
    if (!form || form.hasAttribute('data-pending-filters')) return;
    changed = select.name;
    // SvelteKit reads these while handling the submit event; a keyword search keeps its usual reset to the top.
    form.dataset.sveltekitKeepfocus = '';
    form.dataset.sveltekitNoscroll = '';
    form.requestSubmit();
    delete form.dataset.sveltekitKeepfocus;
    delete form.dataset.sveltekitNoscroll;
  }

  /** After navigation: when the form was rebuilt (results ↔ no results), focus the same menu in the new one. */
  export function refocusMenu() {
    const name = changed;
    changed = null;
    if (!name || (document.activeElement && document.activeElement !== document.body)) return;
    const form = document.getElementById('course-search');
    const menu = form instanceof HTMLFormElement ? form.elements.namedItem(name) : null;
    if (menu instanceof HTMLSelectElement) menu.focus();
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { navigating, page } from '$app/state';
  import type { School } from '@unicourse/api-client';
  import { courseDays, searchSorts, type OverviewSearchFilters } from './overview-paths';
  import { schoolShort } from './shortlist-format';
  import FilterSelect from './ui/FilterSelect.svelte';

  let { schools, terms, defaultTerm, filters, departments = null, externalSort = false, collapsible = false, expanded = $bindable(false), pendingFilters = $bindable(false), departmentHint, empty = false, compact = false, keywordHint, invalidId, invalidDay, invalidCredits, applied }: {
    schools: School[];
    terms: string[];
    /** The API's default term (`/api/terms/current`); the newest term may still cover only a few schools. */
    defaultTerm?: string | null;
    filters?: OverviewSearchFilters;
    departments?: string[] | null;
    externalSort?: boolean;
    collapsible?: boolean;
    expanded?: boolean;
    pendingFilters?: boolean;
    departmentHint?: string;
    empty?: boolean;
    compact?: boolean;
    keywordHint?: string;
    /** ID of an error message about the keyword; marks the field invalid and links the message. */
    invalidId?: string;
    invalidDay?: string;
    invalidCredits?: string;
    /** The applied-filter chips, on the same line as 「更多篩選」. */
    applied?: Snippet;
  } = $props();

  const departmentOptions = $props.id();
  const hintId = `${departmentOptions}-hint`;
  const dayErrorId = `${departmentOptions}-day`;
  const periodErrorId = `${departmentOptions}-period`;
  let invalidPeriod = $derived(/[、,，]/u.test(filters?.period ?? ''));
  let periodError = $derived(invalidPeriod);
  const creditErrorId = `${departmentOptions}-credits`;
  let dayError = $derived(Boolean(invalidDay));
  let creditError = $derived(Boolean(invalidCredits));
  // On first load the native disclosure may already be open. Leave it untouched until
  // hydration has finished, except when a validation error requires it to be open.
  let advancedOpen = $derived(Boolean(invalidDay || invalidCredits || invalidPeriod || (collapsible && expanded)));
  const sortLabelId = `${departmentOptions}-sort`;
  const applyNoteId = `${departmentOptions}-apply`;
  let selectedSchool = $derived(filters?.school ?? '');
  let selectedTerm = $derived(filters?.term ?? defaultTerm ?? terms[0] ?? 'all');
  let schoolOptions = $derived([
    ...(selectedSchool && !schools.some(({ slug }) => slug === selectedSchool) ? [{ value: selectedSchool, label: selectedSchool }] : []),
    ...schools.map(({ slug, name }) => ({ value: slug, label: slug === selectedSchool ? schoolShort(name) : name }))
  ]);
  let termOptions = $derived([{ value: 'all', label: '全部學期' }, ...terms.map((term) => ({ value: term, label: term }))]);
  let inlineDepartment = $derived(Boolean(selectedSchool && (!empty || departmentHint)));
  let advancedCount = $derived([filters?.day, filters?.period, filters?.credits, filters?.openSeats].filter((value) => value != null).length
    + Number(Boolean(filters?.department && !inlineDepartment)) + Number(Boolean(!externalSort && filters && filters.sort !== 'relevance')));
  // Same rule as the results' busy state (overview-search.svelte), so the button and the list agree.
  let loading = $derived(navigating.to?.url.pathname === '/' && navigating.from?.url.search !== navigating.to.url.search
    && (navigating.to.url.searchParams.has('q') || navigating.to.url.searchParams.has('term')));

  /** One helper line: a keyword hint (empty or invalid search) replaces the note on how the menus apply. */
  let applyNote = $derived(Boolean(filters && !keywordHint && !departmentHint && !pendingFilters));

  // A pending school choice has no catalog list yet. Don't offer the old
  // school's units or replace the input until the search is submitted.
  let draftSchool = $derived(filters?.school ?? '');
  let units = $derived(draftSchool === selectedSchool ? departments : null);
  let keyword = $state<HTMLInputElement>();
  let ready = $state(false);
  let advanced = $state<HTMLDetailsElement>();
  $effect(() => {
    if (!ready && advanced?.open) advancedOpen = true;
    ready = true;
  });

  function clearKeyword() {
    if (!keyword) return;
    keyword.value = '';
    pendingFilters = true;
    keyword.focus();
  }

  function changeFilter({ currentTarget: select }: Event & { currentTarget: HTMLSelectElement }) {
    if (!filters || !select.form) return;
    if (empty && (select.name === 'school' || select.name === 'term')) expanded = true;
    if (select.name === 'school') draftSchool = select.value;
    // With the panel open every field works the same way: change what you need, then 「套用篩選」 once.
    if (advancedOpen && select.name !== 'sort') pendingFilters = true;
    else applyMenu(select);
  }
</script>

{#snippet departmentField(value: string)}
  <div class="department-field">
    <label>
      <span>開課單位</span>
      {#key `${selectedSchool}|${value}`}
        <input name="department" oninput={() => pendingFilters = true} list={units?.length ? departmentOptions : undefined} defaultValue={value}
          placeholder={units?.length ? '輸入簡稱或選擇單位' : '輸入開課單位名稱'} maxlength="100" aria-describedby={departmentHint && !pendingFilters ? hintId : applyNote ? applyNoteId : undefined}
          aria-invalid={departmentHint && !pendingFilters ? 'true' : undefined} />
      {/key}
    </label>
  </div>
  {#if units?.length}
    <datalist id={departmentOptions}>
      {#each units as unit (unit)}<option value={unit}></option>{/each}
    </datalist>
  {/if}
{/snippet}

{#snippet searchButton()}
  <button type="submit" class="submit" aria-busy={loading}>{loading ? '搜尋中…' : '搜尋'}</button>
{/snippet}

  <form data-pending-filters={pendingFilters || undefined} class:foldable={collapsible && ready} class:expanded id="course-search" action="/" method="GET" role="search" aria-label="課程搜尋" class:result-filters={filters && !empty} class:has-department={filters && selectedSchool && !empty} class:empty class:compact>
    <div class="keyword">
      {#if ready && empty && filters?.query && !departmentHint && !keywordHint && !pendingFilters}
        <div class="keyword-heading">
          <label for="course-keyword">關鍵字</label>
          <button type="button" class="clear-keyword" aria-label="清除關鍵字" onclick={clearKeyword}>清除</button>
        </div>
      {:else}
        <label for="course-keyword" class="keyword-label">關鍵字</label>
      {/if}
      <div class="keyword-controls">
        <div class="search-input">
          <svg class="search-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.75" /><path d="m15 15 4 4" /></svg>
          {#key filters?.query ?? ''}
            <input id="course-keyword" oninput={() => pendingFilters = Boolean(filters)} name="q" type="search" bind:this={keyword} defaultValue={filters?.query ?? ''} maxlength="100" placeholder="課名、教師或課號" aria-describedby={[keywordHint && !departmentHint && !pendingFilters ? hintId : '', invalidId ?? ''].filter(Boolean).join(' ') || undefined}
              aria-invalid={invalidId ? 'true' : undefined} />
          {/key}
        </div>
      </div>
    </div>
    {#if collapsible && ready}
      <button class="toggle-filters" type="button" aria-expanded={expanded} onclick={() => expanded = !expanded}>
        篩選 <span aria-hidden="true">{expanded ? '▴' : '▾'}</span>
      </button>
    {/if}
    <div class="school-field"><FilterSelect name="school" label="學校" allLabel="所有學校" options={schoolOptions} value={selectedSchool} onchange={changeFilter} describedby={applyNote ? applyNoteId : undefined} /></div>
    <div class="term-field"><FilterSelect name="term" label="學期" allLabel={null} options={termOptions} value={selectedTerm} onchange={changeFilter} describedby={applyNote ? applyNoteId : undefined} /></div>
    <!-- Same shape in every state: keyword, school, term, then 搜尋 in the same place; one helper line under them. -->
    {@render searchButton()}
    {#if pendingFilters}
      <p class="draft-note form-note" role="status">結果尚未更新。按「{advancedOpen ? '套用篩選' : '搜尋'}」套用所有修改。 <a href={page.url.pathname + page.url.search} data-sveltekit-reload>放棄修改</a></p>
    {:else if departmentHint || keywordHint}
      <p class="keyword-hint form-note" class:problem={Boolean(invalidId || departmentHint)} id={hintId}>{departmentHint || keywordHint}{#if empty && ready && filters?.query && !departmentHint}<button type="button" class="clear-keyword" onclick={clearKeyword}>清除關鍵字</button>{/if}</p>
    {:else if applyNote}<p class="apply-note form-note" id={applyNoteId}>{!ready ? '調整條件後按「搜尋」' : advancedOpen ? '改好後按「套用篩選」' : '換學校或學期會立即更新'}</p>{/if}
    {#if filters?.instructor}<input type="hidden" name="instructor" value={filters.instructor} />{/if}
    {#if empty && filters?.group}<input type="hidden" name="group" value={filters.group} />{/if}
    {#if filters}
      {#if inlineDepartment}{@render departmentField(filters.department)}{/if}
      <div class="form-foot" class:without-chips={!applied || pendingFilters}>
        <details class="advanced" bind:this={advanced} {...(ready || advancedOpen ? { open: advancedOpen } : {})}
          ontoggle={(event) => advancedOpen = event.currentTarget.open} oninput={() => pendingFilters = true}>
          <summary>更多篩選{#if advancedCount} <span>（已套用 {advancedCount} 項）</span>{:else}<span class="examples"> · 時段、學分、名額</span>{/if}</summary>
          <div class="advanced-fields">
            {#if !inlineDepartment}{@render departmentField(filters.department)}{/if}
            {#key JSON.stringify([filters.day, filters.period, filters.credits, filters.openSeats, invalidDay, invalidCredits])}
              <div class="numeric-field">
                <label>星期
                  <select name="day" value={invalidDay ?? filters.day ?? ''} onchange={(event) => dayError = event.currentTarget.value === invalidDay}
                    aria-invalid={dayError || undefined} aria-describedby={dayError ? dayErrorId : undefined}>
                    {#if invalidDay}<option value={invalidDay} selected>星期無效</option>{/if}
                    <option value="">不限</option>
                    {#each courseDays as day, i}<option value={i + 1} selected={filters.day === i + 1}>{day}</option>{/each}
                  </select>
                </label>
                {#if dayError}<p id={dayErrorId}>請選週一到週日或不限。</p>{/if}
              </div>
              <div class="numeric-field">
                <label>節次代號
                  <input name="period" defaultValue={filters.period ?? ''} placeholder="單一代號，例如 3" maxlength="32"
                    oninput={(event) => periodError = /[、,，]/u.test(event.currentTarget.value)}
                    aria-invalid={periodError || undefined} aria-describedby={periodError ? periodErrorId : undefined} />
                </label>
                {#if periodError}<p id={periodErrorId}>一次查一個節次，例如 3 或 A。</p>{/if}
              </div>
              <div class="numeric-field">
                <label>學分
                  <input type="text" name="credits" inputmode="decimal" defaultValue={invalidCredits ?? filters.credits ?? ''} placeholder="不限"
                    oninput={(event) => creditError = event.currentTarget.value.trim() === invalidCredits} aria-invalid={creditError || undefined} aria-describedby={creditError ? creditErrorId : undefined} />
                </label>
                {#if creditError}<p id={creditErrorId}>請輸入 0 以上的數字，例如 3。</p>{/if}
              </div>
              <label class="available"><input type="checkbox" name="openSeats" value="true" checked={!!filters.openSeats} />匯入時尚有名額</label>
            {/key}
            <p class="guidance">時段只要有一堂符合就會列出，節次依各校定義。名額非即時。套用以上條件時，會略過該欄未公布的班次。</p>
            {#if !externalSort}<label>
              <span id={sortLabelId}>排序</span>
              <select name="sort" aria-labelledby={sortLabelId} onchange={changeFilter}>
                {#each searchSorts as option (option.value)}
                  <option value={option.value} selected={option.value === filters.sort}>{option.label}</option>
                {/each}
              </select>
            </label>{/if}
            <button type="submit" class="advanced-apply" aria-busy={loading}>{loading ? '搜尋中…' : '套用篩選'}</button>
          </div>
        </details>
        {#if !pendingFilters}{@render applied?.()}{/if}
      </div>
    {/if}
  </form>

<style>
  form { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 12rem) minmax(0, 8.5rem) auto; gap: var(--space-2); align-items: end; }
  label { min-width: 0; display: grid; gap: var(--space-1); color: var(--ink-2); font-size: var(--t-sm); font-weight: 680; }
  input, select, button { width: 100%; min-height: var(--target-min); padding: 0 var(--space-2); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--ink); font: var(--t-base) / var(--leading-table) var(--font-sans); }
  input::placeholder { color: var(--muted); }
  .keyword { min-width: 0; display: grid; gap: var(--space-1); }
  .keyword-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; }
  .keyword-heading .clear-keyword { min-inline-size: var(--target-min); justify-content: center; }
  .keyword-hint { margin: 0; color: var(--ink-2); font-size: var(--t-sm); text-wrap: pretty; }
  .keyword-hint.problem { color: var(--ink); font-weight: 600; }
  .keyword-hint.problem::before { content: '⚠ '; color: var(--down); }
  .keyword-controls { display: flex; gap: var(--space-1); }
  .search-input { position: relative; display: flex; flex: 1; min-width: 0; }
  .school-field, .term-field { display: grid; min-width: 0; }
  .clear-keyword { display: inline-flex; align-items: center; width: auto; min-height: var(--target-min); margin-inline-start: var(--space-2); padding: 0; border: 0; background: none; color: var(--brand-ink); font-size: var(--t-sm); font-weight: 650; text-decoration: underline; white-space: nowrap; }
  .search-icon { inline-size: 1.25rem; block-size: 1.25rem; position: absolute; left: var(--space-3); top: 50%; transform: translateY(-50%); color: var(--muted); pointer-events: none; }
  .search-input input { padding-inline: 2.35rem var(--space-2); font-size: 1rem; }
  button { padding-inline: var(--space-4); border-color: transparent; background: var(--brand); color: var(--on-brand); font-weight: 650; cursor: pointer; }
  button:hover { text-decoration: underline; }
  .submit { white-space: nowrap; }
  /* One way to apply: with the panel open, its own button (Enter in any field does the same). */
  form:has(.advanced[open]) > .submit { display: none; }
  .toggle-filters { display: none; }
  .draft-note a { display: inline-flex; min-block-size: var(--target-min); align-items: center; }
  /* Keep the department beside the other controls when there is room. */
  .form-foot, .department-field, .form-note { grid-column: 1 / -1; min-width: 0; }
  @container (min-width: 55rem) {
    .result-filters .keyword-label { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .result-filters.has-department { grid-template-columns: minmax(10rem, 1fr) 12rem 8rem minmax(10rem, .6fr) auto; }
    .result-filters.has-department > .department-field { grid-area: 1 / 4; }
    .result-filters.has-department .department-field label { display: flex; align-items: center; white-space: nowrap; }
    .result-filters.has-department .department-field input { min-width: 0; }
    .result-filters.has-department > .submit { grid-column: 5; }
    .result-filters .form-note { grid-column: 1 / -1; }
    .result-filters .apply-note { margin-block: 0; }
  }
  .form-foot { display: flex; flex-wrap: wrap; align-items: start; gap: var(--space-1) var(--space-3); }
  .advanced[open] { flex: 1 0 100%; min-width: 0; }
  .department-field { display: grid; gap: 2px; }
  .apply-note { margin: 0; color: var(--muted); font-size: var(--t-xs); font-weight: 500; }
  .form-note { overflow-wrap: anywhere; margin-block-start: calc(-1 * var(--space-1)); }
  .numeric-field { min-width: 0; }
  .numeric-field p { margin: var(--space-1) 0 0; color: var(--down); font-size: var(--t-sm); }
  :is(input, select)[aria-invalid='true'] { border-color: var(--down); box-shadow: inset 0 0 0 1px var(--down); }
  summary { width: fit-content; min-height: var(--target-min); padding-inline: 0 var(--space-2); align-content: center; border-radius: var(--radius-control); color: var(--brand-ink); font-size: var(--t-base); font-weight: 650; cursor: pointer; }
  summary:hover { background: var(--brand-wash); }
  summary span { color: var(--muted); font-weight: 500; }
  .advanced-fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 12rem); gap: var(--space-2); max-width: 35rem; padding-block-end: var(--space-2); }
  .advanced-fields input { min-inline-size: 0; }
  .advanced-fields:has(.numeric-field p) { align-items: start; }
  .advanced-fields:has(.numeric-field p) .available { align-self: start; margin-block-start: 1.7em; }
  .advanced-fields .available { display: flex; align-self: end; align-items: center; gap: var(--space-2); min-block-size: var(--target-min); cursor: pointer; }
  .available input { accent-color: var(--brand); width: 1.2rem; height: 1.2rem; min-height: 0; flex: none; }
  .draft-note { margin: 0; color: var(--brand-ink); font-size: var(--t-sm); align-self: center; }
  .guidance { margin: 0; color: var(--ink-2); font-size: var(--t-sm); }
  .advanced-fields > .department-field, .guidance, .advanced-apply { grid-column: 1 / -1; }
  .advanced-apply { width: fit-content; padding-inline: var(--space-4); }
  @container (min-width: 48rem) {
    .result-filters .advanced-fields { grid-template-columns: 2fr 1fr 1fr 1fr auto; max-width: none; align-items: end; }
    .advanced-fields > .department-field { grid-column: auto; }
    .advanced-fields .guidance { grid-column: 1 / -2; align-self: center; }
    .advanced-fields .advanced-apply { grid-column: -2 / -1; justify-self: end; }
  }
  @container (max-width: 34rem) { .examples { display: none; } }
  /* Below the wide layout: keyword + 搜尋 on the first row, school and term on the second. */
  @media (max-width: 53.99rem) {
    form:not(.compact) { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; }
    form:not(.compact) > .keyword { grid-column: 1 / 3; }
    form:not(.compact) > .submit { grid-area: 1 / 3; padding-inline: var(--space-3); }
    form:not(.compact) > .school-field { grid-column: 1; }
    form:not(.compact) > .term-field { grid-column: 2 / -1; }
    .advanced-fields { max-width: none; }
  }
  @media (max-width: 37rem) {
    .compact { grid-template-columns: repeat(2, minmax(0, 1fr)) auto; align-items: stretch; }
    .compact > .keyword { grid-column: 1 / 3; }
    .compact > button { grid-area: 1 / 3; padding-inline: var(--space-2); }
    .compact > .school-field { grid-column: 1; }
    .compact > .term-field { grid-column: 2 / 4; }
    .compact .keyword-label { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    form:not(.compact) :is(.school-field, .term-field) :global(select) { padding-inline: var(--space-1) .125rem; font-size: var(--t-sm); }
    .advanced-fields { grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr)); }
    .advanced-fields .available { font-size: var(--t-sm); }
    /* On phones the form's 篩選 button already opens these fields. */
    .foldable.expanded .advanced[open] > summary { display: none; }
    /* Above results the form is for adjusting, so it takes one line per row of fields: the keyword's label is
       spoken (its placeholder says the same) and 開課單位 sits inside its frame like 學校 and 學期. */
    .result-filters .keyword-label { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .result-filters .form-foot { column-gap: var(--space-1); }
    .result-filters summary { padding-inline-end: 0; }
    .result-filters > .department-field label { display: flex; align-items: center; border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); }
    .result-filters > .department-field label > span { flex: none; padding-inline-start: var(--space-2); color: var(--muted); font-weight: 600; }
    .result-filters > .department-field input { flex: 1; min-width: 0; border: 0; background: transparent; }
    .result-filters > .department-field label:has(input:focus-visible) { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
    .result-filters > .department-field input:focus-visible { outline: none; }
    select { text-overflow: ellipsis; }
  }
  /* Large text (the container is narrow in ems): every field gets its own row so the chosen school and
     term stay readable instead of being cut to「所…」「11…」. Needs an inline-size container ancestor. */
  @container (max-width: 18em) {
    form:not(.compact) { grid-template-columns: minmax(0, 1fr) auto; }
    form:not(.compact) > .keyword { grid-column: 1; }
    form:not(.compact) > .submit { grid-area: 1 / 2; }
    form:not(.compact) > :is(.school-field, .term-field) { grid-column: 1 / -1; }
    form:not(.compact) :is(.school-field, .term-field) :global(select) { padding-inline: var(--space-2); font-size: var(--t-base); }
  }
  /* A query and its applied chips always stay in view. Keep every field usable
     without scripting and during hydration, and do not collapse invalid input. */
  @media (max-width: 37rem) {
    form.foldable:not(.compact) { grid-template-columns: minmax(0, 1fr) auto auto; }
    form.foldable:not(.compact) > .keyword { grid-column: 1; }
    form.foldable:not(.compact) > .submit { grid-area: 1 / 3; padding-inline: var(--space-2); }
    .toggle-filters { display: block; grid-area: 1 / 2; padding-inline: var(--space-2); background: var(--panel-raised); color: var(--brand-ink); border-color: var(--control-line); }
    .foldable:not(.expanded) > :is(.school-field, .term-field, .department-field, .apply-note),
    .foldable:not(.expanded) .advanced,
    .foldable:not(.expanded) .form-foot.without-chips { display: none; }
    form.foldable.expanded:not(.compact) > .toggle-filters { grid-area: 1 / 2 / auto / 4; }
    @container (max-width: 16em) {
      form.foldable:not(.compact) > .keyword { grid-column: 1 / 3; }
      form.foldable:not(.compact) > .toggle-filters { grid-area: 2 / 1 / 3 / -1; }
    }
  }
  /* On a narrow screen the note appears with the menus it describes. */
  :global(html[data-large-text]) form:not(.expanded) .apply-note { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
