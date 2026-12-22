<script lang="ts">
  import { onMount } from 'svelte';
  import { searchExamples } from '$lib/overview-paths';
  import FilterSelect from '$lib/ui/FilterSelect.svelte';
  import { PUBLIC_REPORT_URL } from '$lib/legal-contact';

  /**
   * The shared error view (states.md §3–4): a human title first, the HTTP status demoted to an
   * eyebrow, and at least two ways out. Route-level `+error.svelte` files pass their own copy.
   */
  interface Action {
    href: string;
    label: string;
  }

  interface Props {
    status: number;
    /** The message from `error(status, message)`; shown when it adds to the title. */
    message?: string | null;
    title?: string;
    description?: string;
    primary?: Action;
    secondary?: Action;
    /** Extra links under 其他查找方式. */
    also?: readonly Action[];
    /** Show a course search box (course and unknown-page 404s). */
    search?: boolean;
    /** Prefilled search text, e.g. a course code or name taken from the address. */
    query?: string;
    crossTerm?: boolean;
    /** One line under the search box: where the words to search for can be found. */
    hint?: string;
    /** Diagnostic detail (the dead address), shown with the status beside a link to report the broken link. */
    context?: string;
    /** Current path, for the retry link on server errors. */
    retryHref?: string;
  }

  let { status, message, title, description, primary, secondary, also = [], search = false, query = '', crossTerm = false, hint, context, retryHref }: Props = $props();

  const examples = searchExamples.slice(0, 3);

  let notFound = $derived(status === 404);
  let heading = $derived(title ?? (notFound ? '找不到這個頁面' : '暫時無法顯示'));
  let detail = $derived(
    description ?? (notFound ? '網址可能有誤，或這個頁面已被移除。' : (message ?? '請稍後再試，或先回首頁。'))
  );
  let first = $derived(primary ?? (notFound ? { href: '/', label: '回首頁' } : { href: retryHref ?? '/', label: '重試' }));
  let second = $derived(secondary ?? (notFound ? { href: '/schools', label: '看各校收錄狀態' } : { href: '/', label: '回首頁' }));

  // When the visitor came from a search on this site, offer that exact search back (with its filters)
  // and start the box with the same words, so nothing has to be typed twice.
  let back = $state<{ href: string; label: string } | null>(null);
  let searchInput: HTMLInputElement | undefined = $state();
  const terms = [{ value: 'all', label: '全部學期' }, { value: '', label: '本學期' }];
  let canCopy = $state(false);
  let copyStatus = $state<'copied' | 'failed' | ''>('');
  async function copyAddress() {
    try {
      // Only the displayed dead path belongs in a public report, never a private query or fragment.
      await navigator.clipboard.writeText(location.origin + location.pathname);
      copyStatus = 'copied';
    } catch {
      copyStatus = 'failed';
    }
  }

  onMount(() => {
    canCopy = Boolean(navigator.clipboard);
    try {
      const from = document.referrer ? new URL(document.referrer) : null;
      if (!from || from.origin !== location.origin || from.href === location.href) return;
      if (from.pathname === '/' && from.searchParams.get('q')) {
        const q = from.searchParams.get('q') ?? '';
        back = { href: from.pathname + from.search, label: `回到「${q}」的搜尋結果` };
        // Only fill an untouched box: text typed before hydration must survive.
        if (searchInput && !searchInput.value) searchInput.value = q;
      } else if (from.pathname.startsWith('/schools') || from.pathname.startsWith('/forum') || from.pathname.startsWith('/instructors')) {
        back = { href: from.pathname + from.search, label: '回上一頁' };
      }
    } catch {
      /* no referrer, or an opaque one: nothing to offer */
    }
  });
</script>

<svelte:head>
  <title>{heading}｜UniCourse</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<div class="error-wrap">
