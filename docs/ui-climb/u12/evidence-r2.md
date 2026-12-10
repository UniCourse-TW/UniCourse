# Task walk-through evidence — round 2

Scripted Playwright runs (phone profile, Pixel 7) against synthetic fixtures (`just seed`); all pass at
this commit. Full suite: 39 passed (`apps/web/tests`, includes the pre-existing search/course/community
suites). The shortlist-specific runs (`apps/web/tests/shortlist.spec.ts`) assert:

1. **Save from search, compare, return** — search 「線性」, add the 115-1 and 114-2 sections from the
   phone cards: each button turns into 「已加入」, the page stays on the search URL, a live-region toast
   says 「已加入候選（共 2 班）」 with a link to the shortlist, the header badge reads
   「候選清單：2 班（存在這個瀏覽器）」. Open the 114-2 result → course page shows it as saved → its
   「← 回到搜尋結果：「線性」…」 link returns to the identical search URL, keyboard focus is back on the
   result link that was opened and that card is highlighted. Shortlist page lists both, labelled as stored
   in this browser, both pre-ticked; 「比較」 opens the comparison with column A = newer term and a note
   「B 是較舊學期的班次…」.
2. **Remove and undo; small/invalid comparisons; empty** — removing from the shortlist shows
   「已移出候選」 with 「復原」, which puts it back. Comparing one section explains that two are needed;
   unknown IDs say the sections were not found; the empty shortlist offers 「去查課」.
3. **Account list** — signed in, adding from a course page saves to the account
   (「已存到帳號 @user」). A pre-sign-in browser list is *not* merged silently: the shortlist offers
   「把 1 班存到帳號」 or clearing it; merging shows 「已把 1 班存到帳號」. A second browser with the same
   session sees both sections.
4. **Without JavaScript** — the add button is a plain form post that returns to the same search.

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

Note: under high host load one pre-existing community test (`community.spec.ts:35`, forum/profile flow) timed
out in 3 of 8 full runs on this machine; it passes alone and in the other runs. It does not touch the shortlist.
