# r6 → r7 Opus comparison (f4f90de → dfd49c2)

Same judge family (claude-opus-5-5 high), same rubric and 18 states. Mean 7.657 → 7.519 (−0.138).

## Per-state change (r7 − r6; task / hierarchy / density / interaction / consistency / a11y)

| state | Δ dims | r6 | r7 |
|---|---|---|---|
| search-error | −4 0 −1 −2 −2 −1 | 7.67 | 6.00 |
| shortlist-error | −4 0 −2 −2 −2 0 | 7.50 | 5.83 |
| course-signed-in | −1 0 +1 −1 −1 −1 | 8.17 | 7.67 |
| search-paged | 0 0 −1 0 −1 0 | 7.83 | 7.50 |
| search-loading | 0 0 −1 0 −1 0 | 7.83 | 7.50 |
| search-large-text | 0 0 0 0 −1 0 | 7.17 | 7.00 |
| compare-large-text | 0 0 0 0 −1 0 | 7.17 | 7.00 |
| search-filtered | 0 −1 0 0 0 +1 | 7.50 | 7.50 |
| search / shortlist-empty | no net change | | |
| search-empty, search-invalid, course, course-long, instructor, compare, compare-signed-in | +1 or +2 total | | |
| shortlist | +1 +1 +1 0 0 0 | 7.00 | 7.50 |

Dimension means r6 → r7: task 8.00→7.56, hierarchy 7.72→7.72, density 7.00→7.22, interaction 8.28→8.00,
consistency 7.33→7.00, a11y 7.61→7.61.

## Classification

**Regressions caused by r7 code (fix first):**

1. *Offline copy double-decode* (search-error, shortlist-error). `offline-list.svelte` fed already-formatted
   lines into `scheduleText`; `schedule.ts` decoded them again, so room R312 became 「週四 第 3、1、2 節」, the room
   vanished, and `isDemo: false` dropped the 示範 badge. These two states alone cost −3.34 state-points, i.e.
   −0.185 of the mean — more than the whole −0.138 drop. With them back at r6 level the r7 mean would be ≈ 7.70.
2. *Enrolment drawn two ways* (course, course-signed-in). Lists now share SeatFigure (purple bar, quota tick,
   yellow word chip) but the course page stat card kept its own orange bar without a tick and 「已選」 wording.
   The unified component made this mismatch newly visible; course-signed-in −0.5.
3. *Phone pinned bar / desktop position* (search-paged). Static phone header left the scale legend taking half
   of the only pinned bar; desktop sticky row became the column header and lost the page indicator. −0.33.
4. *Pending results inert* (search-loading): stale rows greyscaled and non-interactive; 加入 at 0.55 opacity. −0.33.
5. *Large text* (search-large-text, compare-large-text): the label column keeps ~⅓ width so values break
   mid-phrase; compare body rows lost the floating legend with no short name beside the letter. −0.17 each.

**Judge variance (no relevant code change, ±1 on one dimension):** search-filtered (−1 hierarchy, +1 a11y),
shortlist-empty (+1 density, −1 consistency), search-empty, search-invalid, course, course-long, compare,
compare-signed-in (+1 each, unchanged markup apart from shared components).

**Real gains from r7:** shortlist (+0.5: clash tags, aligned summary), instructor (+0.33: one list, auto-apply),
compare (+0.33: 全部相同 folding).

## r8 order

1. Offline copy: pass formatted lines through, keep 示範; e2e regression with a letter+digit room code.
2. Course page seat card uses SeatFigure (tick, same words and colour as lists).
3. Search: desktop sticky row carries page position; phone pinned bar drops the legend mid-list;
   pending results stay readable and clickable.
4. Large text: stack label above value; compare rows show short name beside the letter.
5. Then the remaining polish items (repetition: 教師 on own page, 「A、B 同一門課」×4, filters stated three
   times; wording drift 班/班次, 外站討論; percentage on every seat row).
