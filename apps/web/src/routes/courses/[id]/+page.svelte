<script lang="ts">
  import { onMount, tick } from 'svelte';
  import CommunityPostList from '$lib/community-post-list.svelte';
  import CommunityRatings from '$lib/community-ratings.svelte';
  import { forumHref, loginHref } from '$lib/community-paths';
  import CourseExternalReviews from '$lib/course-external-reviews.svelte';
  import CourseHistory from '$lib/course-history.svelte';
  import { fillRatio, publishedCapacity, seatStatus } from '$lib/course-history';
  import { averageScore, courseKey } from '$lib/community-format';
  import { labelledExtra } from '$lib/course-extra';
  import { englishTitle } from '$lib/course-title';
  import { shortDateTime } from '$lib/community-format';
  import { importedAt, isHttpUrl, requirement } from '$lib/format';
  import { departmentHref, instructorHref, overviewSearchHref, schoolHref } from '$lib/overview-paths';
  import ClockText from '$lib/clock-text.svelte';
  import { scheduleSlots, sharedRoom } from '$lib/schedule';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import SearchReturnLink from '$lib/search-return-link.svelte';
  import { offeringLabel } from '$lib/shortlist-format';
  import ShortlistToggle from '$lib/shortlist-toggle.svelte';
  import { displayValue } from '$lib/ui/format';
  import '$lib/community-ui.css';
  import type { PageProps, Snapshot } from './$types';

  let { data, form }: PageProps = $props();
  let course = $derived(data.course);
  let history = $derived(data.history);
  let historyExpanded = $state(false);

  // A folded table needs no scroll override. Remember the expanded view per browser entry.
  export const snapshot: Snapshot<number | null> = {
    capture: () => historyExpanded ? scrollY : null,
    restore: async (top) => {
      historyExpanded = top != null;
      // The router may have hit the bottom of the folded page before the older terms were visible.
      if (top == null || scrollY >= top) return;
      await tick();
      // For a fragment, SvelteKit reapplies the folded position in a timeout when it moves focus.
      if (location.hash) await new Promise((resolve) => setTimeout(resolve));
      scrollTo({ top, behavior: 'instant' });
    }
  };

  let extra = $derived(labelledExtra(course.extra));
  let capacity = $derived(publishedCapacity(course.capacity));
  let ratio = $derived(fillRatio(course.enrolled, capacity));
  let totals = $derived(history.totals);
  let stats = $derived(data.ratings?.stats);
  // Some schools list 必選修 per class and program (「資工系114BA 必修 …」); the tile shows the category
  // and the school's own wording goes to the facts panel.
  let requirementText = $derived(course.requirementText?.trim() || undefined);
  let requirementLabel = $derived(
    course.requirement ? requirement({ requirement: course.requirement, requirementText: null })
      : requirementText && requirementText.length <= 8 ? requirementText : undefined
  );
  let requirementDetail = $derived(requirementText && requirementText !== requirementLabel ? requirementText : undefined);
  let sourceLabel = $derived(course.isDemo ? '校方網站' : '校方課程頁');
  let syllabus = $derived(course.syllabusUrl && isHttpUrl(course.syllabusUrl) ? course.syllabusUrl : undefined);
  let forumList = $derived(forumHref({ school: course.school, courseCode: course.courseCode }));
  let composeHref = $derived(`${forumList}&compose=1`);
  let newer = $derived(!course.active && history.latestActiveOfferingId && history.latestActiveOfferingId !== course.id
    ? history.latestActiveOfferingId
    : undefined);
  let termRow = $derived(history.rows.find((row) => row.current));
  // A term total only adds information when the term has more than one section.
  let termTotal = $derived(termRow && termRow.offeringCount > 1 ? termRow : undefined);
  let ratingCount = $derived(stats?.count ?? 0);
  let span = $derived(history.rows.length > 1 ? `${history.rows.at(-1)?.term}–${history.rows[0]?.term}` : undefined);
  let hasAbout = $derived(Boolean(course.description || course.notes || extra.length || requirementDetail));
  // When and where is what a student checks first: the head lists every slot, once, on the page.
  let slots = $derived(scheduleSlots(course));
  let room = $derived(sharedRoom(slots));
  // A term of the current academic year (August to July) is still running: its numbers are a snapshot of
  // the last import. Anything older is a finished class whose numbers are its final selection result,
  // even when it is the newest term UniCourse has for this school.
  let latestTerm = $derived.by(() => {
    const year = Number(course.term.split('-')[0]);
    const now = new Date();
    const academic = now.getFullYear() - 1911 - (now.getMonth() < 7 ? 1 : 0);
    return Number.isFinite(year) && year >= academic && history.rows[0]?.term === course.term;
  });
  /** Schools that publish a bare digit mean the year of study; on its own「1」 says nothing. */
  let gradeLabel = $derived(course.grade && /^\d$/.test(course.grade) ? `${course.grade} 年級` : course.grade);
  let titleEn = $derived(englishTitle(course.titleEn));
  let externalTotal = $derived(data.externalReviews?.sources.reduce((sum, source) => sum + source.count, 0) ?? 0);
  /** Indexed posts naming this offering's teacher, when every post is listed (same rule as the section). */
  let externalMine = $derived.by(() => {
    const posts = data.externalReviews?.posts ?? [];
    if (!course.instructors.length || posts.length !== externalTotal) return undefined;
    const own = new Set(course.instructors);
    return posts.filter((post) => (post.match?.instructor && own.has(post.match.instructor)) || post.teachers.some((name) => own.has(name))).length;
  });
  let hasTeacherGroup = $derived(externalMine != null && externalMine > 0 && externalMine < externalTotal);
  let externalSection: ReturnType<typeof CourseExternalReviews> | undefined = $state();
  // Indexed posts move above the site's own sections while those are both still empty, so the page's
  // most useful signal is not below two empty states.
  let communityEmpty = $derived(stats != null && ratingCount === 0 && data.posts?.total === 0);
  // Sections keep one order on every course page (歷年開課, 站內評價／討論, 外站討論, 課程說明), so the jump
  // chips and the page never rearrange with the data.
  const externalFirst = false;
  let discussionHref = $derived(data.user ? composeHref : loginHref(composeHref));
  // With no site ratings yet, the fourth tile shows the indexed posts instead of a second empty state.
  let externalTile = $derived(externalTotal > 0 && stats != null && ratingCount === 0);
  let updated = $derived(shortDateTime(course.importedAt));
  let importDay = $derived(updated.split(' ')[0]);
  let externalLabel = $derived(
    data.externalReviews?.sources.length === 1 ? data.externalReviews.sources[0].sourceLabel.replace(/\s*批踢踢$/u, '') : '外站'
  );
  let aboutOpen = $state(true);
  let notesOpen = $state(true);
  /** Sections in page order, for the jump chips (sticky on tablets and desktops, the one in view highlighted).
   *  The same full labels on every screen; the phone row scrolls sideways instead of abbreviating. */
  let sections = $derived.by(() => {
    const list: { id: string; label: string; count?: number }[] = [{ id: 'history', label: '歷年開課' }];
    if (communityEmpty) list.push({ id: 'ratings', label: '站內評價與討論', count: 0 });
    else {
      list.push({ id: 'ratings', label: '站內評價', count: stats ? ratingCount : undefined });
      list.push({ id: 'forum-title', label: '站內討論', count: data.posts?.total });
    }
    list.push({ id: 'external-reviews', label: '外站討論', count: externalTotal || undefined });
    if (hasAbout) list.push({ id: 'about-title', label: '課程說明' });
    return list;
  });
  let inView = $state('');
  let chipRow: HTMLElement | undefined = $state();
  /** Which ends of the (phone) chip row hide chips; that side fades (item 32). */
  let chipsCut = $state({ start: false, end: false });
  function readChips() {
    if (!chipRow) return;
    const max = chipRow.scrollWidth - chipRow.clientWidth;
    chipsCut = { start: chipRow.scrollLeft > 4, end: max > 4 && chipRow.scrollLeft < max - 4 };
  }
  onMount(() => {
    readChips();
    const observer = new ResizeObserver(readChips);
    if (chipRow) observer.observe(chipRow);
    return () => observer.disconnect();
  });
  onMount(() => {
    // The section whose top has passed the sticky bars most recently is the one being read.
    const update = () => {
      // Fragment navigation accounts for both the root padding and the heading's scroll margin.
      const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      const line = (chipRow?.getBoundingClientRect().bottom ?? 0) + 1;
      let current = '';
      for (const section of sections) {
        const el = document.getElementById(section.id);
        if (!el) continue;
        const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
        if (el.getBoundingClientRect().top <= Math.max(line, padding + margin + 1)) current = section.id;
      }
      if (current !== inView) {
        inView = current;
        const chip = chipRow?.querySelector<HTMLElement>(`[data-section="${current}"]`);
        if (chip && chipRow) chipRow.scrollTo({ left: chip.offsetLeft - chipRow.clientWidth / 2 + chip.offsetWidth / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  });
  onMount(() => {
    if (window.matchMedia('(max-width: 40rem)').matches) {
      aboutOpen = false;
      notesOpen = location.hash === '#notes';
    }
  });


  /** A field whose whole value is one web address. */
  function fieldUrl(value: string) {
    const trimmed = value.trim();
    return isHttpUrl(trimmed) && !/\s/u.test(trimmed) ? trimmed : undefined;
  }

  function urlHost(url: string) {
    try {
      return new URL(url).host.replace(/^www\./u, '');
    } catch {
      return url;
    }
  }

  function credits(value: number | null | undefined) {
    return value == null ? null : displayValue(value);
  }
</script>

<svelte:head>
  <title>{course.title} · {course.schoolName}｜UniCourse</title>
  <meta name="description" content={`${course.schoolName} ${course.term} ${course.title}（${course.courseCode}）的時間地點、修課人數、歷年開課與同學評價。`} />
</svelte:head>

{#snippet compareReturn()}
  {#if data.compare}
    <a class="back-compare" href={data.compare.href}><span aria-hidden="true">←</span> 回到並排比較<span class="muted">（{data.compare.label}）</span></a>
  {/if}
{/snippet}

<div class="course-page">
  <div class="top-links">
    {@render compareReturn()}
  <nav class="crumbs" aria-label="所在位置">
    <a href="/">查課</a><span aria-hidden="true">/</span><a href={schoolHref(course.school)}>{course.schoolName}</a>
    {#if course.department}<span aria-hidden="true">/</span><a class="dept" href={departmentHref(course.school, course.department)} title={course.department}>{course.department}</a>{/if}
  </nav>
    <SearchReturnLink fallback={{ href: overviewSearchHref({ query: course.title, school: course.school, term: 'all' }), label: `在本校搜尋「${Array.from(course.title).length > 12 ? `${Array.from(course.title).slice(0, 11).join('')}…` : course.title}」` }} />
  </div>

  <header class="head">
    <div class="title">
      <h1>{course.title}</h1>
      {#if titleEn}<p class="en" lang="en" title={titleEn}>{titleEn}</p>{/if}
      <p class="meta">
        {#if course.isDemo}<Badge label="示範" tone="demo" />{/if}
        {#if !course.active}<Badge label="已下架" tone="inactive" />{/if}
        <span class="item mono">{course.term}</span>
        <span class="item mono">{course.courseCode}{#if course.classCode}<span class="nowrap">&nbsp;· 班次&nbsp;{course.classCode}</span>{/if}</span>
        {#if course.language}<span class="item">{course.language}授課</span>{/if}
        {#if course.campus}<span class="item">{course.campus}</span>{/if}
        {#if course.grade}<span class="item">{gradeLabel}</span>{/if}
      </p>
      <!-- The facts students decide on, each on its own labelled line (same order on every screen). -->
      <dl class="key-facts">
        <div><dt>教師</dt><dd class="people">{#each course.instructors as name, index (name)}{#if index > 0}、{/if}<a href={`${instructorHref(course.school, name)}?from=${course.id}${data.compare ? `&${data.compare.query}` : ''}`}>{name}</a>{:else}<span class="muted">校方未公布</span>{/each}</dd></div>
        <div><dt>時間地點</dt><dd>
          {#each slots as slot, index (index)}
            <span class="slot"><span class="when"><ClockText text={slot.time} /></span>{#if slot.location && !room}<span class="room">{slot.location}</span>{/if}</span>
          {:else}
            <span class="slot muted">校方未公布上課時間</span>
          {/each}
          {#if room}<span class="slot shared-room">{room}</span>{/if}
        </dd></div>
        <div><dt>學分</dt><dd>{#if course.credits != null}<span><span class="num">{credits(course.credits)}</span> 學分</span>{:else}<span class="muted">未公布</span>{/if}<span class="sep" aria-hidden="true">・</span>{#if requirementLabel}<span>{requirementLabel}</span>{#if requirementDetail}<a class="detail" href="#requirement-detail" title={`校方原文：「${requirementDetail}」`} aria-label="必選修的校方原文">ⓘ</a>{/if}{:else}<span class="muted">必選修未公布</span>{/if}</dd></div>
      </dl>
      {#if course.notes}<a class="notes-jump" href="#notes" onclick={() => (notesOpen = true)}>查看校方備註&nbsp;↓</a>{/if}
    </div>
    <div class="actions">
      <!-- Saved state, its undo and the way to the list read as one group, wrapping together. -->
      <div class="save-group">
        <ShortlistToggle id={course.id} label={offeringLabel(course)} primary />
        {#if data.shortlist.ids.length}<a class="to-list" href="/shortlist">看候選、比較（<span class="ui-tabular">{data.shortlist.ids.length}</span> 班）<span aria-hidden="true">→</span></a>{/if}
      </div>
      {#if isHttpUrl(course.sourceUrl)}
        <a class="button" href={course.sourceUrl} target="_blank" rel="noopener noreferrer">{sourceLabel}<span aria-hidden="true"> ↗</span><span class="sr-only">（外部網站）</span></a>
      {/if}
      {#if syllabus}
        <a class="button" href={syllabus} target="_blank" rel="noopener noreferrer">課綱<span aria-hidden="true"> ↗</span><span class="sr-only">（外部網站）</span></a>
      {/if}
      <p class="actions-note stored">{data.shortlist.source === 'account' ? '候選清單存在帳號，換裝置登入也看得到' : '候選清單存在這個瀏覽器（未登入）'}</p>
      <p class="actions-note">最近匯入 <time datetime={course.importedAt} title={importedAt(course.importedAt)}>{updated}</time>（臺北時間）{#if isHttpUrl(course.sourceUrl)}；即時名額以校方為準{/if}</p>
    </div>
  </header>

  {#if course.isDemo || !course.active || (!isHttpUrl(course.sourceUrl) && course.sourceUrl) || (course.syllabusUrl && !syllabus)}
    <div class="notices">
      {#if course.isDemo}<p class="notice demo">示範資料，非校方實際開課紀錄。</p>{/if}
      {#if !course.active}
        <p class="notice">已下架：校方最新的課程資料已不再列出這個班次，此頁保留歷史開課資訊。{#if newer}<a href={`/courses/${newer}`}>看最新開課的班次 →</a>{/if}</p>
      {/if}
      {#if !isHttpUrl(course.sourceUrl) && course.sourceUrl}<p class="notice">{sourceLabel}：{course.sourceUrl}</p>{/if}
      {#if course.syllabusUrl && !syllabus}<p class="notice">課綱：{course.syllabusUrl}</p>{/if}
    </div>
  {/if}

  <!-- Four numbers, each with the scope in its label (本班 / 該學期全部班次 / 歷年) and a link down. -->
  <div class="course-stats" role="group" aria-label="課程重點"><dl class="tiles" class:three={!termTotal}>
    <div class="tile seats">
      {#if course.enrolled == null && capacity != null}
        <!-- Only 名額 was published: the tile leads with it instead of a dash. -->
        <dt>本班修課／名額</dt>
        <dd><span class="value">未公布</span><small>/ {displayValue(capacity)} 人</small></dd>
        <dd class="note">校方未公布修課人數</dd>
      {:else}
        <!-- A finished class says so in its label, before the number (not as a footnote under the meter). -->
        <dt>本班修課／名額{#if ratio != null && !latestTerm}<span class="tile-badge past"><span class="mono">{course.term}</span> 歷史班次</span>{/if}</dt>
        {#if course.enrolled != null}
          <dd><span class="value num">{displayValue(course.enrolled)}</span><small>/ {capacity != null ? `${displayValue(capacity)} 人` : '未公布'}</small></dd>
        {:else}
          <dd><span class="value">—</span></dd>
        {/if}
        {#if ratio != null}
          {@const share = Math.round(ratio * 100)}
          <!-- The same status words as every seat figure on the site (seat-figure.svelte). -->
          {@const status = seatStatus(ratio)}
          <!-- Drawn like every list's seat figure: the share of the quota, full when the class is. -->
          <dd class="meter" aria-hidden="true"><span class="fill" class:over={ratio > 1} style:inline-size={`${Math.min(100, 100 * ratio)}%`}></span></dd>
          <!-- The term is in the sentence, so an older term's snapshot is not read as today's seats. -->
          <dd class="note" title={latestTerm ? 'UniCourse 匯入校方資料當時的快照，即時名額以校方為準' : undefined}>{latestTerm ? `${course.term} 修課占名額` : '修課人數占名額'} <span class="ui-tabular">{share}%</span>{#if status}{' '}<span class="status" class:over={status === '超額'}>{status}</span>{/if}</dd>
        {:else}
          <dd class="note">{capacity == null && course.enrolled != null ? '校方未公布名額' : '人數與名額未公布'}</dd>
        {/if}
      {/if}
    </div>
    {#if termTotal}
      <div class="tile link-tile" class:partial={termTotal.partial}>
        <!-- The scope is in the label (how many sections the sum covers); the term goes in the sub-line. -->
        <!-- A partial term is flagged in the label row, so the sum is never read as the whole term. -->
        <dt>同學期 {displayValue(termTotal.offeringCount)} 班合計{#if termTotal.partial}<span class="tile-badge partial" title="這一期的合計不能和其他學期直接比較">只收錄部分</span>{/if}</dt>
        {#if termTotal.enrolled == null && termTotal.capacity != null}
          <dd><span class="value num">{displayValue(termTotal.capacity)}</span><small>名額</small></dd>
        {:else if termTotal.enrolled != null}
          <dd><span class="value num">{displayValue(termTotal.enrolled)}</span><small>/ {termTotal.capacity != null ? `${displayValue(termTotal.capacity)} 人` : '名額未公布'}</small></dd>
        {:else}
          <dd><span class="value">—</span><small>人數未公布</small></dd>
        {/if}
        <dd class="note"><a href="#history"><span class="mono">{termTotal.term}</span>・{#if termTotal.partial && termTotal.usualSections}通常約 {displayValue(termTotal.usualSections)} 班{:else}含本班{/if}&nbsp;↓</a></dd>
      </div>
    {/if}
    <div class="tile" class:link-tile={totals != null}>
      {#if totals?.enrolledTotal != null}
        <dt>{displayValue(totals.terms)} 期累計修課人次</dt>
        <dd><span class="value num">{displayValue(totals.enrolledTotal)}</span><small>人次</small></dd>
        <dd class="note"><a href="#history">{displayValue(totals.offerings)} 班{#if span}・<span class="mono">{history.rows.at(-1)?.term}</span> 起{/if}&nbsp;↓</a></dd>
      {:else if totals?.capacityTotal != null}
        <!-- No published enrolment: the running total is of 名額, said in the label. -->
        <dt>{displayValue(totals.terms)} 期名額合計</dt>
        <dd><span class="value num">{displayValue(totals.capacityTotal)}</span><small>名額</small></dd>
        <dd class="note"><a href="#history">{displayValue(totals.offerings)} 班{#if span}・<span class="mono">{history.rows.at(-1)?.term}</span> 起{/if}&nbsp;↓</a></dd>
      {:else if totals}
        <dt>歷年開課</dt>
        <dd><span class="value num">{displayValue(totals.terms)}</span><small>期</small></dd>
        <dd class="note"><a href="#history">{displayValue(totals.offerings)} 班・未公布人數&nbsp;↓</a></dd>
      {:else}
        <dt>跨學期累計修課人次</dt>
        <dd><span class="value">—</span></dd>
        <dd class="note">暫時無法取得</dd>
      {/if}
    </div>
    <div class="tile" class:link-tile={externalTile || (stats != null && ratingCount > 0 && ratingCount < 3)}>
      {#if externalTile}
        <!-- The total is this course code across every teacher; the line under it says how many name this class's teacher. -->
        <dt>外站討論（{externalLabel}）</dt>
        <dd><span class="value num">{displayValue(externalTotal)}</span><small>篇・各教師合計</small></dd>
        {#if externalMine != null}
          <dd class="note mine-note"><a href={hasTeacherGroup ? '#external-mine' : '#external-reviews'}
            onclick={hasTeacherGroup ? () => externalSection?.jumpToTeacher() : undefined}>{#if externalMine}看本班教師 <b class="num">{displayValue(externalMine)}</b> 篇{:else}本班教師 0 篇{/if}&nbsp;↓</a></dd>
          {#if externalMine < externalTotal}<dd class="note">其他教師或未確認 {displayValue(externalTotal - externalMine)} 篇</dd>{/if}
        {:else}
          <dd class="note"><a href="#external-reviews">看文章與來源&nbsp;↓</a></dd>
        {/if}
      {:else}
        <dt>同學評價</dt>
        {#if stats && ratingCount > 0}
          <!-- The sample size sits with the average, so 4.0 from one person never reads like a consensus. -->
          <dd class:thin={ratingCount < 3}><span class="value num">{averageScore(stats.average)}</span><small class="out-of">/ 5</small><small class="sample" class:sparse={ratingCount < 3}>{ratingCount < 3 ? `僅 ${ratingCount} 則` : `${displayValue(ratingCount)} 則`}</small></dd>
        {:else if stats}
          <dd><span class="value small-value">尚無評價</span></dd>
        {:else}
          <dd><span class="value">—</span></dd>
        {/if}
        {#if !stats}<dd class="note">評價暫時無法取得</dd>
        {:else if ratingCount > 0 && ratingCount < 3}<dd class="note"><a href="#ratings">樣本少，僅供參考&nbsp;↓</a></dd>{/if}
      {/if}
    </div>
  </dl></div>

  <!-- Jump chips in page order. Phones keep them in one sticky, horizontally scrolling row under the site
       header, with the section in view highlighted (the same row on every long page). -->
  <div class="section-rail">
  <nav class="section-links" aria-label="本頁段落" bind:this={chipRow} class:fade-end={chipsCut.end} class:fade-start={chipsCut.start} onscroll={readChips}>
    {#each sections as section (section.id)}
      <a href={`#${section.id}`} data-section={section.id} class:here={inView === section.id} aria-current={inView === section.id ? 'location' : undefined} ><span class="long">{section.label}</span>{#if section.count != null} <span class="num">{displayValue(section.count)}</span>{/if}</a>
    {/each}
  </nav>
  </div>

  <section class="history" aria-labelledby="history">
    <div class="section-head">
      <h2 id="history">這門課的歷年開課</h2>
      <p class="sub">同校同課號 <span class="mono">{course.courseCode}</span> 的每個學期{#if span}（{span}）{/if}；多班次的學期為各班加總。</p>
    </div>
    {#if !history.available}
      <p class="notice">歷年開課暫時無法取得，先列出本學期。</p>
    {/if}
    <CourseHistory bind:expanded={historyExpanded} rows={history.rows} currentId={course.id} compareQuery={data.compare?.query} school={course.school} courseCode={course.courseCode} own={{ enrolled: course.enrolled ?? null, capacity }} />
    {#if history.available && history.rows.length === 1}
      <p class="muted small">目前只收錄到這一期，之後匯入其他學期後會在這裡畫出歷年修課人數。</p>
    {/if}
  </section>

  {#if externalFirst}
    <CourseExternalReviews bind:this={externalSection} school={course.school} courseCode={course.courseCode} title={course.title} instructors={course.instructors} reviews={data.externalReviews} />
  {/if}

  <!-- Site ratings and site threads side by side; indexed posts from other sites get the full width below. -->
  <div class="community" class:combined={communityEmpty}>
    <!-- Ratings belong to the course: its other terms keep the form, another course starts a new one. -->
    {#key courseKey(course.school, course.courseCode)}
      <CommunityRatings compareQuery={data.compare?.query} ratings={data.ratings} user={data.user} {form} courseCode={course.courseCode}
        courseOfferings={history.rows.flatMap((row) => row.offerings.map((offering) => offering.id))}
        firstDiscussionHref={communityEmpty ? discussionHref : undefined} />
    {/key}

    {#if !communityEmpty}
      <section class="forum" aria-labelledby="forum-title">
        <div class="section-head row">
          <div>
            <h2 id="forum-title">站內討論{#if data.posts}（{displayValue(data.posts.total)}）{/if}</h2>
            <p class="sub">UniCourse 論壇裡標記這門課的文章。</p>
          </div>
          <div class="actions">
            <a class="button primary" href={discussionHref}>發表關於這門課的文章</a>
            <a class="button" href={forumList}>在論壇查看</a>
          </div>
        </div>
        {#if !data.posts}
          <EmptyState title="站內討論暫時無法取得" description="課程資料不受影響，請稍後再試。" tone="error" />
        {:else if data.posts.posts.length}
          <div class="cm"><CommunityPostList posts={data.posts.posts} schoolNames={{ [course.school]: course.schoolName }} courseTitles={{ [courseKey(course.school, course.courseCode)]: course.title }} showCourse={false} dense label="這門課的站內討論" /></div>
          {#if data.posts.total > data.posts.posts.length}
            <p class="small"><a href={forumList}>查看全部 {displayValue(data.posts.total)} 篇 →</a></p>
          {/if}
        {:else}
          <EmptyState title="還沒有人討論這門課" description="問問修過的同學作業量、給分或考古題。" />
        {/if}
      </section>
    {/if}
  </div>

  {#if !externalFirst}
    <CourseExternalReviews bind:this={externalSection} school={course.school} courseCode={course.courseCode} title={course.title} instructors={course.instructors} reviews={data.externalReviews} />
  {/if}

  {#if hasAbout}
    <section class="about" aria-labelledby="about-title">
      <h2 id="about-title">課程說明與校方欄位</h2>
      {#if requirementDetail}
        <dl class="extra lead-facts">
          {#if requirementDetail}<div id="requirement-detail"><dt>必選修（校方原文）</dt><dd>「{requirementDetail}」{#if requirementLabel}<span class="muted small">・UniCourse 歸為「{requirementLabel}」</span>{/if}</dd></div>{/if}
        </dl>
      {/if}
      {#if course.description}
        <details open={aboutOpen}>
          <summary><h3 id="description">課程概述</h3></summary>
          <p class="prose">{course.description}</p>
        </details>
      {/if}
      {#if course.notes}
        <details bind:open={notesOpen}>
          <summary id="notes"><h3>校方備註</h3></summary>
          <p class="prose">{course.notes}</p>
        </details>
      {/if}
      {#if extra.length}
        <details open={aboutOpen}>
          <summary><h3 id="extra">其他校方欄位（{extra.length}）</h3></summary>
          <dl class="extra">
            {#each extra as field (field.key)}
              {@const url = fieldUrl(field.value)}
              <!-- A bare URL is a link named after its host (「ceiba.ntu.edu.tw 的頁面 ↗」), never a raw address broken mid-line. -->
              <div><dt>{field.label}</dt><dd>{#if url}<a href={url} target="_blank" rel="noopener noreferrer nofollow">{urlHost(url)} 的頁面<span aria-hidden="true"> ↗</span><span class="sr-only">（外部網站）</span></a>{:else}{field.value}{/if}</dd></div>
            {/each}
          </dl>
        </details>
      {/if}
    </section>
  {/if}

  {@render compareReturn()}
  <p class="source">
    資料來源：{course.schoolName}{course.isDemo ? '（示範資料）' : '課程查詢系統'} · 最近匯入 <time datetime={course.importedAt} title={importedAt(course.importedAt)}>{updated}</time>（臺北時間）
  </p>
</div>

<style>
  .course-page { display: grid; gap: var(--space-6); min-inline-size: 0; color: var(--ink); font-family: var(--font-sans); }
  .course-page > * { min-inline-size: 0; }
  .course-page :is(h1, h2, h3, p) { margin: 0; }
  .course-page :is(h1, h2, h3) { font-weight: 650; line-height: var(--leading-tight); letter-spacing: var(--tracking-heading); text-wrap: balance; }
  .course-page a { color: var(--brand-ink); text-underline-offset: 0.18em; }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
  .num { font-variant-numeric: tabular-nums; }
  .muted { color: var(--muted); }
  .small { font-size: 0.8125rem; }

  .back-compare { justify-self: start; padding-block: calc((var(--target-min) - 1.45em) / 2); font-size: var(--t-sm); font-weight: 500; line-height: 1.45; }
  .back-compare .muted { color: var(--ink-2); font-weight: 500; }
  .top-links { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0 var(--space-4); margin-block-end: calc(-1 * var(--space-5)); }
  /* One line: a long department shortens with 「…」 (full name in its tooltip) instead of wrapping under a stray 「/」. */
  .crumbs { display: flex; flex-wrap: nowrap; gap: 0 var(--space-2); align-items: center; min-inline-size: 0; max-inline-size: 100%; color: var(--muted); font-size: var(--t-base); }
  .crumbs > * { flex: none; }
  .crumbs .dept { flex: 0 1 auto; display: block; min-inline-size: 3em; overflow: hidden; line-height: var(--target-min); white-space: nowrap; text-overflow: ellipsis; }
  /* Padding with an equal negative margin: a 44 px wide target for short crumbs (「查課」) without moving the text. */
  .crumbs a { display: inline-flex; align-items: center; min-block-size: var(--target-min); margin-inline: calc(-1 * var(--space-2)); padding-inline: var(--space-2); color: var(--ink-2); }

  .head { display: grid; gap: var(--space-3); align-items: start; }
  @container page (min-width: 54rem) {
    .head { grid-template-columns: minmax(0, 1fr) minmax(22rem, 36%); gap: var(--space-5); }
    .head .actions { border-inline-start: 1px solid var(--line); padding-inline-start: var(--space-5); }
    .head .save-group { flex-basis: 100%; }
    .head .actions-note { font-size: var(--t-sm); }
    .head .actions .stored { order: 1; }
    .head .actions .button { order: 2; }
    .head .actions-note:not(.stored) { order: 3; }
  }
  .title { display: grid; gap: var(--space-1); min-inline-size: 0; }
  /* Long titles use the full line: balancing left a third of each line empty on phones. */
  h1 { font-size: var(--t-2xl); overflow-wrap: anywhere; text-wrap: pretty !important; }
  /* The English name is secondary: one smaller line (full text in the tooltip and for screen readers). */
  .en { color: var(--ink-2); font-size: var(--t-base); overflow-wrap: anywhere; text-wrap: pretty; }
  .key-facts { display: grid; gap: var(--space-1); margin: var(--space-2) 0 0; font-size: var(--t-md); }
  .key-facts > div { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr); gap: var(--space-3); align-items: baseline; }
  .key-facts dt { color: var(--muted); font-size: var(--t-sm); font-weight: 500; }
  .key-facts dd { margin: 0; color: var(--ink); }
  .key-facts .slot { display: block; }
  .key-facts .shared-room { color: var(--ink-2); }
  .key-facts .room::before { content: '・'; color: var(--muted); }
  .key-facts .sep { color: var(--muted); }
  /* Teacher links: invisible block padding makes a 44 px tall target without changing the line. */
  .key-facts .people a { padding-block: 0.75rem; white-space: nowrap; }
  .key-facts .detail { display: inline-grid; place-items: center; min-inline-size: var(--target-min); min-block-size: var(--target-min); margin-block: -0.875rem; margin-inline: -0.5rem -0.875rem; color: var(--ink-2); font-size: 0.8125rem; text-decoration: none; vertical-align: middle; }
  /* Everything else about the class on one wrapping line: term, code, teachers, credits, 必選修, language. */
  /* Each item carries its dot in the gap before it; the row clips anything left of its edge, so a wrapped
     line never starts with a stray「・」. */
  .meta { margin-block-start: var(--space-1) !important; display: flex; flex-wrap: wrap; gap: 0.125rem 1.5em; align-items: center; color: var(--ink-2); font-size: var(--t-md); overflow-x: clip; }
  .meta .item { position: relative; white-space: nowrap; }
  .meta .item::before { content: '·'; position: absolute; inset-inline-start: -1.5em; inline-size: 1.5em; color: var(--muted); text-align: center; }
  .notes-jump { display: none; }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); justify-content: start; }
  .actions-note { flex-basis: 100%; color: var(--ink-2); font-size: 0.8125rem; text-align: start; }
  .stored { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); }
  .save-group { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); }
  .to-list { display: inline-flex; align-items: center; min-block-size: var(--target-min); color: var(--brand-ink); font-size: var(--t-sm); font-weight: 500; white-space: nowrap; }
  .nowrap { white-space: nowrap; }
  .button { display: inline-flex; align-items: center; justify-content: center; min-block-size: var(--target-min); padding: 0 var(--space-4); border: 1px solid var(--control-line); border-radius: var(--radius-control); background: var(--panel-raised); color: var(--ink) !important; font-size: var(--t-base); font-weight: 500; text-decoration: none; white-space: nowrap; touch-action: manipulation; }
  .button:hover { background: var(--hover-row); }
  .button.primary { font-weight: 650; border-color: var(--brand); background: var(--brand); color: var(--on-brand) !important; }
  .button.primary:hover { border-color: var(--brand-ink); background: var(--brand-ink); }
  .course-page :focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }

  .notices { display: grid; gap: var(--space-2); margin-block-start: calc(-1 * var(--space-3)); }
  .notice { padding: var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--panel); color: var(--ink-2); font-size: var(--t-base); overflow-wrap: anywhere; }
  .notice.demo { border-color: color-mix(in srgb, var(--warn) 40%, var(--line)); background: var(--warn-wash); color: var(--ink); }
  .notice a { margin-inline-start: var(--space-2); font-weight: 500; }

  .course-stats { container-type: inline-size; }
  .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-3); margin: 0; }
  .tiles.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .tile { display: grid; align-content: start; gap: var(--space-1); min-inline-size: 0; padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--panel); }
  .tile dt { color: var(--ink-2); font-size: var(--t-base); font-weight: 500; }
  .tile dd { display: flex; flex-wrap: wrap; gap: 0 var(--space-1); align-items: baseline; margin: 0; min-inline-size: 0; }
  .tile .value { font-size: var(--t-3xl); font-weight: 600; line-height: var(--leading-tight); overflow-wrap: anywhere; }
  .tile small { color: var(--ink-2); font-size: 0.8125rem; font-weight: 500; }
  /* A tile whose note links down the page is one target: the whole tile is the link, with hover and focus. */
  .tile.link-tile { position: relative; }
  .tile.link-tile .note a::after { content: ''; position: absolute; inset: 0; border-radius: inherit; }
  .tile.link-tile:hover { border-color: color-mix(in srgb, var(--brand) 55%, var(--line)); background: var(--hover-row); }
  .tile.link-tile:hover .note a { color: var(--brand-ink); text-decoration: underline; }
  .tile.link-tile:has(.note a:focus-visible) { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .tile.link-tile .note a:focus-visible { outline: none; }
  .tile .note a { font-weight: 500; }
  .tile .mine-note b { color: var(--ink); font-weight: 700; }
  .tile .note { color: var(--ink-2); font-size: 0.8125rem; text-wrap: pretty; }
  .tile .note a { color: var(--ink-2); text-decoration: none; }
  .tile .value.small-value { font-size: var(--t-xl); }
  .tile .thin .value { font-size: var(--t-2xl); }
  .tile.partial .value { color: var(--ink-2); }
  .tile .note a:hover { color: var(--brand-ink); text-decoration: underline; }
  .tile .sample { margin-inline-start: var(--space-1); color: var(--ink-2); font-weight: 600; white-space: nowrap; }
  .tile .sample.sparse { padding: 0 6px; border-radius: var(--radius-pill); background: var(--warn-wash); color: var(--ink); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--warn) 40%, transparent); }
  .nowrap { white-space: nowrap; }
  /* A small tag at the end of a tile label: a finished class (neutral) or a partial term (warn). */
  .tile dt { display: flex; flex-wrap: wrap; gap: 2px var(--space-2); align-items: center; }
  .tile-badge { padding: 0 6px; border-radius: var(--radius-pill); font-size: 0.8125rem; font-weight: 650; line-height: 1.5; white-space: nowrap; }
  .tile-badge.past { background: var(--chip); color: var(--ink-2); }
  /* Partial coverage is a data note, not a warning: a grey outlined chip (amber stays for thin rating samples). */
  .tile-badge.partial { background: var(--chip); color: var(--ink-2); box-shadow: inset 0 0 0 1px var(--control-line); }
  .lead-facts { padding-block: var(--space-2) var(--space-4); }
  /* Same marks as seat-figure.svelte (fill, status chip), at tile size. */
  .meter { position: relative; display: block !important; block-size: 6px; margin-block: var(--space-2) 0 !important; border-radius: 3px; background: color-mix(in srgb, var(--axis, var(--line)) 55%, transparent); }
  .meter .fill { position: absolute; inset-block: 0; inset-inline-start: 0; border-radius: 3px; background: var(--brand); }
  .meter .fill.over { background: var(--warn); }
  .seats .status { padding-inline: 0.35rem; border-radius: var(--radius-pill); background: var(--warn-wash); color: var(--ink); font-size: var(--t-xs); font-weight: 650; white-space: nowrap; }
  .seats .status.over { background: color-mix(in srgb, var(--down) 14%, transparent); }


  .history, .forum { display: grid; gap: var(--space-3); align-content: start; min-inline-size: 0; }
  .section-head { display: grid; gap: var(--space-1); }
  .section-head h2 { font-size: var(--t-xl); }
  .section-head.row { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-4); align-items: end; justify-content: space-between; }
  .sub { color: var(--muted); font-size: var(--t-base); overflow-wrap: anywhere; }
  /* An explicit size, so the code in the sentence never drops under 13 px. */
  .sub .mono { font-size: max(0.92em, 0.8125rem); }

  .section-rail { display: contents; }
  .section-links { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); align-items: center; margin-block: calc(-1 * var(--space-3)); font-size: var(--t-base); }
  .section-links a { display: inline-flex; gap: 0.3em; align-items: center; min-block-size: var(--target-min); font-weight: 500; }
  .section-links .num { color: var(--ink-2); font-weight: 500; }
  .section-links a.here { text-decoration-thickness: 2px; }
  .course-page :is(#history, #forum-title, #about-title, #notes), .course-page :global(:is(#ratings, #external-reviews, #external-mine)) { scroll-margin-block-start: 7.5rem; }
  .community { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-6); align-items: start; }
  .community.combined { grid-template-columns: minmax(0, 1fr); }

  .about { display: grid; gap: var(--space-2); }
  .about details > p { max-inline-size: 52rem; }
  .about h2 { margin-block-end: var(--space-1) !important; font-size: var(--t-xl); }
  .about details { border-block-start: 1px solid var(--line); }
  .about summary { display: flex; align-items: center; justify-content: space-between; min-block-size: var(--target-min); list-style: none; cursor: pointer; }
  .about summary::-webkit-details-marker { display: none; }
  .about summary::after { content: '▾'; color: var(--muted); }
  .about details[open] summary::after { content: '▴'; }
  .about h3 { font-size: var(--t-lg); }
  .prose { padding-block-end: var(--space-4); color: var(--ink-2); font-size: var(--t-md); line-height: var(--leading-prose); white-space: pre-line; overflow-wrap: anywhere; }
  .extra { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); gap: var(--space-3) var(--space-6); margin: 0; padding-block-end: var(--space-4); font-size: var(--t-base); }
  .extra div { min-inline-size: 0; }
  .extra dt { color: var(--ink-2); font-size: 0.8125rem; }
  .extra dd { margin: 0; overflow-wrap: anywhere; }
  .extra dd a { padding-block: 0.75rem; }
  .source { padding-block-start: var(--space-3); border-block-start: 1px solid var(--line); color: var(--ink-2); font-size: var(--t-base); }

  @media (max-width: 64rem) {
    .tiles, .tiles.three { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .tiles.three .tile:last-child { grid-column: 1 / -1; }
    .actions { justify-content: start; }
    .community { grid-template-columns: minmax(0, 1fr); }
  }
  @container (width < 19rem) {
    .tiles, .tiles.three { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 40rem) {
    .course-page { gap: var(--space-5); }
    .top-links { margin-block-end: calc(-1 * var(--space-4)); }
    .save-group { flex: 1 1 100%; }
    .save-group :global(.shortlist-toggle:has(button:not(.on))) { flex: 1 1 100%; }
    /* Full width only while it adds; once saved, 「移出候選」 is a normal-size secondary button. */
    .actions :global(.shortlist-toggle button:not(.on)) { inline-size: 100%; }
    .actions .button { flex: 1 1 auto; }
    .actions-note { text-align: start; }
    .notes-jump { display: inline-flex; align-items: center; min-block-size: var(--target-min); margin-block: -0.625rem; font-size: var(--t-base); font-weight: 500; }
    .tiles { gap: var(--space-2); }
    .tile { padding: var(--space-3); }
    .tile .value { font-size: var(--t-2xl); }
    /* Jump chips: one sticky row under the site header (two rows of 44 px plus its border), scrolling
       sideways; the section in view is filled. Long phone pages share this look. */
    .section-rail { display: block; min-width: 0; position: sticky; inset-block-start: var(--shell-height); z-index: 5; margin-block-end: calc(-1 * var(--space-2)); margin-inline: calc(-1 * clamp(1rem, 3vw, 2.5rem)); background: var(--bg); }
    .section-links { position: relative; display: flex; flex-wrap: nowrap; gap: var(--space-2); margin: 0; padding: var(--space-1) clamp(1rem, 3vw, 2.5rem); overflow-x: auto; scrollbar-width: none; background: var(--bg); border-block-end: 1px solid var(--line); }
    .section-links::-webkit-scrollbar { display: none; }
    /* Full labels, as on desktop; a fade marks the side that still scrolls. */
    :global(html[data-large-text]) .section-rail { position: static; }
    .section-links.fade-end { mask-image: linear-gradient(to right, #000 calc(100% - 2.5rem), transparent); }
    .section-links.fade-start { mask-image: linear-gradient(to right, transparent, #000 2.5rem); }
    .section-links.fade-start.fade-end { mask-image: linear-gradient(to right, transparent, #000 2.5rem, #000 calc(100% - 2.5rem), transparent); }
    .section-links a { flex: none; padding-inline: var(--space-3); border: 1px solid var(--control-line); border-radius: var(--radius-pill); background: var(--panel-raised); color: var(--ink-2); text-decoration: none; white-space: nowrap; }
    .section-links a.here { border-color: var(--brand); background: var(--brand); color: var(--on-brand); }
    .section-links a.here .num { color: var(--on-brand); }
    .course-page :is(#history, #forum-title, #about-title, #notes), .course-page :global(:is(#ratings, #external-reviews, #external-mine)) { scroll-margin-block-start: 10rem; }
    .forum .section-head .sub { display: none; }
  }
  @container page (max-width: 18rem) {
    .crumbs { flex-wrap: wrap; }
  }
</style>
