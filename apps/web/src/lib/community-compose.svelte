<script lang="ts">
  import { deserialize, enhance } from '$app/forms';
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import { profileHref } from '$lib/community-paths';
  import { parseTags } from '$lib/community-format';
  import type { School } from '$lib/community-types';
  import { confirmLeaving } from '$lib/unsent-draft';
  import { onMount, tick, untrack } from 'svelte';

  interface Draft {
    type: string;
    title: string;
    content: string;
    school: string;
    courseCode: string;
    tags: string;
  }

  interface Props {
    draft: Draft;
    schools: School[];
    isAdmin: boolean;
    open: boolean;
    /** Where 取消 and the backdrop go without JavaScript (the forum without `compose=1`). */
    closeHref: string;
    message?: string;
    courseError?: boolean;
  }

  let { draft, schools, isAdmin, open: initiallyOpen, closeHref, message, courseError }: Props = $props();

  const MAX_TAGS = 5;
  const id = $props.id();
  let open = $derived(initiallyOpen);
  let hydrated = $state(false);
  let details: HTMLDetailsElement | undefined = $state();
  let titleInput: HTMLInputElement | undefined = $state();
  let contentInput: HTMLTextAreaElement | undefined = $state();
  let resumeButton: HTMLButtonElement | undefined = $state();
  /** Set while the writer has to choose between the unsent post and the course they just picked. */
  let choice = $state.raw<{ title: string; next: Draft }>();
  let submitting = $state(false);
  let disconnected = $state(false);
  let dialog: HTMLDialogElement;
  let composeForm: HTMLFormElement | undefined = $state();
  let posted = false;

  confirmLeaving('文章尚未發表。確定要離開並捨棄草稿嗎？', () => !posted && unsent());

  function unsent() {
    if (!composeForm) return false;
    const fields = new FormData(composeForm);
    return (
      ['title', 'content'].some((name) => String(fields.get(name) ?? '').trim()) ||
      tagValue !== parseTags(seedTags).join(', ') ||
      courseCode.trim() !== seedCourse
    );
  }

  // The prefill the fields started from. Filtering the list behind the drawer offers another one;
  // a form someone has edited keeps its own, or the post would silently move to another course.
  let seed = $state.raw(untrack(() => draft));

  function followPrefill() {
    if (!unsent() && school === seedSchool && type === seedType) seed = draft;
  }

  // A link that opens the form (寫心得) names the course to write about. If an edited form kept another
  // course, ask instead of showing the old text as if it were for the new one. Pagination carries
  // `compose=1` along without changing the prefill, so it neither opens the drawer nor asks.
  afterNavigate(({ from, to }) => {
    if (!from || !to || from.url.pathname !== to.url.pathname) return;
    const changed = ['type', 'school', 'courseCode'].some((name) => from.url.searchParams.get(name) !== to.url.searchParams.get(name));
    if (to.url.searchParams.get('compose') !== '1') choice = undefined;
    else if (from.url.searchParams.get('compose') !== '1' || changed || from.url.href === to.url.href) {
      const same = school === draft.school && courseCode.trim().toLowerCase() === draft.courseCode.toLowerCase();
      choice = draft.courseCode && !same ? { title: titleInput?.value.trim() ?? '', next: draft } : undefined;
      open = true;
      void focusTitle();
    }
  });

  function resume() {
    choice = undefined;
    void focusTitle();
  }

  function discard() {
    if (!choice) return;
    seed = choice.next;
    // Set every field: a seed value that did not change would leave the old input in place.
    type = seedType;
    school = seedSchool;
    courseCode = seedCourse;
    tags = parseTags(seedTags).slice(0, MAX_TAGS);
    tagText = '';
    if (titleInput) titleInput.value = seed.title;
    if (contentInput) contentInput.value = seed.content;
    contentLength = [...seed.content].length;
    disconnected = false;
    resume();
  }

  function courseLabel(slug: string, code: string) {
    return [schools.find((option) => option.slug === slug)?.name ?? slug, code.trim()].filter(Boolean).join(' ') || '未指定課程';
  }

  // The details element works on its own without scripting. Upgrade its contents to a
  // modal so focus and swipes cannot reach the page behind the drawer.
  $effect(() => {
    if (!hydrated || !open || !dialog) return;
    const modal = dialog;
    modal.showModal();
    void focusTitle();
    return () => modal.close();
  });

  // Live state, seeded from the draft (a failed submission keeps what was typed). Writable
  // deriveds so SSR renders the seeded values too. The seeds compare by value: a rebuilt `seed`
  // must not reset fields whose prefill stayed the same.
  let seedType = $derived(seed.type === 'article' || seed.type === 'announcement' ? seed.type : 'question');
  let seedContent = $derived(seed.content);
  let seedSchool = $derived(seed.school);
  let seedCourse = $derived(seed.courseCode);
  let seedTags = $derived(seed.tags);
  let contentLength = $derived([...seedContent].length);
  // Bound: after hydration a one-way `checked` is applied again on the next update, undoing the choice.
  let type = $derived(seedType);
  let school = $derived(seedSchool);
  let courseCode = $derived(seedCourse);
  // After a failed submission `draft` holds the submitted values, trimmed by the server.
  let invalidCourse = $derived(courseError && !disconnected && school === draft.school && courseCode.trim() === draft.courseCode);
  let tags = $derived(parseTags(seedTags).slice(0, MAX_TAGS));
  let tagText = $state('');
  let course = $state<{ status: 'idle' | 'checking' | 'found' | 'missing' | 'unavailable'; title?: string }>({ status: 'idle' });

  onMount(() => {
    // Close the non-modal SSR fallback before calling showModal().
    dialog.close();
    hydrated = true;
  });

  async function focusTitle() {
    await tick();
    if (choice) resumeButton?.focus();
    else if (invalidCourse) dialog.querySelector<HTMLInputElement>('[aria-invalid=true]')?.focus();
    else titleInput?.focus();
  }

  async function close(event?: Event) {
    event?.preventDefault();
    open = false;
    followPrefill();
    await tick();
    details?.querySelector('summary')?.focus();
  }

  function openDrawer(event: MouseEvent) {
    // A quick Esc then Enter can coalesce the native details toggle events in WebKit.
    // Open the modal immediately. Without JS the summary still works on its own.
    event.preventDefault();
    open = true;
  }

  // Navigation from 寫心得 can change the prefill without remounting the drawer.
  // A prior response must never validate a different school or course.
  $effect(() => {
    const slug = school;
    const code = courseCode.trim();
    course = { status: 'idle' };
    if (!slug || !code) return;
    const lookup = new AbortController();
    const timer = setTimeout(() => check(slug, code, lookup.signal), 350);
    return () => {
      clearTimeout(timer);
      lookup.abort();
    };
  });

  async function check(slug: string, code: string, signal: AbortSignal) {
    const body = new FormData();
    body.set('school', slug);
    body.set('courseCode', code);
    course = { status: 'checking' };
    try {
      const response = await fetch('/forum?/checkCourse', { signal, method: 'POST', body, headers: { 'x-sveltejs-action': 'true' } });
      const result = deserialize(await response.text());
      if (signal.aborted) return;
      if (result.type !== 'success' || !result.data) throw new Error('unavailable');
      const found = result.data.found as { title: string } | false | null;
      if (result.data.unavailable) course = { status: 'unavailable' };
      else if (found) course = { status: 'found', title: found.title };
      else if (found === false) course = { status: 'missing' };
      else course = { status: 'idle' };
    } catch {
      if (!signal.aborted) course = { status: 'unavailable' };
    }
  }

  function addTag() {
    const next = parseTags(tagText);
    if (!next.length) return;
    tags = [...new Set([...tags, ...next])].slice(0, MAX_TAGS);
    tagText = '';
  }

  function onTagKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
      event.preventDefault();
      addTag();
    } else if (event.key === 'Backspace' && !tagText && tags.length) {
      tags = tags.slice(0, -1);
    }
  }

  // Typed-but-not-added text still counts, so 送出 never drops a tag.
  let tagValue = $derived([...tags, ...parseTags(tagText)].join(', '));
  let tagCount = $derived(parseTags(tagValue).length);

  // Decided as a new prefill arrives and before it renders, so text typed while the list loads
  // counts too. It runs at once, so it follows every declaration it reads.
  $effect.pre(() => {
    void draft;
    untrack(followPrefill);
  });