<section class="error-page" class:outage={!notFound} aria-labelledby="error-title">
  <!-- A 404 leads with the problem and the search box; its status code goes with the address in the report line. -->
  {#if !notFound || !context}<p class="eyebrow"><span class="ui-tabular code">{status}</span>{#if !notFound}暫時無法取得{#if message && message !== detail} · {message}{/if}{/if}</p>{/if}
  <h1 id="error-title">{heading}</h1>
  <p class="detail">{detail}</p>
  {#if search}
    <form class="search" method="GET" action="/" role="search" aria-label="搜尋課程">
      <label class="search-field">
        <span class="field-label">課名、課號或教師</span>
        <span class="input-wrap">
          <svg class="icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input bind:this={searchInput} type="search" name="q" defaultValue={query} placeholder="例如 微積分、CS2001" maxlength="100" autocomplete="off" aria-describedby={hint ? 'search-hint' : undefined} />
        </span>
      </label>
      <div class="scope-field"><FilterSelect name="term" label="學期" options={terms} value="all" allLabel={null} /></div>
      <button type="submit">搜尋課程</button>
    </form>
    <!-- Where to find the clue, as help text under the row (not inside the label, where it became the main text). -->
    {#if hint}<p class="search-hint" id="search-hint">{hint}</p>{/if}
    {#if crossTerm}
      <a class="chip" href={`/?${new URLSearchParams({ term: 'all', q: query })}`}>查「{query}」的其他學期 <span aria-hidden="true">→</span></a>
    {:else if !query && !back && !context}
      <nav class="examples" aria-label="熱門搜尋">
        <span class="examples-label">或試試熱門搜尋</span>
        <ul>{#each examples as example (example)}<li><a class="chip" href={`/?${new URLSearchParams({ term: 'all', q: example })}`}>{example}</a></li>{/each}</ul>
      </nav>
    {/if}
  {/if}
  <!-- With a search box the form's button is the one primary action; the other ways out are all text links below. -->
  {#if !search || back}
    <div class="actions">
      {#if !search}
        <a class="primary" href={first.href} data-sveltekit-reload={!notFound && first.href === retryHref ? '' : undefined}>{first.label}</a>
      {/if}
      {#if back}<a class="secondary" href={back.href}>{back.label}</a>{/if}
      {#if !search}<a class="secondary" href={second.href}>{second.label}</a>{/if}
    </div>
  {/if}
  {#if also.length || search}
    <nav class="also" aria-label="其他查找方式">
      <span class="also-label">其他查找方式</span>
      <ul>
        {#if search}<li><a href={second.href}><span>{second.label}</span><span aria-hidden="true">→</span></a></li>{/if}
        {#each also as link (link.href)}<li><a href={link.href}><span>{link.label}</span><span aria-hidden="true">→</span></a></li>{/each}
      </ul>
    </nav>
  {/if}
  {#if context}
    <!-- The status and the dead address on lines of their own (a long address wraps), then the report link,
         which says where it goes and what to paste. -->
    <div class="diagnostic">
      <p class="diag-label">你開啟的連結・<span class="ui-tabular">{status}</span> 找不到</p>
      <div class="diag-path"><code>{context}</code>{#if canCopy}<button type="button" class="diag-copy" onclick={copyAddress}>複製網址</button>{/if}</div>
      <p class="diag-report"><a href={PUBLIC_REPORT_URL} rel="noopener external">回報這個失效連結 <span aria-hidden="true">↗</span></a><span class="diag-how" role="status">{copyStatus === 'copied' ? '已複製網址（不含查詢參數），可貼到 GitHub 公開回報' : copyStatus === 'failed' ? '無法複製，請手動複製上方路徑' : '僅需提供上方路徑，請勿公開個人資料'}</span></p>
    </div>
  {/if}
</section>
</div>

<style>
  /* Desktop: the card sits in the upper middle of the main column instead of hugging the top. */
  .error-wrap { display: grid; align-content: center; min-block-size: min(52vh, 30rem); }
  .error-page {
    display: grid;
    gap: var(--space-2);
    justify-items: start;
    inline-size: min(100%, 48rem);
    margin: var(--space-4) auto;
    padding: var(--space-6) var(--space-6);
    border: 1px solid var(--line);
    border-radius: var(--radius-panel);
    background: var(--panel);
    color: var(--ink);
    font: var(--t-md) / var(--leading-body) var(--font-sans);
    overflow-wrap: anywhere;
  }
  .outage { border-inline-start: 3px solid var(--down); }
  .eyebrow { display: flex; gap: var(--space-2); align-items: center; margin: 0; color: var(--ink-2); font-size: 0.8125rem; font-weight: 600; }
  .code { padding: 0 6px; border: 1px solid var(--line); border-radius: var(--radius-pill); background: var(--panel-raised); font-family: var(--font-mono); font-weight: 500; }
  h1 { margin: 0; font-size: var(--t-2xl); font-weight: 650; line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); text-wrap: balance; }
  .detail { margin: 0; color: var(--ink-2); }
  /* One row: the address that failed (with its status) and the action to report it. */
  .diagnostic { display: grid; gap: 2px; inline-size: 100%; margin: var(--space-1) 0 0; padding: var(--space-2) var(--space-3) var(--space-1); border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--ink-2); font-size: var(--t-base); font-variant-numeric: tabular-nums; }
  .diagnostic p { margin: 0; }
  .diag-label { font-size: 0.8125rem; font-weight: 600; }
  .diag-path { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); }
  .diag-copy { min-inline-size: var(--target-min); border-color: var(--control-line); background: var(--panel-raised); color: var(--brand-ink); }
  .diag-copy:hover { background: var(--hover-row); }
  .diag-path code { flex: 1 1 auto; min-inline-size: 0; font-family: var(--font-mono); font-size: var(--t-md); color: var(--ink); overflow-wrap: anywhere; word-break: break-all; }
  .diag-report { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); align-items: center; }
  .diag-how { color: var(--ink-2); font-size: 0.8125rem; }
  .diagnostic a { display: inline-flex; gap: 0.25em; align-items: center; min-block-size: var(--target-min); color: var(--brand-ink); font-weight: 600; text-underline-offset: 0.15em; }
  .diagnostic a:hover { color: var(--brand-ink); }
  .diagnostic a:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .search-hint { margin: calc(-1 * var(--space-1)) 0 0; color: var(--ink-2); font-size: 0.8125rem; text-wrap: pretty; }
  /* Toolbar row: words (with the family's search icon), scope, button. */
  .search { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: end; inline-size: 100%; margin-block-start: var(--space-2); }
  .search-field { display: grid; flex: 1 1 14rem; gap: var(--space-1); }
  .scope-field { display: grid; flex: 0 0 auto; gap: var(--space-1); }
  .field-label { color: var(--ink-2); font-size: 0.8125rem; font-weight: 600; }
  .input-wrap { position: relative; display: block; }
  .input-wrap .icon { position: absolute; inset-block-start: 50%; inset-inline-start: var(--space-3); translate: 0 -50%; color: var(--muted); pointer-events: none; }
  .search input[type='search'] {
    inline-size: 100%;
    min-inline-size: 0;
    min-block-size: var(--target-min);
    padding: 0 var(--space-3);
    border: 1px solid var(--control-line);
    border-radius: var(--radius-control);
    background: var(--panel-raised);
    color: var(--ink);
    color-scheme: var(--ui-color-scheme);
    font: var(--t-base) / var(--leading-table) var(--font-sans);
  }
  .search input[type='search'] { padding-inline-start: calc(var(--space-3) + 1.6rem); }
  .search input::placeholder { color: var(--muted); }
  .search input[type='search']:focus-visible, button:focus-visible, .actions a:focus-visible, .also a:focus-visible {
    outline: var(--focus-ring);
    outline-offset: var(--focus-offset);
  }
  .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-block-start: var(--space-2); }
  button, .actions a {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: var(--target-min);
    min-inline-size: 7rem;
    padding: 0 var(--space-4);
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    font: inherit;
    font-size: var(--t-base);
    font-weight: 600;
    text-decoration: none;
    touch-action: manipulation;
    cursor: pointer;
  }
  button, .primary { color: var(--on-brand); background: var(--brand); border-color: var(--brand); }
  .actions .secondary { border-color: var(--brand); color: var(--brand-ink); background: var(--panel-raised); }
  .actions .secondary:hover { background: var(--brand-wash); }
  .examples { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; margin: 0; }
  .examples-label { color: var(--ink-2); font-size: 0.8125rem; font-weight: 600; }
  .examples ul { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
  /* Outlined brand chips, the same as the empty-search suggestions (a grey fill read as disabled). */
  .chip { display: inline-flex; align-items: center; justify-content: center; min-block-size: var(--target-min); padding: 0 var(--space-3); border: 1px solid color-mix(in srgb, var(--brand) 55%, var(--line)); border-radius: var(--radius-pill); color: var(--brand-ink); background: var(--panel-raised); font-size: var(--t-base); font-weight: 600; text-decoration: none; white-space: nowrap; touch-action: manipulation; }
  .chip:hover { color: var(--brand-ink); background: var(--brand-wash); }
  .chip:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .also { display: grid; gap: var(--space-1); inline-size: 100%; margin-block-start: var(--space-4); padding-block-start: var(--space-3); border-block-start: 1px solid var(--line); }
  .also-label { color: var(--ink-2); font-size: 0.8125rem; font-weight: 600; }
  /* The same 44 px link rows on every width (side by side on desktop, stacked on phones). */
  .also ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
  .also a { display: flex; gap: 0.3em; align-items: center; justify-content: space-between; min-block-size: var(--target-min); padding-inline: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--ink-2); font-size: var(--t-base); font-weight: 600; text-decoration: none; }
  .also a:hover { border-color: var(--control-line); }
  .also a { color: var(--brand-ink); }
  .also a[href="/"] { background: transparent; color: var(--ink-2); }


  @media (max-width: 40rem) {
    .error-wrap { min-block-size: 0; }
    .error-page { padding: var(--space-5) var(--space-4); margin-block-start: 0; }
    /* Words first and full width; scope and the button share the next row. */
    .search-field { flex-basis: 100%; }
    .scope-field { flex: 1 1 8rem; }
    .search button { flex: 1 1 8rem; }
    .actions { inline-size: 100%; }
    .actions .primary { flex: 1 1 100%; }
    .actions .secondary { flex: 1 1 10rem; }
    /* The label on its own line, then one wrapping row of 40 px chips (no grid, so no ragged columns). */
    .examples { display: grid; gap: var(--space-2); inline-size: 100%; }
    .examples ul { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    /* The ways out are separate 44 px rows with room between them, so a thumb never hits the wrong one. */
    .also ul { gap: var(--space-1); }
  }
</style>
