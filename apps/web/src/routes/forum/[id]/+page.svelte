<script lang="ts">
  import { enhance } from '$app/forms';
  import { page } from '$app/state';
  import { onMount, tick, untrack } from 'svelte';
  import '$lib/community-ui.css';
  import { authorName, dateTime, postTypeLabels, scoreSign, shortDateTime, signed } from '$lib/community-format';
  import { courseSearchHref, forumHref, loginHref, postHref, profileHref } from '$lib/community-paths';
  import type { Author } from '$lib/community-types';
  import { confirmLeaving } from '$lib/unsent-draft';
  import Badge from '$lib/ui/Badge.svelte';
  import type { SubmitFunction } from '@sveltejs/kit';
  import type { PageProps } from './$types';

  interface Item {
    id: number;
    title?: string;
    content: string;
    author: Author;
    score: number;
    myVote: number;
    createdAt: string;
    updatedAt: string;
  }

  let { data, form }: PageProps = $props();
  let post = $derived(data.post);
  let user = $derived(data.user);
  let course = $derived(data.course);
  let here = $derived(page.url.pathname);
  let schoolName = $derived(post.school ? (data.schoolNames[post.school] ?? post.school) : '');
  let replyDraft = $derived(form?.action === 'reply' && 'content' in form ? (form.content ?? '') : '');
  // A different thread starts with an empty box; reloading the same one (a vote) keeps the text.
  let threadId = $derived(post.id);
  let replyText = $derived.by(() => {
    void threadId;
    // Only initialise from a server-rendered failure. Other actions replace form, not the draft.
    return untrack(() => replyDraft);
  });
  let replyLength = $derived([...replyText].length);
  let replyEmpty = $derived(!replyText.trim());
  let pendingVotes = $state<number[]>([]);
  let replying = $state(false);
  let announcement = $state('');
  let hydrated = $state(false);
  onMount(() => (hydrated = true));

  let replyBox: HTMLTextAreaElement | undefined = $state();
  let threadDeleted = false;
  function hasEdits(item: Item) {
    if (item.author.username !== user?.username) return false;
    const title = document.getElementById(`edit-title-${item.id}`);
    const content = document.getElementById(`edit-content-${item.id}`);
    return (title instanceof HTMLInputElement && title.value !== item.title)
      || (content instanceof HTMLTextAreaElement && content.value !== item.content.replace(/\r\n?/g, '\n'));
  }
  confirmLeaving('還有未儲存的修改或回覆。確定要離開並捨棄內容嗎？', () =>
    !threadDeleted && (Boolean(replyBox?.value.trim()) || hasEdits(post) || post.replies.some(hasEdits))
  );

  // Replies read oldest first; long threads can flip to newest first (a plain link, so it works without JS).
  const SORT_TOGGLE_AT = 5;
  let newestFirst = $derived(page.url.searchParams.get('sort') === 'newest');
  let replies = $derived(newestFirst ? [...post.replies].reverse() : post.replies);
  const sortHref = (sort: 'oldest' | 'newest') => `${here}${sort === 'newest' ? '?sort=newest' : ''}#replies-title`;

  const fmt = new Intl.NumberFormat('zh-TW');
  let summary = $derived(course?.summary ?? null);
  let rating = $derived(course?.rating && course.rating.count > 0 ? course.rating : null);
  let replyLoginHref = $derived(loginHref(`${here}${page.url.search}#reply-form`));
  let registerHref = $derived(loginHref(`${here}${page.url.search}#reply-form`, 'register'));
  const replyPrompts = {
    question: '分享你的經驗，或直接回答作者的問題。',
    article: '回應作者的邀請，或分享你的經驗與建議。',
    announcement: '對公告內容有疑問嗎？可以在這裡提問。'
  };
  let replyLabel = $derived(post.replies.length ? '寫回覆' : '寫第一則回覆');
  let replyPrompt = $derived(post.type === 'reply' ? undefined : replyPrompts[post.type]);
  let firstReplyGuide = $derived(!post.replies.length ? replyPrompt : undefined);

  /** The box grows with the text (JavaScript only), so a long answer never scrolls inside a 3-row frame. */
  function autogrow(box: HTMLTextAreaElement) {
    box.style.blockSize = 'auto';
    box.style.blockSize = `${box.scrollHeight + 2}px`;
  }

  const keepValues = () => async ({ update }: { update: (options?: { reset?: boolean }) => Promise<void> }) =>
    update({ reset: false });

  const voting = (id: number): SubmitFunction => () => {
    pendingVotes = [...pendingVotes, id];
    return async ({ update }) => {
      await update({ reset: false });
      pendingVotes = pendingVotes.filter((other) => other !== id);
    };
  };

  const submitReply: SubmitFunction = () => {
    replying = true;
    announcement = '';
    return async ({ result, update, formElement }) => {
      if (result.type === 'error') {
        replying = false;
        announcement = '連線中斷，已保留輸入內容。請先核對回覆，避免重複送出。';
        return;
      }
      await update();
      replying = false;
      if (result.type === 'success' && result.data?.replied) {
        replyText = '';
        announcement = '已送出回覆。';
        await tick();
        formElement.querySelector('textarea')?.style.removeProperty('block-size');
        const posted = document.getElementById(`reply-${result.data.replied}`);
        posted?.focus({ preventScroll: true });
        posted?.scrollIntoView({ block: 'center' });
      }
    };
  };

  // Deleting the thread already asked, and its unsent reply has nowhere left to go.
  const remove: SubmitFunction = () => async ({ result, update }) => {
    threadDeleted = result.type === 'redirect' && result.location === '/forum';
    await update();
  };

  const messageFor = (id: number) =>
    form && 'target' in form && form.target === id && 'message' in form ? form.message : undefined;
  const editDraft = (item: Item) =>
    form?.action === 'edit' && 'content' in form && form.target === item.id
      ? { title: form.title ?? item.title, content: form.content ?? item.content }
      : { title: item.title, content: item.content };
  const edited = (item: Item) => item.updatedAt !== item.createdAt;
  /** Blank lines (any number of them) separate paragraphs; single line breaks stay inside one. */
  const paragraphs = (text: string) => text.trim().split(/\n[ \t]*\n\s*/);
