<script lang="ts">
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { navigating, page } from '$app/state';
  import { onMount, tick } from 'svelte';
  import { clearOtherDraft } from '$lib/planner-draft';
  import { detailsPopover } from '$lib/details-popover';
  import { initial } from '$lib/community-format';
  import { loginHref, profileHref } from '$lib/community-paths';
  import { shortlistUi } from '$lib/shortlist-ui.svelte';
  import '$lib/ui/tokens.css';
  import type { LayoutProps } from './$types';

  let { data, children }: LayoutProps = $props();
  let pathname = $derived(page.url.pathname);
  let here = $derived(pathname + page.url.search);
  let onSearch = $derived(page.status < 400 && pathname === '/' && page.data.content?.kind === 'search');
  let searchTarget = $derived(pathname === '/' && page.status < 400 ? '#course-keyword' : '/#course-keyword');
  let accountOpen = $state(false);
  // The ordinary POST redirects back for no-JS visitors. With JS, keep the page (including
  // unsent reviews, replies and search filters) mounted while the action writes the cookie.
  let theme = $derived(data.theme);
  let switching = $state(false);
  const changeTheme: SubmitFunction = ({ formData, formElement, submitter, cancel }) => {
    const next = formData.get('theme');
    if (switching || (next !== 'light' && next !== 'dark')) return cancel();
    switching = true;
    return async ({ result }) => {
      switching = false;
      if (result.type !== 'redirect') {
        shortlistUi.notify({ tone: 'error', text: '未能儲存主題，請再試一次。' });
        return;
      }
      const restore = document.activeElement === submitter;
      theme = next;
      await tick();
      if (restore) formElement.querySelector('button')?.focus({ preventScroll: true });
    };
  };

  let shortlistCount = $derived(data.shortlist.ids.length);
  let notice = $derived(shortlistUi.notice);

  // Discard this tab’s planner preferences on sign-in, sign-out or an account change.
  $effect(() => clearOtherDraft(data.user?.username ?? null));

  /**
   * One chrome rule for every page. Tablets and desktops keep a sticky header, and page-level sticky bars
   * (search key, compare legend, shortlist bar) start at its real height. Phones let the header scroll away
   * with the page (`--shell-height: 0`), so at most one bar — the page's own — is ever pinned. When the
   * header is taller than a fifth of the screen (large text), `data-large-text` tells pages to unpin their
   * own bars too, so nothing but content stays on screen.
   */
  let header = $state<HTMLElement>();
  // The planner already keeps the generate action in reach. Let the site header
  // scroll away there so it cannot intercept controls above a result or week.
  let fitHeader: (() => void) | undefined;
  afterNavigate(() => fitHeader?.());
  onMount(() => {
    if (!header || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const phone = window.matchMedia('(max-width: 39rem)');
    const fit = () => {
      const height = header!.offsetHeight;
      const tall = height > window.innerHeight * 0.2;
      const scrolls = tall || phone.matches || page.url.pathname === '/shortlist/plan';
      root.toggleAttribute('data-large-text', tall);
      root.toggleAttribute('data-shell-static', scrolls);
      root.style.setProperty('--shell-height', scrolls ? '0px' : `${height}px`);
    };
    fitHeader = fit;
    const observer = new ResizeObserver(fit);
    observer.observe(header);
    window.addEventListener('resize', fit);
    phone.addEventListener('change', fit);
    return () => { observer.disconnect(); window.removeEventListener('resize', fit); phone.removeEventListener('change', fit); };
  });

  // Stay on the readable page when a local link cannot load. Keep form
  // submissions, history traversal, hash links and external sites native.
  beforeNavigate(({ type, from, to, cancel }) => {
    if (type !== 'link' || !from || !to?.route.id || navigator.onLine) return;
    if (from.url.pathname === to.url.pathname && from.url.search === to.url.search) return;
    cancel();
    shortlistUi.notify({ tone: 'error', text: '目前離線，已保留這一頁。連線恢復後可重試。', link: { href: to.url.pathname + to.url.search + to.url.hash, label: '重試' } });
  });

  afterNavigate(({ from, to }) => {
    accountOpen = false;
    // A previous page's confirmation or undo prompt must not cover the next task.
    if (from && to && from.url.pathname !== to.url.pathname) shortlistUi.dismiss();
  });

  function resumeNotice(event: MouseEvent | FocusEvent) {
    const toast = event.currentTarget as HTMLElement;
    if (toast.matches(':hover') || (event.relatedTarget instanceof Node && toast.contains(event.relatedTarget))) return;
    if (!toast.contains(document.activeElement)) shortlistUi.resume();
  }

  const tabs = [
    { href: '/', label: '查課' },
    { href: '/schools', label: '學校' },
    { href: '/forum', label: '論壇' },
    { href: '/landscape', label: '網站總覽' }
  ];

  function currentTab(href: string) {
    if (page.status >= 400) return undefined;
    if (pathname === href) return 'page';
    if (pathname.startsWith(href === '/' ? '/courses/' : `${href}/`)) return 'location';
    // Instructor pages sit under a school (their breadcrumb starts 學校 / …).
    // Reached from a course page (?from=), it is still part of the search flow, so 查課 stays lit.
    if (pathname.startsWith('/instructors/')) {
      const fromCourse = page.url.searchParams.has('from');
      if (href === (fromCourse ? '/' : '/schools')) return 'location';
    }
    return undefined;
  }
</script>

{#snippet searchIcon()}
  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
    <circle cx="10.5" cy="10.5" r="5.75" /><path d="m15 15 4 4" />
  </svg>
{/snippet}

<a class="skip" href="#main-content">跳至主要內容</a>
{#if pathname === '/' && page.data.content?.kind === 'search' && page.data.content.result?.courses.length}
  <a class="skip" href="#search-results">跳至查課結果</a>
{/if}
<header class="site-header" data-shell-theme={theme} bind:this={header}>
  <nav class="bar" aria-label="主要導覽">
    <a href="/" class="wordmark" aria-label="UniCourse 首頁">
      <img src="/unicourse.png" alt="" width="28" height="28" />
      <span>UniCourse</span>
    </a>

    {#snippet siteTabs(phone: boolean)}
      <div class="tabs" class:phone>
        {#each tabs as tab (tab.href)}
          <a href={tab.href} aria-current={currentTab(tab.href)}>{tab.label}</a>
        {/each}
      </div>
    {/snippet}
    {@render siteTabs(false)}

    {#if pathname !== '/' && page.status < 400}
      <form class="quick-search" role="search" aria-label="跨校查課" method="GET" action="/">
        <input name="q" type="search" maxlength="100" required placeholder="跨校查課" aria-label="跨校查課關鍵字" />
        <button aria-label="查課">{@render searchIcon()}</button>
      </form>
    {/if}

    <div class="tools">
      <a href="/shortlist" class="nav-shortlist icon-action" aria-current={pathname.startsWith('/shortlist') && page.status < 400 ? 'page' : undefined}
        aria-label={`候選清單 ${shortlistCount} 班${data.shortlist.source === 'local' ? '（存在這個瀏覽器）' : ''}`} title="候選清單">
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.75h11a.75.75 0 0 1 .75.75v15.6l-6.25-4.2-6.25 4.2V4.5a.75.75 0 0 1 .75-.75Z" /></svg>
        <span class="label">候選清單</span><span class="count ui-tabular" class:zero={!shortlistCount} aria-hidden="true">{shortlistCount}</span>
      </a>
      <a href={searchTarget} class="nav-search icon-action" aria-label="前往查課" title="前往查課" aria-current={onSearch ? 'location' : undefined}>{@render searchIcon()}<span>前往查課</span></a>
      <form method="POST" action="/?/theme" class="theme-form" use:enhance={changeTheme} aria-busy={switching}>
        <input type="hidden" name="returnTo" value={here} />
        {#if theme !== 'dark'}
          <button name="theme" value="dark" class="icon-action set-dark" aria-label="切換為深色主題" title="切換為深色主題">
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14a8.25 8.25 0 0 1-10.45-10.5A8.5 8.5 0 1 0 20.5 14Z" /></svg>
          </button>
        {/if}
        {#if theme !== 'light'}
          <button name="theme" value="light" class="icon-action set-light" aria-label="切換為淺色主題" title="切換為淺色主題">
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></svg>
          </button>
        {/if}
      </form>
      {#if data.user}
        <details class="account" {@attach detailsPopover} bind:open={accountOpen}>
          <summary aria-label={`帳號選單 @${data.user.username}`}><span class="initial" aria-hidden="true">{initial(data.user.displayName || data.user.username)}</span><span class="handle">@{data.user.username}</span><span class="caret" aria-hidden="true">▾</span></summary>
          <div class="account-links">
            <p class="menu-who">{#if data.user.displayName}<strong>{data.user.displayName}</strong>{/if}@{data.user.username}</p>
            <a href={profileHref(data.user.username)} aria-current={pathname === profileHref(data.user.username) ? 'page' : undefined}>個人頁面</a>
            <a href="/settings" aria-current={pathname === '/settings' ? 'page' : undefined}>設定</a>
            <form method="POST" action="/auth?/logout"><button>登出</button></form>
          </div>
        </details>
      {:else}
        <a href={pathname === '/auth' ? here : loginHref(here)} class="login" aria-label="登入／註冊" aria-current={pathname === '/auth' ? 'page' : undefined}>登入</a>
      {/if}
    </div>
    <!-- Keep keyboard order aligned with both rows, including before hydration. -->
    {@render siteTabs(true)}
  </nav>
  {#if navigating.to && !navigating.willUnload}<div class="progress" aria-hidden="true"></div>{/if}
</header>

<main class="page" class:course-search-page={pathname === '/' && page.data.content?.kind === 'search'} class:empty-search={pathname === '/' && page.data.content?.kind === 'search' && page.data.content.result?.total === 0} id="main-content" tabindex="-1">
  {@render children()}
</main>

<div class="toast-region" aria-live="polite" aria-atomic="true">
  {#if notice}
    {#key shortlistUi.serial}
      <!-- svelte-ignore a11y_no_static_element_interactions (Pointer and focus only pause the auto-hide timer.) -->
      <div class="toast" class:error={notice.tone === 'error'} onmouseenter={() => shortlistUi.hold()} onfocusin={() => shortlistUi.hold()}
          onmouseleave={resumeNotice} onfocusout={resumeNotice}>
        <span class="toast-text">{notice.text}</span>
        {#if notice.link}<a href={notice.link.href} onclick={() => shortlistUi.dismiss()}>{notice.link.label} <span aria-hidden="true">→</span></a>{/if}
        {#if notice.undo}<button type="button" onclick={notice.undo.run}>{notice.undo.label}</button>{/if}
        <button type="button" class="toast-close" aria-label="關閉通知" onclick={() => shortlistUi.dismiss()}><span aria-hidden="true">×</span></button>
      </div>
    {/key}
  {/if}
</div>

<footer class="site-footer">
  <div class="footer-inner">
    <div><a href="/" class="footer-mark">UniCourse</a><p>跨校查課，看歷年修課人數。</p></div>
    <nav aria-label="頁尾導覽">
      <div class="footer-group">
        <span>資料與透明度</span>
        <a href="/schools#sources">資料來源</a>
        <a href="/schools">收錄狀態</a>
      </div>
      <div class="footer-group">
        <span>站務</span>
        <a href="/terms">使用條款</a>
        <a href="/privacy">隱私權政策</a>
      </div>
    </nav>
  </div>
</footer>

<style>
  :global(*) { box-sizing: border-box; }
  :global(html) { --shell-height: calc(3.75rem + 1px); scroll-padding-block-start: calc(var(--shell-height) + var(--space-4)); color-scheme: var(--ui-color-scheme); }
  :global(body) { display: flex; flex-direction: column; min-height: 100vh; margin: 0; background: var(--bg); color: var(--ink); font: var(--t-md) / var(--leading-body) var(--font-sans); }
  :global(a) { color: var(--brand-ink); text-underline-offset: 0.18em; }
  .skip { position: fixed; z-index: 12; top: var(--space-2); left: var(--space-2); padding: var(--space-2) var(--space-4); background: var(--bg); transform: translateY(-150%); }
  .skip:focus { transform: none; }
  .site-header { container: shell / inline-size; position: sticky; inset-block-start: 0; z-index: 10; border-block-end: 1px solid var(--line); background: var(--bg); }
  :global(html[data-shell-static]) .site-header { position: relative; }
  .bar, .page, .footer-inner { width: min(100% - 2 * clamp(1rem, 3vw, 2.5rem), 73rem); margin-inline: auto; }
  .bar, .tools, .tabs, .wordmark { display: flex; align-items: center; }
  .bar { gap: clamp(0.75rem, 2vw, 2rem); min-block-size: 3.75rem; }
  .wordmark { gap: var(--space-2); min-block-size: var(--target-min); font-size: var(--t-lg); font-weight: 750; letter-spacing: -0.025em; color: var(--ink); text-decoration: none; }
  .wordmark img { flex: none; border-radius: 24%; }
  .tabs.phone { display: none; }
  .tabs a:hover { color: var(--brand-ink); background: var(--panel); }
  .tabs a:focus-visible { outline-offset: -3px; }
  .theme-form[aria-busy="true"] button { cursor: progress; }
  .tabs { align-self: stretch; gap: var(--space-2); }
  .tabs a { display: flex; align-items: center; min-block-size: var(--target-min); padding: 0 var(--space-2); border-block-end: 2px solid transparent; color: var(--ink-2); font-weight: 650; white-space: nowrap; text-decoration: none; }
  .tabs a[aria-current] { border-block-end-color: var(--brand); color: var(--brand-ink); }
  .tools { min-width: 0; gap: var(--space-1); margin-inline-start: auto; }
  /* Enlarged text can exhaust a row even above the phone viewport breakpoint. */
  .bar, .tools, .tabs { flex-wrap: wrap; row-gap: 0; }
  .icon-action, .account summary { display: inline-grid; place-items: center; min-width: var(--target-min); min-height: var(--target-min); padding: 0; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--ink-2); cursor: pointer; }
  .set-light { display: none; }
  /* Icons grow with the root text size (150 % text), like the labels next to them. */
  .icon-action svg { inline-size: 1.2rem; block-size: 1.2rem; }
  /* One current-page style across the header: the same underline as the tabs. */
  .nav-shortlist[aria-current] { color: var(--brand-ink); box-shadow: inset 0 -2px 0 var(--brand); border-radius: 0; }
  /* On the search page itself the shortcut only marks the place; it must not compete with 「搜尋」. */
  /* The 查課 tab already marks the page; the search shortcut only takes the brand colour. */
  .nav-search[aria-current] { color: var(--brand-ink); }
  .nav-shortlist { position: relative; display: inline-flex; gap: var(--space-1); align-items: center; padding-inline: var(--space-2); color: var(--ink-2); font-size: var(--t-base); font-weight: 650; text-decoration: none; }
  /* The word stays on phones too: a bare bookmark icon is not obviously「候選清單」. */
  .nav-shortlist .count { min-inline-size: 1.25rem; padding-inline: .3rem; border-radius: var(--radius-pill); background: var(--brand); color: var(--on-brand); font-size: var(--t-xs); line-height: 1.25rem; text-align: center; }
  .nav-shortlist { white-space: nowrap; }
  .nav-shortlist .count.zero { background: var(--chip); color: var(--ink-2); }
  .toast-region { position: fixed; z-index: 20; inset-inline: 0; inset-block-end: max(var(--space-4), env(safe-area-inset-bottom)); display: flex; justify-content: center; padding-inline: var(--space-4); pointer-events: none; }
  /* Phones: the shortlist's compare bar is pinned to the bottom, so notices (with 復原) sit above it. */
  @media (max-width: 40rem) {
    :global(body:has(.compare-bar)) .toast-region { inset-block-end: calc(max(var(--space-4), env(safe-area-inset-bottom)) + 4.5rem); }
  }
  .toast { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); max-inline-size: min(36rem, 100%); padding: var(--space-1) var(--space-1) var(--space-1) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--ink); color: var(--bg); box-shadow: 0 10px 24px rgb(0 0 0 / 0.2); font-size: var(--t-base); pointer-events: auto; }
  .toast.error { background: var(--down); color: var(--bg); }
  .toast-text { padding-block: var(--space-2); font-weight: 600; }
  .toast a, .toast button { display: inline-flex; align-items: center; min-block-size: var(--target-min); padding-inline: var(--space-2); border: 0; border-radius: var(--radius-control); background: transparent; color: inherit; font: inherit; font-weight: 700; text-decoration: underline; text-underline-offset: .2em; cursor: pointer; }
  .toast .toast-close { min-inline-size: var(--target-min); justify-content: center; margin-inline-start: auto; text-decoration: none; font-size: var(--t-lg); }
  .toast :is(a, button):focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
  .quick-search { display: none; }
  .nav-search { text-decoration: none; }
  @container shell (min-width: 66rem) {
    .quick-search { display: flex; align-items: center; margin-inline-start: auto; border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); }
    .quick-search input { width: 12rem; min-block-size: var(--target-min); padding-inline: var(--space-3) 0; border: 0; background: transparent; color: var(--ink); font: inherit; }
    .quick-search input::placeholder { color: var(--muted); }
    .quick-search button { display: grid; place-items: center; min-inline-size: var(--target-min); min-block-size: var(--target-min); color: var(--brand-ink); background: transparent; border: 0; cursor: pointer; }
    .quick-search + .tools { margin-inline-start: 0; }
    .quick-search + .tools .nav-search { display: none; }
  }
  .nav-search span { display: none; }
  @media (min-width: 56rem) {
    .nav-search { display: inline-flex; gap: var(--space-1); align-items: center; padding-inline: var(--space-2); font-size: var(--t-base); font-weight: 650; }
    .nav-search span { display: inline; }
  }
  [data-shell-theme='dark'] .set-light { display: inline-grid; }
  @media (prefers-color-scheme: dark) {
    .site-header:not([data-shell-theme]) .set-dark { display: none; }
    .site-header:not([data-shell-theme]) .set-light { display: inline-grid; }
  }
  .login { display: inline-flex; align-items: center; justify-content: center; min-height: var(--target-min); min-width: var(--target-min); padding-inline: var(--space-2); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--brand-ink); font-size: var(--t-base); font-weight: 650; white-space: nowrap; text-decoration: none; }
  .login:hover { border-color: var(--brand-ring); }
  .account { position: relative; }
  .account summary { display: flex; gap: var(--space-1); padding-inline: var(--space-2); list-style: none; font-weight: 650; }
  .account summary::-webkit-details-marker { display: none; }
  .account summary .handle { max-width: clamp(5rem, 14vw, 12rem); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Phones show an initial instead of a clipped @handle; the menu still names the account. */
  .account summary .initial { display: none; place-items: center; width: 2rem; height: 2rem; border-radius: 50%; background: var(--brand-wash); color: var(--brand-ink); font-size: var(--t-base); }
  .account-links { position: absolute; inset-inline-end: 0; margin-top: var(--space-1); width: min(16rem, 85vw); z-index: 11; max-height: 70dvh; overflow-y: auto; padding: var(--space-1); border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--panel-raised); box-shadow: 0 5px 16px rgb(0 0 0 / 0.12); }
  .menu-who strong { display: block; font-size: var(--t-md); color: var(--ink); }
  .account-links a[aria-current], .login[aria-current] { color: var(--brand-ink); background: var(--brand-wash); }
  .account-links form { border-block-start: 1px solid var(--line); }
  .menu-who { margin: 0; padding: var(--space-1) var(--space-3) var(--space-2); border-bottom: 1px solid var(--line); color: var(--muted); font-size: var(--t-sm); overflow-wrap: anywhere; }
  .account-links :is(a, button) { display: flex; align-items: center; width: 100%; min-height: var(--target-min); padding: 0 var(--space-3); border: 0; border-radius: var(--radius-control); background: transparent; color: var(--ink); font: inherit; text-decoration: none; cursor: pointer; }
  .tools :is(a, button, summary):hover { background: var(--hover-row); }
  .progress { position: absolute; z-index: 1; inset-block-end: -1px; inset-inline-start: 0; height: 2px; width: 35%; background: var(--brand); pointer-events: none; animation: progress 1s ease-in-out infinite alternate; }
  @keyframes progress { from { transform: translateX(0); } to { transform: translateX(185%); } }
  @media (prefers-reduced-motion: reduce) { .progress { width: 100%; animation: none; } }
  .page { container: page / inline-size; flex: 1; padding-block: clamp(1.5rem, 4vw, 3rem) var(--space-12); }
  .page.course-search-page { padding-block-start: clamp(1rem, 3vw, 2rem); }
  .page.empty-search { flex: 0; padding-block-end: var(--space-6); }
  .page.empty-search ~ .site-footer { flex: 1; }
  .site-footer { border-block-start: 1px solid var(--line); color: var(--muted); background: var(--panel); font-size: var(--t-base); }
  .footer-inner { display: flex; justify-content: space-between; flex-wrap: wrap; align-items: start; gap: var(--space-4) var(--space-6); padding-block: var(--space-5); }
  .footer-inner p { margin: 0; }
  .footer-mark { position: relative; display: inline-block; font-weight: 750; color: var(--ink); text-decoration: none; }
  .footer-mark::after { content: ''; position: absolute; inset: 50% 0 auto; min-block-size: var(--target-min); transform: translateY(-50%); }
  .footer-mark:focus-visible { outline: none; }
  .footer-mark:focus-visible::after { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .footer-inner nav { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-5); }
  .footer-group { display: grid; grid-template-columns: repeat(2, max-content); column-gap: var(--space-3); }
  .footer-group > span { grid-column: 1 / -1; color: var(--ink); font-weight: 650; }
  .footer-inner nav a { display: grid; align-items: center; min-height: var(--target-min); color: var(--ink-2); }
  @media (max-width: 39rem) {
    /* Phones: the header scrolls away (also before hydration), so page bars pin at the very top. */
    :global(html) { --shell-height: 0px; }
    .site-header { position: relative; }
    .account summary .handle { display: none; }
    .account summary .initial { display: grid; }
    /* Signed in, the avatar fits the same row as the signed-out 登入: no caret, no side padding. */
    .account summary { padding-inline: 0; }
    .account summary .caret { display: none; }
    .bar { flex-wrap: wrap; gap: 0; padding-block-start: var(--space-1); }
    .tabs:not(.phone) { display: none; }
    .tabs.phone { display: flex; flex: 1 0 100%; }
    .tabs a { flex: 1 0 auto; justify-content: center; padding-inline: var(--space-1); }
    .tabs { gap: var(--space-1); }
    .page { padding-block-start: var(--space-4); }
    .tools { gap: 0; }
    .nav-shortlist { padding-inline: var(--space-1); }
  }
  /* Use the actual text size, including user overrides. Keep two rows and 44px targets. */
  @container shell (max-width: 26rem) {
    .nav-shortlist svg { display: none; }
    .wordmark { font-size: 1rem; }
    .bar { width: calc(100% - 16px); gap: 0; }
    .tools { gap: 0; }
    .login { padding-inline: 4px; }
  }
  @container shell (max-width: 22rem) {
    .wordmark span { display: none; }
    .wordmark { min-inline-size: 44px; justify-content: center; }
    .bar { --target-min: 44px; }
    .tabs { gap: 0; }
    .tabs a { padding-inline: 2px; }
    .nav-shortlist { padding-inline: 2px; }
  }
  @container shell (max-width: 14rem) {
    .nav-shortlist svg { display: block; }
    .nav-shortlist .label { display: none; }
  }
  @container page (max-width: 18rem) {
    /* When enlarged type leaves very little room, maintain the usual phone gutters
           inside cards and a 48px touch target. Text continues to follow the user's setting. */
    .page > :global(*) {
      overflow-wrap: anywhere;
      --target-min: 48px;
      --space-1: 4px;
      --space-2: 8px;
      --space-3: 12px;
      --space-4: 16px;
      --space-5: 20px;
      --space-6: 24px;
      --space-8: 32px;
    }
  }
</style>
