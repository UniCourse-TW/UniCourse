# Scope and deliberate trade-offs

Facts about what this flow (search → narrow → read → shortlist → compare → back to search → revisit) does
not do, and the choices that were made on purpose, with the reason for each. Behaviour can be checked in
the Svelte source (`apps/web/src`) and the Rust comparison (`crates/catalog/src/compare.rs`).

## Out of scope

- **No scheduling or timetable engine.** UniCourse does not build timetables or resolve conflicts. The
  only clash check is in the Rust comparison: two saved sections of the **same school and term** that meet
  in the same period are reported (「不能同時修」). The shortlist shows that same result; nothing is
  computed in the browser.
- **No cross-school 「同時段」.** Period numbers (第 3 節) are defined by each school and map to different
  clock times, so equal period numbers at two schools are never tagged as the same time. The comparison says
  so in its time row when the candidates come from different schools.
- **No i18n.** The interface is Traditional Chinese (Taiwan) only. English course names are shown where the
  school publishes them, as secondary text.
- **No account self-service** (password reset, deletion) in this flow.

## Deliberate trade-offs

- **Reading needs no sign-in.** Search, course, instructor, shortlist and comparison all work signed out.
  Signed out, the shortlist lives in this browser (an HttpOnly cookie). Signed in, it is stored in the
  account and follows the user to other devices.
- **A browser list is never merged into an account silently.** After signing in, the shortlist offers
  「把 N 班存到帳號」 or clearing the browser list. When an import would pass the 50-section account limit,
  the sections that did not fit stay in the browser.
- **The comparison is capped at 4 sections.** Four columns are the most that stay readable side by side on
  a desktop and as lettered rows on a phone. Without JavaScript, any boxes can be ticked; the comparison
  keeps the first four and says so.
- **Removals offer undo instead of a confirmation dialog.** 「已移出候選」 comes with 「復原」. Dropping a
  column from a comparison changes only that view: the section stays in the shortlist, and 「復原」 restores
  the view.
- **During a catalog outage**, pages use the summaries this browser kept from earlier visits. These have
  no course-page links, seat counts or history, because those need the database, and each list says so.
  Searching within the kept sections, adding to the shortlist, removing from a browser list, and a
  side-by-side table of teachers and times still work.
- **Phone header scrolls away.** On phones the site header is not pinned. Only the page's own bar (search
  scale key, comparison legend, shortlist compare bar) may stay at the top, so at most one bar covers
  content. At large text sizes those bars unpin too. Tablets and desktops keep a sticky header.
- **Seat numbers are import-time snapshots.** Every seat figure is 「修課 / 名額」 from the last import (the
  time is shown on the course page). Words such as 接近額滿／額滿／超額 describe that snapshot; the schools'
  own pages hold the live numbers.
- **Synthetic data in screenshots.** All screenshots use synthetic fixtures marked 「示範」; no production
  data is shown.
