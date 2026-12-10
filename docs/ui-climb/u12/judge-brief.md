# UniCourse course-finding flow — independent UX review brief

You are an independent UX/UI reviewer. Score what you see; do not edit code, commit, push, comment on
GitHub, or watch pull requests. Write only the one JSON file named below. Judge independently: do not
open `docs/ui-climb/scores/` or any other reviewer's output.

## Product and fixed task

UniCourse (Taiwanese universities, Traditional Chinese UI) lets students find courses across schools.
A **course** is a course code at a school (all terms); an **offering / 班次** is one section in one term.
The fixed task every screen serves:

1. search for a course → 2. narrow to a school / term → 3. read the course and its instructor →
4. add sections to the shortlist (候選清單) → 5. compare a few candidates side by side →
6. go back to the search with its terms, page and reading position kept → 7. come back to the
shortlist later (signed out: kept in this browser and labelled as such; signed in: saved to the account).

Searching and reading must never require sign-in.

## Evidence (all on this machine, read-only)

- Code at commit `{SHA}` (branch `ux/course-shortlist-compare-climb-dec10`), checkout at
  `{REPO}`. Data in every screenshot is synthetic (marked 示範).
- Screenshots: `{SHOTS}/*.png`, named `<state>-<phone|desktop>-<light|dark>.png`; `shots.json` lists
  HTTP status and horizontal overflow per shot. Phone = 390 px wide (Pixel-class), desktop = 1280 px.
  Shots are full-page except `search-paged` (scrolled to a reading position, sticky header visible).
- Task walk-through evidence: `{EVIDENCE}` (scripted browser runs of the task with what they assert).
- You may read the Svelte source (`apps/web/src`) to check semantics, focus handling, live regions and
  no-JavaScript behaviour that a static picture cannot show. Judge the product, not the code style.

## States to score (each state = all of its viewport/theme variants)

| state | what it is |
|---|---|
| search | query results, phone cards / desktop table, shortlist toggle per section |
| search-filtered | same query narrowed to one school and one term |
| search-paged | page 2 of many, scrolled down: sticky key + jump-to-pagination |
| search-empty | a query with no results |
| search-invalid | an invalid filter in the URL |
| search-loading | results pending (navigation in flight) |
| search-large-text | 150 % root font size |
| search-error | the catalog API is down |
| course | one offering's page (course, terms, instructor links, add to shortlist, back-to-search link) |
| course-long | a very long title, five instructors, long rooms |
| course-signed-in | course page while signed in, already in the shortlist |
| instructor | an instructor page reached from the course |
| shortlist-empty | the shortlist with nothing saved |
| shortlist | several saved sections, signed out (browser list) |
| shortlist-error | the shortlist while the API is down |
| compare | four candidates side by side, signed out |
| compare-signed-in | the same, signed in (account list) |
| compare-large-text | comparison at 150 % root font size (phone) |

## Rubric (fixed; 0–10 per dimension, equal weight)

- **task** — Task completion: can a student finish the relevant step of the fixed task from this state
  without guessing? Are the next action and the way back obvious? Blocking issues cap this at 4.
- **hierarchy** — Information hierarchy: the most decision-relevant facts come first; grouping and
  headings match how students decide; secondary data does not compete.
- **density** — Readability and information density: scannable, no wasted space and no cramming;
  numbers and units are clear; long content degrades gracefully.
- **interaction** — Interaction and error recovery: feedback after actions, undo, empty/loading/error
  states that explain what happened and how to continue, nothing lost on failure.
- **consistency** — Cross-screen consistency: phone vs desktop and light vs dark tell the same story with
  the same terms, components and order; no feature exists on one viewport only without reason.
- **a11y** — Accessibility: contrast in both themes, target sizes on phone, text scaling, semantics,
  focus order/return, names of controls, not relying on colour alone.

Use the full scale honestly: 10 = nothing a demanding expert would change; 8 = solid with clear,
fixable issues; 6 = usable with friction; ≤ 4 = a step of the task is blocked or misleading.
Every score below 10 must be backed by at least one concrete issue in `issues`.

## Output

Write `{OUT}` as JSON (no prose outside it):

```json
{
  "judge": "{JUDGE}",
  "sha": "{SHA}",
  "states": [
    {
      "id": "search",
      "scores": { "task": 0, "hierarchy": 0, "density": 0, "interaction": 0, "consistency": 0, "a11y": 0 },
      "issues": ["most important first; concrete, fixable, naming element + viewport/theme"],
      "keep": ["what works and must not regress"]
    }
  ],
  "blocking": ["anything that stops the fixed task, or []"],
  "overall_comment": "two to five sentences"
}
```

Score all 18 states. Look at every screenshot (both themes, both viewports) before scoring a state.
Reply at the end with only the path you wrote.
