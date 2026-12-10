# Task walk-through evidence — round 8

Scope, out-of-scope items and deliberate trade-offs (with reasons) are listed in
`docs/ui-climb/u12/scope-and-tradeoffs.md`.

Structure at this commit (what a static screenshot may not make obvious):

- Every list of sections — search results (phone and desktop), the shortlist, the instructor page and the outage
  copy — renders the same section summary component: title, then 學校・學期・班次・課號, then the four decision
  facts in a fixed order (教師 · 時間地點 · 學分／必選修 · 修課／名額). Wide containers lay the facts out in one
  aligned row (search adds a sticky column-header row with the sort links); narrow ones stack label/value pairs.
- Enrolment is one component everywhere: 「修課 / 名額 人」, 「未公布」 for a missing number, 接近額滿 (≥ 90 %) /
  額滿 / 超額 words, and a bar with a quota tick.
- Phones: the site header scrolls away with the page, so at most one page-level bar is pinned; at large text no
  page bar is pinned.
- The shortlist tags same-school, same-term time clashes from the server's comparison (none occur in the
  screenshot fixtures); the comparison folds rows identical for every column into one 「全部相同」 line per group.
- Instructor page filters apply on change on every viewport (a submit button exists only without JavaScript).
- Outage copies (search-error, shortlist-error) show the time-and-room lines exactly as the browser saved them,
  with the 示範 badge kept. `apps/web/tests/offline.spec.ts` runs both outage pages against a server whose
  catalog API is unreachable, with saved sections whose rooms start with a weekday letter and digits (R312, M12,
  F203), and asserts the rooms are intact, no invented 週四 slot appears, and the rows agree with the
  side-by-side table.
- On the instructor's own page the teacher is not repeated in each row (co-teachers are named in the meta line),
  grouped rows are titled by term and 班次, and only the newest term offers 加入.


Scripted Playwright runs (phone profile, Pixel 7) against synthetic fixtures (`just seed`); all pass at
this commit. Full suite: 44 passed, three consecutive runs (`apps/web/tests`, includes the pre-existing search/course/community
suites). The shortlist-specific runs (`apps/web/tests/shortlist.spec.ts`) assert:

1. **Save from search, compare, return** — search 「線性」, add the 115-1 and 114-2 sections from the
   phone cards: each button turns into 「已加入」, the page stays on the search URL, a live-region toast
   says 「已加入候選（共 2 班）」 with a link to the shortlist, the header badge reads
   「候選清單：2 班（存在這個瀏覽器）」. Open the 114-2 result → course page shows it as saved → its
   「← 回到搜尋結果：「線性」…」 link returns to the identical search URL, keyboard focus is back on the
   result link that was opened and that card is highlighted. Shortlist page lists both, labelled as stored
   in this browser, both pre-ticked; 「比較」 opens the comparison with column A = newer term and a note
   「B（114-2 01） 是較舊學期的班次…」.
2. **Remove and undo; small/invalid comparisons; empty** — removing from the shortlist shows
   「已移出候選」 with 「復原」, which puts it back. Comparing one section explains that two are needed;
   unknown IDs say the sections were not found; the empty shortlist offers 「去查課」.
3. **Account list** — signed in, adding from a course page saves to the account
   (「已存到帳號 @user」). A pre-sign-in browser list is *not* merged silently: the shortlist offers
   「把 1 班存到帳號」 or clearing it; merging shows 「已把 1 班存到帳號」. A second browser with the same
   session sees both sections.
4. **Without JavaScript** — the add button is a plain form post that returns to the same search. With five
   saved sections of one term (four pre-ticked), every checkbox stays enabled; ticking all five and pressing
   「比較所選」 opens the comparison with four columns and the note 「一次最多比較 4 班，只顯示前 4 班。」
   (the 4-班 cap and 2-班 minimum are enforced in the browser only once JavaScript runs).

Also asserted at this commit (`shortlist.spec.ts`):

5. **Two tabs at once** — one tab adds a section while another removes one from the same browser list; both
   changes are kept (actions share a Web Lock across tabs).
6. **Instructor and back** (the header keeps 查課 lit when the instructor page is reached from a course; every
   listed section there has the same compact 「加入」 toggle as search) — the course page's teacher link opens the instructor page with
   「回到 線性代數（115-1 班次 01）」, rendered by the server (it survives a reload) and leading back to the section.
7. **Undo a dropped column** — 「不比這班」 on a three-way comparison shows 「已從這次比較拿掉 A，它仍在候選清單」
   with 「復原」, which restores the three columns.
8. **Comparison 「相同」 tags** — two schools' sections with no published teacher are not marked 「全部相同」.

Import into a full account (data safety): `scripts/shortlist-import-proof.mjs` posts the real import action
against the 50-section limit on a throwaway database of synthetic offerings; see `import-proof-before.txt`
(3 failures) and `import-proof-after.txt` (all pass).

Reading position: on the search page the app stores query, page, scroll offset and the opened result in
`sessionStorage` before navigating; the back link (course and comparison pages) restores scroll and
focus. Browser Back uses SvelteKit's own scroll restoration.

Non-blocking speed/sign-in check: the shortlist toggle re-runs only the layout's shortlist load
(`depends('app:shortlist')`); search results are not refetched, and no page requires sign-in to read.

Behaviour that a static screenshot cannot show (see the Svelte source to verify):

- Shortlist actions run one at a time on the client (`shortlist-ui.svelte.ts`), so quick taps on several
  rows never lose a change in the browser list; the toast count comes from the server's answer.
- Removing a row on `/shortlist` moves keyboard focus to the next row's title (or the page heading).
- A toast with 「復原」 stays until it is closed or the page changes; plain confirmations fade after 8 s
  unless hovered or focused. Errors stay until closed.
- Course page without a saved search offers 「在〈學校〉搜尋「課名」」 instead of the back link.

- Outage states (`search-error`, `shortlist-error`) keep working from the copy this browser saved earlier:
  the search page can look through every section this browser has seen (up to 300, matched on title, code,
  teacher and school) and add one to the shortlist (the server accepts an ID it cannot verify only while the
  catalog itself is unreachable); the shortlist can tick 2–4 kept summaries for a side-by-side table of
  teachers and times, and remove sections from a browser-stored list. Seat counts and history are marked as
  waiting for the database. The search form stays at the top in every state.
- These outage states are captured in a browser that used the site before: the
  screenshot script first opens the same page on the healthy server and carries the app's own localStorage copy
  over, so the kept summaries shown are what that browser would really have.
- Picked comparison boxes are kept in this tab's sessionStorage, so returning from a comparison keeps them.
- Comparing sections of different schools, the time row says 「各校節次的鐘點不同，跨校不標同時段」: period numbers
  are per school, so equal numbers at two schools are deliberately not tagged as the same time (overlaps are
  checked, in the Rust comparison, only within one school and term).
- On a phone the comparison's 「比較前先看」 notes fold into one line unless a note changes the decision
  (時段衝突 or 已下架); on wider screens they stay open.
- On the comparison, each history sparkline has a 「逐期數值」 disclosure listing every term's value.

Test stability: the intermittent `community.spec.ts:35` timeout was traced from failing runs to two test
races (a late-hydrating 404 page closing the account menu; a visibility check that ran before a client-side
navigation had rendered). Both steps now wait for the real condition; 12 consecutive full local runs passed
afterwards. This concerns the test, not the shortlist feature.