</script>

<details class="compose" bind:this={details} {open}>
  <summary class="cm-btn" onclick={openDrawer}><span aria-hidden="true">＋</span> 發表文章</summary>
  <dialog open bind:this={dialog} aria-labelledby="{id}-title" oncancel={close}>
  <a class="backdrop" href={closeHref} onclick={close} tabindex="-1" aria-hidden="true"></a>
  <section class="drawer" aria-labelledby="{id}-title">
    <header>
      <h2 id="{id}-title">發表文章</h2>
      <a class="close" href={closeHref} onclick={close} aria-label="關閉發文表單">×</a>
    </header>
    {#if choice}
      <div class="choice" role="group" aria-labelledby="{id}-choice">
        <h3 id="{id}-choice">你有一篇未發表的草稿</h3>
        <dl>
          <div><dt>原稿</dt><dd>{choice.title || '（尚無標題）'}<span>{courseLabel(school, courseCode)}</span></dd></div>
          <div><dt>這次要寫</dt><dd>{courseLabel(choice.next.school, choice.next.courseCode)}</dd></div>
        </dl>
        <p class="note">續寫會保留原稿的課程。捨棄後無法復原。</p>
        <div class="choice-actions">
          <button type="button" class="cm-btn" bind:this={resumeButton} onclick={resume}>續寫原稿</button>
          <button type="button" class="cm-btn leave" onclick={discard} disabled={submitting}>捨棄原稿，改寫 {choice.next.courseCode}</button>
        </div>
      </div>
    {/if}
    <p class="note" style:display={choice ? 'none' : undefined}>純文字，保留換行。發表後會顯示你的顯示名稱與帳號。</p>
    <form
      method="POST"
      action="/forum?/create"
      class="cm-form"
      style:display={choice ? 'none' : undefined}
      bind:this={composeForm}
      use:enhance={() => {
        submitting = true;
        disconnected = false;
        return async ({ result, update }) => {
          // Only the redirect to the new post is a success; an expired session redirects to sign-in.
          posted = result.type === 'redirect' && result.location.startsWith('/forum/');
          if (result.type === 'error') disconnected = true;
          else await update({ reset: false });
          submitting = false;
          if (result.type === 'failure' || result.type === 'error') {
            await tick();
            dialog.querySelector<HTMLInputElement>('[aria-invalid=true]')?.focus();
            dialog.querySelector('[role="alert"]')?.scrollIntoView({ block: 'nearest' });
          }
        };
      }}
    >
      <fieldset class="types">
        <legend class="cm-label">類型</legend>
        <div class="segmented">
          <label><input type="radio" name="type" value="question" bind:group={type} /> 提問</label>
          <label><input type="radio" name="type" value="article" bind:group={type} /> 心得</label>
          {#if isAdmin}
            <label><input type="radio" name="type" value="announcement" bind:group={type} /> 公告</label>
          {/if}
        </div>
      </fieldset>

      <div class="cm-field">
        <div class="cm-label"><label for="{id}-t">標題</label><span class="cm-hint">最多 200 字</span></div>
        <input id="{id}-t" class="cm-input" name="title" required maxlength="200" defaultValue={seed.title} bind:this={titleInput}
          placeholder="例如：資料結構作業量和給分如何？" />
      </div>

      <div class="cm-field">
        <div class="cm-label">
          <label for="{id}-c">內容</label>
          <span class="cm-count" aria-live="polite">{contentLength.toLocaleString('zh-TW')} / 20,000</span>
        </div>
        <textarea id="{id}-c" class="cm-input" name="content" required rows="7" maxlength="20000" defaultValue={seed.content} bind:this={contentInput}
          oninput={(event) => (contentLength = [...event.currentTarget.value].length)}
          placeholder="想問什麼、修課心得或整理的資料都可以寫在這裡。"></textarea>
      </div>

      <div class="pair">
        <div class="cm-field">
          <div class="cm-label"><label for="{id}-s">相關學校</label><span class="cm-hint">選填</span></div>
          <select id="{id}-s" class="cm-input" name="school" bind:value={school}>
            <option value="" selected={!seed.school}>不指定</option>
            {#each schools as option (option.slug)}
              <option value={option.slug} selected={option.slug === seed.school}>{option.name}</option>
            {/each}
          </select>
        </div>
        <div class="cm-field">
          <div class="cm-label"><label for="{id}-k">相關課號</label><span class="cm-hint">選填，需先選學校</span></div>
          <input id="{id}-k" class="cm-input mono-input" name="courseCode" maxlength="100" bind:value={courseCode}
            autocapitalize="characters" spellcheck="false" aria-invalid={invalidCourse ? 'true' : undefined} aria-describedby="{id}-kc" />
          <p id="{id}-kc" class="course-check" data-status={course.status} aria-live="polite">
            {#if invalidCourse}<span class="cm-alert" role="alert">{message}</span>
            {:else if course.status === 'checking'}查詢課號中…
            {:else if course.status === 'found'}<span aria-hidden="true">✓</span> {course.title}
            {:else if course.status === 'missing'}這所學校查不到這個課號，送出時會再確認。
            {:else if course.status === 'unavailable'}暫時無法查詢課號，送出時會再確認。
            {/if}
          </p>
        </div>
      </div>

      <div class="cm-field">
        <div class="cm-label">
          <label for="{id}-g">標籤</label>
          <span class="cm-count" class:over={tagCount > MAX_TAGS}>{#if hydrated}{tagCount} / {MAX_TAGS}{:else}以逗號分隔，最多 {MAX_TAGS} 個{/if}</span>
        </div>
        {#if hydrated}
          <div class="tag-input cm-input">
            {#each tags as tag (tag)}
              <span class="tag-chip">#{tag}<button type="button" onclick={() => (tags = tags.filter((other) => other !== tag))} aria-label="移除標籤 {tag}">×</button></span>
            {/each}
            <input id="{id}-g" bind:value={tagText} onkeydown={onTagKey} onblur={addTag} maxlength="30"
              placeholder={tags.length ? '' : '輸入後按 Enter，例如：作業'} disabled={tags.length >= MAX_TAGS} />
          </div>
          <input type="hidden" name="tags" value={tagValue} />
        {:else}
          <input id="{id}-g" class="cm-input" name="tags" maxlength="200" defaultValue={seed.tags} placeholder="例如：期中考, 作業" />
        {/if}
      </div>

      {#if disconnected}
        <p class="cm-alert" role="alert">連線中斷，草稿仍在這裡。請先核對文章，避免重複發表。
          {#if page.data.user}<a href={profileHref(page.data.user.username) + '#posts'} target="_blank" rel="noopener">查看我的文章（另開分頁）</a>{/if}
        </p>
      {:else if message && !courseError}<p class="cm-alert" role="alert">{message}</p>{/if}
      <div class="submit">
        <button class="cm-btn" aria-busy={submitting} disabled={submitting}>{submitting ? '發表中…' : '發表'}</button>
        <a class="cm-btn quiet" href={closeHref} onclick={close}>取消</a>
      </div>
    </form>
  </section>
  </dialog>
</details>

<style>
  /* Keep the no-JS disclosure usable. A closed details hides this fallback as well. */
  dialog { position: fixed; z-index: 60; inset: 0; margin: 0; padding: 0; border: 0; inline-size: 100%; block-size: 100%; max-inline-size: none; max-block-size: none; background: none; }
  dialog::backdrop { background: transparent; }
  :global(html:has(.compose[open])) { overflow: hidden; }
  .compose > summary { list-style: none; }
  .compose > summary::-webkit-details-marker { display: none; }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgb(0 0 0 / 0.4);
  }
  .drawer {
    position: fixed;
    inset-block: 0;
    inset-inline-end: 0;
    z-index: 61;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    inline-size: min(32rem, 100%);
    padding: var(--space-5) var(--space-6) var(--space-8);
    overflow-y: auto;
    overscroll-behavior: contain;
    border-inline-start: 1px solid var(--line);
    color: var(--ink);
    background: var(--bg);
    box-shadow: -10px 0 24px rgb(0 0 0 / 0.2);
  }
  header { position: sticky; inset-block-start: calc(-1 * var(--space-5)); z-index: 1; background: var(--bg); display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
  .close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--target-min);
    block-size: var(--target-min);
    margin-inline-end: calc(-1 * var(--space-2));
    border-radius: var(--radius-control);
    color: var(--ink-2) !important;
    font-size: 1.5rem;
    text-decoration: none;
  }
  .close:hover { background: var(--hover-row); }
  .note { color: var(--muted); font-size: 0.8125rem; }
  .choice { display: grid; gap: var(--space-3); }
  .choice h3 { margin: 0; font-size: 1rem; }
  .choice dl { display: grid; gap: var(--space-3); margin: 0; }
  .choice dt { color: var(--muted); font-size: 0.8125rem; }
  .choice dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
  .choice dd span { display: block; color: var(--ink-2); font-weight: 400; }
  .choice-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .choice-actions .cm-btn { max-inline-size: 100%; overflow-wrap: anywhere; }
  fieldset { margin: 0; padding: 0; border: 0; min-inline-size: 0; }
  legend { padding: 0; margin-block-end: var(--space-1); }
  .segmented {
    display: inline-flex;
    flex-wrap: wrap;
    padding: 3px;
    border: 1px solid var(--line);
    border-radius: calc(var(--radius-control) + 3px);
    background: var(--panel);
  }
  .segmented label {
    position: relative;
    display: inline-flex;
    align-items: center;
    min-block-size: calc(var(--target-min) - 8px);
    padding: 0 var(--space-4);
    border-radius: var(--radius-control);
    color: var(--ink-2);
    font-size: var(--t-base);
    font-weight: 600;
    cursor: pointer;
  }
  .segmented input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
  .segmented label:has(input:checked) { color: var(--on-brand); background: var(--brand); }
  .segmented label:has(input:focus-visible) { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .pair { display: grid; align-items: start; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
  .mono-input { font-family: var(--font-mono); }
  .drawer :global(.cm-input::placeholder) { opacity: 1; }
  .drawer :global(:is(.cm-hint, .cm-count)), .course-check, .tag-chip { font-size: max(0.8125rem, var(--t-sm)); }
  .course-check { min-block-size: 1.25rem; color: var(--muted); }
  .course-check[data-status='found'] { color: var(--up); font-weight: 600; }
  .course-check[data-status='missing'], .course-check[data-status='unavailable'] { color: var(--warn); }
  .tag-input { display: flex; flex-wrap: wrap; gap: var(--space-1); align-items: center; padding-block: 0.375rem; }
  .tag-input:focus-within { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .tag-input input {
    flex: 1 1 8rem;
    min-inline-size: 6rem;
    min-block-size: 1.75rem;
    padding: 0;
    border: 0;
    color: inherit;
    background: transparent;
    font: inherit;
    outline: none !important;
  }
  .tag-chip {
    overflow-wrap: anywhere;
    max-inline-size: 100%;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding-inline-start: var(--space-2);
    border-radius: var(--radius-pill);
    color: var(--brand-ink);
    background: var(--brand-wash);
    font-weight: 600;
  }
  .tag-chip button {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 1.75rem;
    block-size: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    color: inherit;
    background: transparent;
    font-size: 1rem;
    cursor: pointer;
  }
  .submit { position: sticky; inset-block-end: calc(-1 * var(--space-8)); z-index: 1; display: flex; gap: var(--space-2); align-items: center; padding-block: var(--space-3) max(var(--space-3), env(safe-area-inset-bottom)); border-block-start: 1px solid var(--line); background: var(--bg); }
  .drawer { scroll-padding-block: 4rem 6rem; }
  .cm-input[aria-invalid='true'] { border-color: var(--down); box-shadow: inset 0 0 0 1px var(--down); }
  .course-check .cm-alert { display: block; }
  .cm-alert { scroll-margin-block-end: 1rem; }
  @media (max-height: 30rem) { header, .submit { position: static; } }

  @media (max-width: 40rem) {
    header { inset-block-start: calc(-1 * var(--space-4)); }
    .drawer { padding: var(--space-4) var(--space-4) var(--space-8); border: 0; box-shadow: none; }
    .pair { grid-template-columns: 1fr; }
    textarea.cm-input { block-size: 8rem; }
    .segmented label, .tag-input input { min-block-size: var(--target-min); }
    .tag-chip button { inline-size: var(--target-min); block-size: var(--target-min); }
    .submit .cm-btn:first-child { flex: 1; }
  }
</style>