</script>

<svelte:head>
  <title>{post.title}｜UniCourse 論壇</title>
  <meta name="description" content={`${postTypeLabels[post.type]}${schoolName ? `・${schoolName}` : ''}${post.courseCode ? ` ${post.courseCode}` : ''}：${post.title}`} />
</svelte:head>

{#snippet controls(item: Item, kind: '文章' | '回覆')}
  {@const pending = pendingVotes.includes(item.id)}
  {@const isReply = kind === '回覆'}
  {#snippet tally()}
    <span class="tally">
      <span class="cm-score" data-sign={scoreSign(item.score)} aria-label="{kind}分數" aria-live={user ? 'polite' : undefined}>{signed(item.score)}</span>
      <span class="label">分</span>
    </span>
  {/snippet}
  <div class="controls" class:guest-entry={!user && !isReply}>
    {#if user}
      <form method="POST" action="?/vote" class="vote" aria-label={isReply ? `投票：${authorName(item.author)} 的回覆` : '本文投票'} use:enhance={voting(item.id)} aria-busy={pending}>
        <input type="hidden" name="target" value={item.id} />
        <button name="value" value={item.myVote === 1 ? 0 : 1} aria-pressed={item.myVote === 1} aria-label={isReply ? '推這則回覆' : '推這篇文章'} disabled={pending}>
          <span aria-hidden="true">▲</span><span>推</span>
        </button>
        {@render tally()}
        <button name="value" value={item.myVote === -1 ? 0 : -1} aria-pressed={item.myVote === -1} aria-label={isReply ? '噓這則回覆' : '噓這篇文章'} disabled={pending}>
          <span aria-hidden="true">▼</span><span>噓</span>
        </button>
      </form>
      {#if !isReply}
        <a class="action reply-link" href="#reply-content">{replyLabel} <span aria-hidden="true">↓</span></a>
      {/if}
    {:else}
      {@render tally()}
      {#if !isReply}
        <p class="login-note" id="guest-note">登入後可推噓與回覆，完成後返回本文。</p>
        <div class="login-actions" role="group" aria-describedby="guest-note" aria-label="參與討論">
          <a class="cm-btn" href={replyLoginHref}>登入回覆</a>
          <a class="action guest-register" href={registerHref}>建立帳號</a>
        </div>
      {/if}
    {/if}
  </div>
  {#if messageFor(item.id)}<p class="cm-alert" role="alert">{messageFor(item.id)}</p>{/if}
{/snippet}

{#snippet manage(item: Item, kind: '文章' | '回覆')}
  {@const isAuthor = user?.username === item.author.username}
  {#if isAuthor || user?.isAdmin}
    {@const label = isAuthor ? `管理${kind}` : `管理員選項（${kind}）`}
    <!-- Author tools expand beside the author or inline when a form is open. -->
    <details class="more" open={form?.action === 'edit' && form.target === item.id && 'message' in form}>
      <summary class="more-btn" aria-label={label} title={label}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </summary>
      <div class="manage" role="group" aria-label={label}>
      <p class="manage-note">{label}</p>
      <!-- Re-created after each save so the panels close again. -->
      {#key `${item.id}|${item.updatedAt}|${item.title}|${item.content}`}
        {#if isAuthor}
          {@const draft = editDraft(item)}
          <details class="panel editing" open={form?.action === 'edit' && form.target === item.id && 'message' in form}>
            <summary class="action">編輯<span class="cm-sr">這則{kind}</span></summary>
            <form method="POST" action="?/edit" class="cm-form" use:enhance={keepValues}>
              <input type="hidden" name="target" value={item.id} />
              {#if item.title !== undefined}
                <div class="cm-field">
                  <div class="cm-label"><label for="edit-title-{item.id}">標題</label></div>
                  <input id="edit-title-{item.id}" class="cm-input" name="title" required maxlength="200" defaultValue={draft.title} />
                </div>
              {/if}
              <div class="cm-field">
                <div class="cm-label"><label for="edit-content-{item.id}">內容</label><span class="cm-hint">純文字，保留換行</span></div>
                <textarea id="edit-content-{item.id}" class="cm-input" name="content" required rows="6" maxlength="20000" defaultValue={draft.content}></textarea>
              </div>
              <div class="row">
                <button class="cm-btn">儲存修改</button>
                {#if hydrated}
                  <button type="button" class="cm-btn quiet" onclick={(event) => {
                    const panel = event.currentTarget.closest('details');
                    const form = event.currentTarget.form!;
                    if (item.title !== undefined) form.querySelector<HTMLInputElement>('[name=title]')!.value = item.title;
                    form.querySelector('textarea')!.value = item.content;
                    if (panel) { panel.open = false; panel.querySelector('summary')?.focus(); }
                  }}>取消編輯</button>
                {/if}
              </div>
            </form>
          </details>
        {/if}
        <details class="panel danger">
          <summary class="action delete">刪除<span class="cm-sr">這則{kind}</span></summary>
          <form method="POST" action="?/delete" class="confirm" use:enhance={remove}>
            <input type="hidden" name="target" value={item.id} />
            <p>{kind === '文章' ? '刪除後整串討論（含所有回覆）都會隱藏，無法復原。' : '刪除這則回覆後無法復原。'}</p>
            {#if hydrated}
              <button type="button" class="cm-btn quiet" onclick={(event) => {
                const panel = event.currentTarget.closest('details');
                if (panel) { panel.open = false; panel.querySelector('summary')?.focus(); }
              }}>取消</button>
            {/if}
            <button class="cm-btn danger">確定刪除</button>
          </form>
        </details>
      {/key}
      </div>
    </details>
  {/if}
{/snippet}

{#snippet byline(item: Item, kind: '文章' | '回覆')}
  {@const fullTime = dateTime(item.createdAt)}
  {@const compactTime = kind === '回覆' ? shortDateTime(item.createdAt, new Date(post.createdAt)) : fullTime}
  <div class="meta">
    <div class="byline" class:reply-byline={kind === '回覆'}>
      <span class="person">
        <a class="author" href={profileHref(item.author.username)}>{authorName(item.author)}</a>
        {#if kind === '回覆' && item.author.username === post.author.username}<span class="op">原 PO</span>{/if}
      </span>
      <span class="timestamp">
        {#if item.author.displayName}<span class="handle">@{item.author.username}</span>{/if}
        <time class="num" datetime={item.createdAt} title={compactTime !== fullTime ? fullTime : undefined}>
          <span class:full-time={compactTime !== fullTime}>{fullTime}</span>
          {#if compactTime !== fullTime}<span class="short-time">{compactTime}</span>{/if}
        </time>
        {#if edited(item)}<span title="最後編輯 {dateTime(item.updatedAt)}">已編輯</span>{/if}
      </span>
    </div>
    {@render manage(item, kind)}
  </div>
{/snippet}

<div class="cm thread-page">
  <!-- The last crumb opens the course page when an offering is available. -->
  <nav class="crumbs" aria-label="麵包屑">
    <a href="/forum">論壇</a>
    {#if post.school}
      <a href={forumHref({ school: post.school })}>{schoolName}</a>
      {#if post.courseCode}
        {#if course?.summary}
          <a href="/courses/{course.summary.id}" title="{course.summary.title} 課程頁">{course.summary.title}</a>
        {:else}
          <a class="mono" href={forumHref({ school: post.school, courseCode: post.courseCode })}>{post.courseCode}</a>
        {/if}
      {/if}
    {/if}
  </nav>

  <div class="layout" class:with-aside={course}>
    <article class="post" aria-labelledby="post-title">
      <p class="kicker">
        <span class="cm-type" data-type={post.type}>{postTypeLabels[post.type]}</span>
        {#each post.tags as tag (tag)}<a href={forumHref({ tag })}>#{tag}</a>{/each}
      </p>
      <h1 id="post-title">{post.title}</h1>
      {@render byline(post, '文章')}
      <!-- User text is plain text: escaped by Svelte, line breaks preserved. -->
      <div class="content">{#each paragraphs(post.content) as paragraph, index (index)}<p>{paragraph}</p>{/each}</div>
      {@render controls(post, '文章')}
    </article>

    {#snippet courseAside()}
    {#if course}
      <aside class="course" aria-label="這門課">
        {#if summary}
          <h2 class="eyebrow course-heading">這門課</h2>
          <p class="course-title">
            <a href="/courses/{summary.id}">{summary.title}</a>
            <span class="mono code">{summary.courseCode}</span>
            {#if summary.isDemo}<Badge label="示範" tone="demo" />{/if}
          </p>
        {/if}
        <details class="course-details">
          <summary>課程資料與其他討論</summary>
          {#if summary}
            <p class="sub">{[summary.schoolName, summary.department].filter(Boolean).join('　')}</p>
            {#if summary.instructors.length}
              <p class="sub">{summary.instructors.join('、')}{#if summary.instructorCount > summary.instructors.length} 等 {summary.instructorCount} 位{/if}</p>
            {/if}
            <dl class="facts">
              <div>
                <dt>收錄學期</dt>
                <dd class="num">{summary.terms} 個學期{#if summary.terms > 1}<small>{summary.firstTerm}–{summary.latestTerm}</small>{/if}</dd>
              </div>
              <div>
                <dt><span class="num">{summary.latestTerm}</span> {summary.partial ? '僅收錄' : '已收錄'} {summary.latestSections} 班<small>修課人數／名額</small></dt>
                <dd class="num">
                  <span class="nowrap">{#if summary.latestEnrolled != null}{fmt.format(summary.latestEnrolled)}{:else}<span title="校方未公布修課人數">—</span>{/if}
                  / {#if summary.latestCapacity != null}{fmt.format(summary.latestCapacity)}{:else}<span title="校方未公布名額">—</span>{/if}</span>
                </dd>
              </div>
              <div>
                <dt>同學評價</dt>
                <dd class="num">
                  {#if rating}<span class="rating"><span class="star" aria-hidden="true">★</span> {rating.average?.toFixed(1)} <span class="sample">（{rating.count} 則）</span></span>{:else}尚無評價{/if}
                </dd>
              </div>
            </dl>
          {:else}
            <p class="sub">
              {schoolName} <span class="mono">{post.courseCode}</span> 不在目前收錄的課程中。
              <a href={courseSearchHref(post.school ?? '', post.courseCode ?? '')}>搜尋這個課號</a>
            </p>
          {/if}
          {#if course.otherCount === 0}
            {@const another = `${forumHref({ school: post.school ?? '', courseCode: post.courseCode ?? '' })}&compose=1`}
            <div class="others-empty">
              <p class="sub none">這門課目前只有這一篇討論。</p>
              <a class="new-post" href={user ? another : loginHref(another)}><span aria-hidden="true">＋</span> 新增這門課的討論</a>
            </div>
          {:else}
            <div class="others-box">
              <h3 class="eyebrow others-title">其他討論（{course.otherCount}）</h3>
              {#if course.others.length}
                <ul class="others">
                  {#each course.others as other (other.id)}
                    <li>
                      <a href={postHref(other.id)}>{other.title}</a>
                      <span class="n num">{postTypeLabels[other.type]} <span class="nowrap">{other.replyCount} 回覆</span></span>
                    </li>
                  {/each}
                </ul>
                {#if course.otherCount > course.others.length}
                  <a class="all" href={forumHref({ school: post.school ?? '', courseCode: post.courseCode ?? '' })}>看全部 <span class="nowrap">{course.otherCount} 篇 →</span></a>
                {/if}
              {/if}
            </div>
          {/if}
        </details>
      </aside>
    {/if}
    {/snippet}

    {#if post.replies.length}{@render courseAside()}{/if}

    <section class="replies" aria-labelledby="replies-title">
      <div class="replies-head">
        <h2 id="replies-title">回覆（{post.replies.length}）</h2>
        {#if post.replies.length >= SORT_TOGGLE_AT}
          <nav class="sort-tools" aria-labelledby="reply-sort">
            <span id="reply-sort">回覆排序</span>
            <div class="sort">
              <a href={sortHref('oldest')} aria-current={newestFirst ? undefined : 'true'}>最早</a>
              <a href={sortHref('newest')} aria-current={newestFirst ? 'true' : undefined}>最新</a>
            </div>
          </nav>
        {/if}
      </div>
      {#if post.replies.length > 0}
        <ol>
          {#each replies as reply (reply.id)}
            <li id="reply-{reply.id}" tabindex="-1">
              <article class="reply" aria-label="{authorName(reply.author)} 的回覆">
                {@render byline(reply, '回覆')}
                <div class="content">{#each paragraphs(reply.content) as paragraph, index (index)}<p>{paragraph}</p>{/each}</div>
                {@render controls(reply, '回覆')}
              </article>
            </li>
          {/each}
        </ol>
        {#if !user && post.replies.length >= SORT_TOGGLE_AT}
          <a class="action guest-followup" href={replyLoginHref}>登入回覆</a>
        {/if}
      {/if}
      {#if user}
        {@const uncertain = Boolean(announcement && announcement !== '已送出回覆。') || (form?.action === 'reply' && page.status >= 500)}
        {@const replyAuthor = user.displayName || `@${user.username}`}
        <form method="POST" action="?/reply" class="reply-form cm-form" id="reply-form" use:enhance={submitReply}>
          {#snippet identity(name: string)}
            <span class="cm-hint" id="reply-identity">以 {name} 的身分</span>
          {/snippet}
          <div class="cm-field">
            {#if post.replies.length}
              <div class="cm-label"><label for="reply-content">{replyLabel}</label>{@render identity(replyAuthor)}</div>
            {:else}
              <label for="reply-content" class="cm-sr">{replyLabel}</label>
            {/if}
            {#if firstReplyGuide}<p class="reply-guide" id="reply-guide">{firstReplyGuide}</p>{/if}
            {#key threadId}
              <textarea id="reply-content" class="cm-input" name="content" bind:this={replyBox} required readonly={replying} rows="2" maxlength="20000" defaultValue={replyDraft}
                placeholder={post.replies.length ? replyPrompt : undefined}
                aria-describedby={firstReplyGuide ? 'reply-guide reply-identity reply-status' : 'reply-identity reply-status'}
                oninput={(event) => { announcement = ''; replyText = event.currentTarget.value; autogrow(event.currentTarget); }}></textarea>
            {/key}
            {#if !post.replies.length}{@render identity(replyAuthor)}{/if}
          </div>
          <div class="row submit-row">
            <div class="status" class:cm-alert={uncertain}>
              {#if form?.action === 'reply' && 'message' in form}<p role="alert">{form.message}</p>{/if}
              <p id="reply-status" role="status">
                {#if announcement && announcement !== '已送出回覆。'}{announcement}
                {:else if announcement}<span class="ok"><span aria-hidden="true">✓</span> {announcement}</span>
                {:else if replying}<span class="hint">送出中，請稍候…</span>
                {:else if !uncertain}<span class="hint">{hydrated && replyEmpty ? '輸入內容後才能送出' : '純文字，保留換行'}</span>{/if}
              </p>
              {#if uncertain}
                <a class="action" href={sortHref('newest')} target="_blank" rel="noopener">查看最新回覆（另開分頁）</a>
              {/if}
            </div>
            <!-- Without JavaScript the button is always live; with it, an empty box cannot be sent. -->
            <button class="cm-btn send" aria-busy={replying} aria-describedby="reply-status" disabled={replying || (hydrated && replyEmpty)}>{replying ? '送出中…' : '送出回覆'}</button>
            <span class="cm-count" aria-live="polite">{fmt.format(replyLength)} / 20,000 字</span>
          </div>
        </form>
      {/if}
    </section>
    {#if !post.replies.length}{@render courseAside()}{/if}
  </div>
</div>

<style>
  .meta:has(.more[open] .editing[open]) + .content { display: none; }
  .submit-row .status p { margin: 0; }
  .submit-row .status.cm-alert { flex-basis: 100%; }
  .submit-row .status .action { color: var(--brand-ink) !important; text-decoration: underline; text-underline-offset: .2em; }
  li:focus { background: var(--brand-wash); border-radius: var(--radius-control); }
  .crumbs { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); align-items: center; margin-block-end: var(--space-3); color: var(--muted); font-size: var(--t-base); }
  .crumbs a { display: inline-flex; align-items: center; min-inline-size: var(--target-min); min-block-size: var(--target-min); color: var(--brand-ink); font-weight: 600; text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--brand-ink) 45%, transparent); }
  .crumbs a:not(:last-child)::after { content: '/' / ''; margin-inline-start: var(--space-2); color: var(--muted); }
  .crumbs a:hover { text-decoration-color: currentColor; }

  .layout { display: grid; row-gap: var(--space-6); grid-template-columns: minmax(0, 1fr); }
  .layout.with-aside { grid-template-columns: minmax(0, 1fr) 18.5rem; column-gap: var(--space-8); }
  .with-aside .post { grid-column: 1; grid-row: 1; }
  .with-aside .replies { grid-column: 1; grid-row: 2; }
  .with-aside .course { grid-column: 2; grid-row: 1 / span 2; align-self: start; position: sticky; inset-block-start: 5rem; }

  .post { min-inline-size: 0; padding-block-end: var(--space-3); border-block-end: 1px solid var(--line); }
  .kicker { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); align-items: center; font-size: var(--t-sm); }
  .kicker a { display: inline-flex; align-items: center; justify-content: center; padding-inline: var(--space-2); border-radius: var(--radius-control); color: var(--ink-2); background: var(--chip); text-decoration: none; font-weight: 600; }
  .kicker a:hover { color: var(--brand-ink); text-decoration: underline; }
  h1 { margin-block-start: var(--space-2) !important; font-size: clamp(1.375rem, 3.5vw, 1.625rem) !important; }
  .meta { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 var(--space-3); align-items: start; margin-block-start: var(--space-2); color: var(--muted); font-size: var(--t-sm); line-height: 1.5; }
  .meta:has(.more) { margin-block-start: var(--space-1); }
  .post .meta:not(:has(.more)) { margin-block-start: var(--space-3); }
  .byline, .person, .timestamp { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); align-items: baseline; min-inline-size: 0; }
  .byline { align-self: center; gap: 0 var(--space-3); overflow-wrap: anywhere; }
  .meta .author { color: var(--ink); font-size: var(--t-md); font-weight: 650; text-decoration: underline; text-decoration-color: var(--control-line); }
  .meta .author:hover { color: var(--brand-ink); text-decoration-color: currentColor; }
  .timestamp { color: var(--ink-2); }
  .timestamp time { white-space: nowrap; }
  .short-time { display: none; }
  .op { padding: 0 6px; border-radius: var(--radius-pill); color: var(--brand-ink); background: var(--brand-wash); font-weight: 600; }
  .thread-page :is(.mono, .kicker, .kicker .cm-type, .manage-note, .eyebrow, .facts dt, .facts small, .others .n, .cm-hint, .cm-count, .sort) {
    font-size: max(0.8125rem, var(--t-sm));
  }
  .content {
    max-inline-size: 52ic;
    margin-block-start: var(--space-3);
    font-size: var(--t-md);
    line-height: var(--leading-prose);
    overflow-wrap: anywhere;
  }
  .content p { margin: 0; white-space: pre-wrap; }
  .content p + p { margin-block-start: 0.75em; }

  .controls { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); align-items: center; margin-block-start: var(--space-3); }
  .more { position: relative; display: inline-flex; align-items: center; }
  .more > summary { list-style: none; }
  .more > summary::-webkit-details-marker { display: none; }
  .more-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: var(--target-min);
    min-block-size: var(--target-min);
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    color: var(--ink-2);
    background: transparent;
    cursor: pointer;
  }
  .more-btn:hover, .more[open] > .more-btn { color: var(--brand-ink); border-color: var(--brand); background: var(--brand-wash); }
  /* No content-visibility here: its paint containment would clip the dropdown to a zero-size box. */
  .more:not([open])::details-content { display: none; }
  .manage { position: absolute; inset-block-start: calc(100% + 4px); inset-inline-end: 0; z-index: 5; display: grid; gap: 0; min-inline-size: 14rem; max-inline-size: min(20rem, 88vw); padding: var(--space-1); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); box-shadow: 0 8px 20px color-mix(in srgb, var(--ink) 18%, transparent); }
  .manage-note { padding: var(--space-2) var(--space-3); color: var(--muted); font-size: var(--t-sm); font-weight: 600; }
  .manage .action { min-block-size: var(--target-min); padding-inline: var(--space-3); color: var(--ink) !important; }
  .more:has(.panel[open]) .manage { max-inline-size: none; position: static; inline-size: 100%; border: 0; padding: 0; background: transparent; box-shadow: none; }
  .more:has(.panel[open]) > .more-btn { display: none; }
  .more:has(.panel[open]) { display: block; }
  .vote { display: inline-flex; gap: var(--space-2); align-items: center; }
  .vote .tally { justify-content: center; min-inline-size: 2.5rem; }
  .tally { display: inline-flex; gap: 0.3em; align-items: baseline; }
  .tally .label { color: var(--muted); font-size: 0.8125rem; font-weight: 600; }
  .tally .cm-score { font-size: var(--t-lg); font-weight: 650; }
  .tally .cm-score[data-sign='zero'] { color: var(--ink-2); }
  .vote button {
    display: inline-flex;
    gap: 0.25em;
    align-items: center;
    justify-content: center;
    min-block-size: var(--target-min);
    min-inline-size: 3.5rem;
    padding: 0 var(--space-3);
    border: 1px solid var(--control-line);
    border-radius: var(--radius-pill);
    color: var(--ink-2);
    background: var(--panel-raised);
    font: 600 var(--t-base) / 1 var(--font-sans);
    cursor: pointer;
    touch-action: manipulation;
  }
  .vote button:hover { color: var(--brand-ink); border-color: var(--brand); background: var(--brand-wash); }
  /* A cast vote is solid and ticked, so it reads as 'on' without relying on a pale tint. */
  .vote button[aria-pressed='true'] { color: var(--on-brand); border-color: var(--brand); background: var(--brand); }
  .vote button[aria-pressed='true']::after { content: '✓' / ''; font-size: 0.85em; }
  .vote button[aria-pressed='true']:last-of-type { color: var(--down); border-color: var(--down); background: color-mix(in srgb, var(--down) var(--status-tint), var(--panel-raised)); }
  .vote button:disabled { cursor: progress; }

  .action {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    padding: 0 var(--space-2);
    border-radius: var(--radius-control);
    color: var(--muted) !important;
    font-size: var(--t-base);
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    list-style: none;
  }
  .action::-webkit-details-marker { display: none; }
  .action:hover { color: var(--brand-ink) !important; background: var(--hover-row); }
  .reply-link { color: var(--brand-ink) !important; gap: 0.3em; }
  /* Delete is the one destructive tool, so it carries the danger colour even before it is opened. */
  .action.delete { color: var(--down) !important; }
  .danger > .action:hover, .danger > .action:focus-visible { color: var(--down) !important; background: color-mix(in srgb, var(--down) var(--status-tint), var(--panel-raised)); }
  /* An open panel takes the full row right under the byline; the other tool follows it as a line. */
  .more:has(.panel[open]) { grid-column: 1 / -1; margin-block-start: var(--space-2); }
  .manage:has(.panel[open]) { display: grid; }
  .panel[open] { padding: var(--space-3) var(--space-4) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); }
  .panel[open] > .action { margin-inline-start: calc(-1 * var(--space-2)); color: var(--ink) !important; }
  .panel.danger[open] > .action { color: var(--down) !important; }
  .panel.danger[open] { border-color: color-mix(in srgb, var(--down) 45%, var(--line)); }
  .manage:has(.panel[open]) > .panel:not([open]) > .action { justify-self: start; }
  .confirm { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; }
  .confirm p { flex: 1 0 100%; color: var(--ink-2); font-size: var(--t-base); }
  .row { display: flex; gap: var(--space-2); }
  .submit-row { flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
  .submit-row .status { margin: 0 !important; font-size: var(--t-base); }
  .submit-row .ok { color: var(--up); font-weight: 600; }
  .submit-row .hint, .reply-guide { color: var(--ink-2); font-size: 0.8125rem; }
  .reply-form textarea::placeholder { color: var(--muted); opacity: 1; }
  .reply-form textarea {
    scroll-margin-block-start: 8.5rem;
    border-color: var(--ink-2);
  }
  .send:disabled:not([aria-busy='true']) {
    color: var(--ink-2) !important;
    opacity: 1;
  }
  .login-actions { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); align-items: center; }
  .login-note { color: var(--ink-2); font-size: var(--t-sm); }
  .action.guest-register, .action.guest-followup { color: var(--brand-ink) !important; text-decoration: underline; }
  .guest-followup { margin-block-start: var(--space-2); }

  .course {
    position: relative;
    min-inline-size: 0;
    padding: var(--space-4);
    border: 1px solid var(--line);
    border-radius: var(--radius-panel);
    background: var(--panel);
    font-size: var(--t-base);
  }
  .eyebrow { color: var(--ink-2) !important; font-size: max(0.8125rem, var(--t-sm)) !important; font-weight: 600 !important; letter-spacing: 0 !important; }
  .course-details > summary {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    color: var(--ink-2);
    font-size: var(--t-base);
    font-weight: 600;
    list-style: none;
    cursor: pointer;
  }
  .course-details > summary::-webkit-details-marker { display: none; }
  .course-details > summary::after { content: '▾' / ''; }
  .course-details[open] > summary::after { content: '▴' / ''; }
  @media (min-width: 56.001rem) {
    @supports selector(::details-content) {
      .course-details > summary { display: none; }
      .course-details::details-content { display: contents; content-visibility: visible; }
    }
  }
  .rating { white-space: nowrap; }
  .sample { color: var(--muted); font-weight: 400; font-size: var(--t-sm); }
  .course-title { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); align-items: baseline; margin-block-start: var(--space-2) !important; }
  .course-title a { font-size: var(--t-lg); font-weight: 650; }
  .code { color: var(--muted); }
  .sub { margin-block-start: var(--space-1) !important; color: var(--muted); font-size: 0.8125rem; }
  .others-box { margin-block-start: var(--space-3); padding-block-start: var(--space-3); border-block-start: 1px solid var(--line); }
  .others-title { margin: 0; }
  .new-post { display: inline-flex; gap: 0.3em; align-items: center; min-block-size: var(--target-min); font-weight: 600; text-decoration: none; }
  .new-post:hover { text-decoration: underline; }
  /* The compact fact rows pair left-aligned labels with right-aligned values. */
  .facts { display: grid; margin: var(--space-2) 0; border-block-start: 1px solid var(--line); }
  .facts > div { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); align-items: baseline; justify-content: space-between; padding-block: var(--space-2); border-block-end: 1px solid var(--line); }
  .facts dt { color: var(--muted); font-size: var(--t-sm); }
  .facts dd { margin: 0; font-weight: 600; text-align: end; }
  .facts small { display: block; color: var(--muted); font-weight: 400; font-size: var(--t-sm); }
  .nowrap { white-space: nowrap; }
  .others-empty { display: grid; margin-block-start: var(--space-3); padding-block-start: var(--space-2); border-block-start: 1px solid var(--line); }
  .star { color: var(--warn); }
  .others { display: grid; gap: var(--space-1); margin: var(--space-2) 0 0; padding: 0; list-style: none; }
  .others a { display: block; font-weight: 600; line-height: 1.45; text-decoration: none; }
  .others a:hover { text-decoration: underline; }
  .others .n { color: var(--muted); font-size: var(--t-sm); }
  .all { display: inline-flex; gap: 0.25em; align-items: center; min-block-size: var(--target-min); font-weight: 600; }

  .replies { min-inline-size: 0; }
  .replies-head { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: baseline; justify-content: space-between; }
  .replies h2 { font-size: var(--t-xl) !important; }
  .sort-tools { display: flex; gap: var(--space-2); align-items: center; color: var(--muted); font-size: var(--t-sm); }
  .sort { display: inline-flex; gap: 2px; padding: 2px; border-radius: var(--radius-pill); background: var(--chip); font-size: var(--t-sm); }
  .sort a { display: inline-flex; align-items: center; min-block-size: var(--target-min); padding: 0 var(--space-3); border-radius: var(--radius-pill); color: var(--ink-2); font-weight: 600; text-decoration: none; }
  .sort a[aria-current='true'] { color: var(--ink); background: var(--panel-raised); box-shadow: inset 0 0 0 1px var(--line); }
  .replies ol { margin: var(--space-2) 0 0; padding: 0; list-style: none; }
  /* Each reply hangs off a left rule, so its votes and tools visibly belong to it, not to the post above. */
  .replies li + li { margin-block-start: var(--space-3); }
  .reply { padding: var(--space-1) 0 var(--space-1) var(--space-4); border-inline-start: 2px solid var(--line); }
  .reply .meta { gap: 0 var(--space-2); margin-block-start: 0 !important; }
  .reply .content { margin-block-start: var(--space-1); }
  .reply .controls { margin-block-start: var(--space-2); }
  .reply-form { scroll-margin-block-start: 7rem; margin-block-start: var(--space-3); padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); }
  .reply-form .cm-label { justify-content: flex-start; gap: 0 var(--space-3); }
  .reply-form :is(.cm-hint, .cm-count) { color: var(--ink-2); }
  .submit-row .cm-count { margin-inline-start: auto; white-space: nowrap; }

  @media (max-width: 56rem) {
    .layout.with-aside { grid-template-columns: minmax(0, 1fr); }
    .with-aside :is(.post, .replies, .course) { grid-column: 1; grid-row: auto; }
    .with-aside .course { position: relative; inset-block-start: auto; }
    .course-heading, .course-title .code { display: none !important; }
    .course { padding-block: 0; }
    .course-title { margin-block-start: 0 !important; padding-inline-end: 11rem; }
    .course-title a { display: inline-flex; align-items: center; min-inline-size: var(--target-min); min-block-size: var(--target-min); font-size: var(--t-base); overflow-wrap: anywhere; }
    .course-title + .course-details > summary { position: absolute; inset-block-start: 0; inset-inline-end: var(--space-4); }
    .course-details[open] { padding-block-end: var(--space-3); }
    .others li a { display: flex; align-items: center; min-inline-size: var(--target-min); min-block-size: var(--target-min); }
  }
  @media (max-width: 40rem) {
    .layout { row-gap: var(--space-3); }
    .crumbs { margin-block-end: 0; }
    .kicker a, .author { min-inline-size: var(--target-min); min-block-size: var(--target-min); }
    .author { display: inline-flex; align-items: center; }
    .author { margin-block: -0.5rem; }
    .kicker a { background: transparent; }
    .kicker a:hover { background: var(--chip); }
    h1 { margin-block-start: 0 !important; }
    .meta { gap: 0 var(--space-2); }
    .reply-byline .person { flex-basis: 100%; }
    .full-time { display: none; }
    .short-time { display: inline; }
    .manage { max-inline-size: calc(100vw - 3rem); }
    .content { margin-block-start: var(--space-2); }
    .content p + p { margin-block-start: 0.5em; }
    .controls, .reply .controls { margin-block-start: var(--space-1); }
    .reply { padding-inline-start: var(--space-3); }
    .submit-row { gap: var(--space-1) var(--space-2); }
    .reply-form { padding: var(--space-3); }
    .guest-entry { row-gap: 0; }
    .guest-entry .login-actions { flex-basis: 100%; }
    .login-actions .cm-btn { padding-inline: var(--space-2); }
  }
  @container page (max-width: 18rem) {
    .course-title { padding-inline-end: 0; }
    .course-title + .course-details > summary { position: static; }
  }
</style>
