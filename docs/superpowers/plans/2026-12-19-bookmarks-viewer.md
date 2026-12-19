# Bookmarks Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static page where someone drops their `bookmarks.json` and browses it with filtering, grouping and sorting, published as a Claude artifact.

**Architecture:** Pure functions in `viewer/logic.js` (no DOM, unit-tested with `node:test`) feed a thin DOM layer in `viewer/app.js`. The page is plain classic scripts, so it also works from disk or GitHub Pages. The DOM layer is verified in real Chromium against a synthetic export.

**Tech Stack:** Plain HTML/CSS/JavaScript (no build, no libraries), `node:test`, Playwright (pre-installed; dev check only, never in `npm test`).

**Spec:** `docs/superpowers/specs/2026-12-19-bookmarks-viewer-design.md`

## Global Constraints

- No build step, no minifying, no libraries. Classic `<script>` tags, not ES modules.
- `logic.js` defines `globalThis.BookmarkLogic`; tests load it with `vm.runInThisContext`.
- Dates are shown, grouped and range-filtered in UTC.
- All file content reaches the page via `textContent`, never markup. Links only for URLs starting `https://`, opened with `target="_blank" rel="noopener noreferrer"`. The page makes no network requests of its own.
- Tweet ids stay strings. `schemaVersion` above 1 warns and still loads.
- The list renders in batches of 100; rows use `content-visibility: auto`.
- Page has a `<title>` and a `<meta name="claude:search">` (2-4 sentences, under 600 characters); styling follows the artifact design rules (color tokens in `:root`, light and dark, visible focus, wraps at 400px).
- `npm test` must not need a browser. Commit by path; push to `main`, no pull request. Commit messages end with `Co-Authored-By: Claude <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01TiQzhSQK33Rn2aSQenTgt9`.

## Review Focus

1. A bookmark with almost no fields (`{ id, fullText, tweetBy: { userName } }`): must load, render, sort last, never throw. (Tasks 2, 4)
2. Search text with regex characters (`c++`, `(`), accents (`cafe` vs `Café`), or only whitespace: matches literally; whitespace-only means no filter. (Task 3)
3. Post text containing `<img src=x onerror=...>` or `javascript:` links: shown as plain text, never executed or linked. (Tasks 5, 6)
4. 5,000 bookmarks with very long posts: load and typing stay responsive. (Task 10)
5. Not-an-export files, `bookmarks` not an array, empty export, partial export (`complete: false`): plain message or banner, no blank page. (Tasks 2, 6)

## File Structure

- `viewer/index.html`, `viewer/styles.css`: shell and styling.
- `viewer/logic.js`: loading, filtering, facets, sorting, grouping, text helpers (pure).
- `viewer/example-data.js`: `globalThis.BookmarkExample`, about a dozen invented bookmarks in export format, flagged as example.
- `viewer/store.js`: `globalThis.BookmarkStore`, IndexedDB convenience.
- `viewer/app.js`: state, events, rendering.
- `test-helpers/load-logic.js`, `test-helpers/synthetic-export.js`: test support.
- `test/viewer-*.test.js`: logic tests. `scripts/check-viewer.mjs`: browser check.

### Task 1: Sharing test page (not in the repo)

**Files:** a scratch page under the session scratchpad only.

- [ ] **Step 1:** Write a minimal page titled "Sharing test" that says "If you can read this, the link works for you." Include the `claude:search` meta.
- [ ] **Step 2:** Publish it with `publish_files` (private) and give the owner the link. Ask them to share it and open it logged out or in a private window.
- [ ] **Step 3:** Record their answer. If non-Claude users cannot open it, say so and offer GitHub Pages; the build continues either way.

### Task 2: Loading and derived fields

**Files:** Create `viewer/logic.js`, `test-helpers/load-logic.js`, `test-helpers/synthetic-export.js`, `test/viewer-load.test.js`.

**Interfaces:**
- Produces: `loadLogic(): BookmarkLogic` (test-helpers; loads `viewer/logic.js` once with `vm.runInThisContext`). `makeExport({ count: number, seed?: number }): Export`, deterministic, with long posts, reposts, quotes, replies, photo/video/GIF media, several languages and folders, some bookmarks missing optional fields, and text containing `<img src=x onerror=alert(1)>` and `javascript:alert(1)`.
- `BookmarkLogic.normalize(text: string): string` lowercases, strips accents (NFD), collapses whitespace, trims.
- `BookmarkLogic.loadExport(parsed: unknown): { ok: true, data: Dataset } | { ok: false, message: string }`.
- `Dataset = { meta: { schemaVersion, complete, exportedAt, errors: Array<{stage,message,status?}>, warnings: string[] }, folders: Array<{id,name,bookmarkCount}>, items: Item[] }`.
- `Item` is the bookmark object plus `x = { post, text, search, ts, month, domain, kinds, media, hasLinks, lang, handle, authorName, folderIds }`. `post` is `retweetedTweet` when present, else the bookmark itself; text, author, language, media, links, counts and date all come from `post`. `kinds` is any of `'post'|'reply'|'quote'|'repost'`; `media` any of `'photo'|'video'|'gif'`; `month` is `'YYYY-MM'` UTC or null; `ts` is epoch ms or null; `domain` is the first link host that is not x.com or twitter.com, else null; `hasLinks` follows the same rule; `search` is the normalized text of the post, its quoted post, author name and handle, hashtags and link URLs.

- [ ] **Step 1: Write the failing tests** in `test/viewer-load.test.js`: `normalize('  Café  ÑANDÚ\n') === 'cafe nandu'`; a v1 export loads and id `'1790000000000000002'` is unchanged; `null`, `[]`, `{}` and `{ bookmarks: 'x' }` give `ok:false` with a message matching `/doesn't look like an export from x-bookmarks-export/`; `schemaVersion: 2` loads with one warning; `complete:false` and its first error reach `meta`; empty `bookmarks` loads with zero items; repost takes text, handle and media from the original; a post linking only to x.com has `hasLinks === false` and `domain === null`; `month` is `'2024-03'` for `2024-03-05T12:00:00.000Z`; the minimal bookmark from Review Focus 1 loads with `kinds ['post']`, `media []`, `ts null`; a later duplicate id is dropped.
- [ ] **Step 2:** Run `node --test test/viewer-load.test.js`. Expect FAIL (module missing).
- [ ] **Step 3:** Implement `normalize`, `loadExport` and the helpers they need in `viewer/logic.js`, plus both test helpers.
- [ ] **Step 4:** Run the file again. Expect PASS.
- [ ] **Step 5:** Commit `viewer/logic.js test-helpers test/viewer-load.test.js`; push.

### Task 3: Search, filters, facet counts

**Files:** Modify `viewer/logic.js`; Create `test/viewer-filter.test.js`.

**Interfaces:**
- Consumes: `Item` from Task 2.
- Produces: `Filters = { search: string, folder: null|'none'|string, authors: string[], kinds: string[], media: string[], hasLinks: boolean, languages: string[], from: string|null, to: string|null }` (`from`/`to` are `'YYYY-MM-DD'`, inclusive, UTC; `authors` are lowercase handles). `emptyFilters(): Filters`. `searchWords(query: string): string[]` (normalized words). `applyFilters(items: Item[], filters: Filters): Item[]` (keeps order). `facetCounts(items: Item[], filters: Filters): { folders: Record<string,number>, authors: Array<{handle,name,count}>, kinds: Record<string,number>, media: Record<string,number>, languages: Record<string,number> }`: each facet is counted with every filter except its own, and lists every option present in `items`, possibly with count 0. `authors` sorted by count desc, then name.

- [ ] **Step 1: Write the failing tests**: empty filters return everything in order; search needs every word, ignores case and accents, also matches quoted text and handle; `c++` and `(` match literally; whitespace-only search filters nothing; folder `'none'` returns bookmarks in no folder and a bookmark in two folders matches both; values inside one filter OR, different filters AND; `hasLinks` ignores x.com links; date range includes both edge days, supports only `from` or only `to`, and excludes items with no date once a range is set; `facetCounts` for kinds ignores the kinds filter but respects search, and keeps zero-count options.
- [ ] **Step 2:** Run the file. Expect FAIL.
- [ ] **Step 3:** Implement the four functions in `logic.js`.
- [ ] **Step 4:** Run the file. Expect PASS.
- [ ] **Step 5:** Commit; push.

### Task 4: Sorting and grouping

**Files:** Modify `viewer/logic.js`; Create `test/viewer-sort-group.test.js`.

**Interfaces:**
- Produces: `SORT_KEYS = ['bookmarked','date','likes','views','author']`. `sortItems(items: Item[], key: string, reversed?: boolean): Item[]` returns a new, stable array. Default directions: `bookmarked` by `position` ascending (newest bookmark first), `date` newest first, `likes` and `views` highest first, `author` A to Z by normalized name then handle. `reversed` flips them. Missing values go last in both directions.
- `GROUP_KEYS = ['none','folder','author','month','language','domain']`. `groupItems(items: Item[], key: string, folders: Dataset['folders']): Array<{ key: string, label: string, items: Item[] }>`. Items keep their incoming order inside groups. `none` gives one group with key `''`. Folder groups list a bookmark under each of its folders, with "No folder" last. Months are newest first with label like `March 2024`. Other groups sort by size desc, then name. Groups for missing values ("Unknown", "No link") go last. Author label is `Name (@handle)`.

- [ ] **Step 1: Write the failing tests**: each key's default order and its `reversed` flip; missing likes last in both directions; ties keep input order; folder grouping duplicates a two-folder bookmark and puts "No folder" last; month order and label; domain group "No link" last; an item with no author name still sorts and groups.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement both in `logic.js`.
- [ ] **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit; push.

### Task 5: Text helpers

**Files:** Modify `viewer/logic.js`; Create `test/viewer-text.test.js`.

**Interfaces:**
- Produces: `formatUtcDate(value: number|string|null): string` gives `'5 Mar 2024'`, or `''` for null or invalid. `linkify(text: string): Array<{ type: 'text'|'link', value: string }>`: only `https://` addresses become links; trailing `.,;:!?)` stay outside the link. `highlightRanges(text: string, words: string[]): Array<{ start: number, end: number }>`: ranges on the original text, case- and accent-insensitive, merged and non-overlapping.

- [ ] **Step 1: Write the failing tests**: `formatUtcDate(Date.UTC(2024,2,5)) === '5 Mar 2024'`, `null` gives `''`; `http://a.com`, `javascript:alert(1)` and `data:text/html,x` stay text; `see https://a.com/x.` yields a link without the final dot; `<script>x</script>` stays one text segment; `highlightRanges('Café au lait', ['cafe'])` is `[{start:0,end:4}]`; overlapping words merge; no words gives `[]`.
- [ ] **Step 2:** Run. Expect FAIL. **Step 3:** Implement. **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit; push.

### Task 6: Page shell, loading, flat list

**Files:** Create `viewer/index.html`, `viewer/styles.css`, `viewer/example-data.js`, `viewer/app.js`, `scripts/check-viewer.mjs`.

**Interfaces:** Consumes `loadExport`, `sortItems`, `linkify`, `formatUtcDate`. Produces `scripts/check-viewer.mjs`: starts a static server over `viewer/`, drives Chromium, writes synthetic exports to a temp dir, exits non-zero on any failed check, prints one line per check.

- [ ] **Step 1: Write the browser checks first** (they fail until the page exists): first screen shows the drop zone and "See an example"; the example loads, is labelled as example data, and shows rows; choosing a 1,000-bookmark synthetic file through the file input fills the header (counts, export date) and shows exactly 100 rows, with more after scrolling; a non-export file and invalid JSON each show a message; a `complete:false` file shows the partial banner; a `schemaVersion: 2` file shows a warning and still loads; "Open another file" returns to the chooser; the bookmark containing `<img src=x onerror=...>` appears as text and no `img[onerror]` exists; the page made no requests besides its own files; the same checks pass from `file://`.
- [ ] **Step 2:** Run `node scripts/check-viewer.mjs`. Expect FAIL.
- [ ] **Step 3:** Build shell, styles, example data (about a dozen invented bookmarks) and the load flow. Each row shows the author, date, an "open on X" link, text clamped to about six lines with "Show more", quoted post, media badges, link domains, counts and folder chips. Initials avatar; try the real image and fall back on error (and stop trying after the first failure).
- [ ] **Step 4:** Run the checks. Expect all PASS.
- [ ] **Step 5:** Commit `viewer scripts`; push.

### Task 7: Filter panel, search, chips

**Files:** Modify `viewer/app.js`, `viewer/styles.css`, `scripts/check-viewer.mjs`.

**Interfaces:** Consumes `emptyFilters`, `applyFilters`, `facetCounts`, `searchWords`, `highlightRanges`.

- [ ] **Step 1: Add failing checks**: typing in search (debounced) narrows the count and highlights matches; clicking a folder filters; selecting two authors OR's them; a chip appears per active filter and removing it restores results; "Clear all filters" resets; zero results shows a message with "Clear all filters"; options with zero results are dimmed, not removed; the result line reads `N of M`.
- [ ] **Step 2:** Run. Expect FAIL. **Step 3:** Implement the panel for search, folder, author (searchable), type, media, has links, language and date range. **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit; push.

### Task 8: Grouping and sorting controls

**Files:** Modify `viewer/app.js`, `viewer/styles.css`, `scripts/check-viewer.mjs`.

**Interfaces:** Consumes `sortItems`, `groupItems`, `SORT_KEYS`, `GROUP_KEYS`.

- [ ] **Step 1: Add failing checks**: choosing "Folder" shows group headers with filtered counts, and a note that counts can exceed the total; a header collapses and expands its rows; "Collapse all" and "Expand all" work; sorting by likes reorders rows and the reverse toggle flips them; grouped lists still load in batches of 100.
- [ ] **Step 2:** Run. Expect FAIL. **Step 3:** Implement. **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit; push.

### Task 9: Keep the file in the browser (opt-in)

**Files:** Create `viewer/store.js`; Modify `viewer/index.html`, `viewer/app.js`, `scripts/check-viewer.mjs`.

**Interfaces:** Produces `BookmarkStore.save(text: string): Promise<boolean>`, `load(): Promise<string|null>`, `forget(): Promise<void>`; none ever reject.

- [ ] **Step 1: Add failing checks**: with "Keep this file in this browser" ticked, a reload restores the export; unticked, it does not; "Forget" clears it; when `indexedDB.open` throws, loading still works and nothing is shown to the user.
- [ ] **Step 2:** Run. Expect FAIL. **Step 3:** Implement. **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit; push.

### Task 10: Responsive, themes, accessibility, scale

**Files:** Modify `viewer/styles.css`, `viewer/app.js`, `scripts/check-viewer.mjs`.

- [ ] **Step 1: Add failing checks** with a 5,000-bookmark file: loads and first rows appear within 5 seconds; a filter change completes within 500 ms; at 390px width there is no horizontal scroll and filters sit behind a "Filters" button; every control is reachable by keyboard with a visible focus ring; dark theme (`data-theme="dark"`) keeps text legible (computed contrast of body text at least 4.5:1).
- [ ] **Step 2:** Run. Expect FAIL. **Step 3:** Fix what fails; keep `content-visibility: auto` and debounced search. **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Take one screenshot each of desktop light, desktop dark and phone, look at them once, fix visible breakage. Commit; push.

### Task 11: Publish and hand over for acceptance

**Files:** none new.

- [ ] **Step 1:** Run `npm test` and `node scripts/check-viewer.mjs`. Expect all green.
- [ ] **Step 2:** Publish `viewer/` with `publish_files` as a private artifact titled "Bookmarks viewer" (icon `list`), files at their relative paths. No capability declaration is needed.
- [ ] **Step 3:** Look at it as the owner will with the artifact emulator: confirm the initials fallback shows and nothing is blank.
- [ ] **Step 4:** Give the owner the link; ask them to drop their real export and to share the artifact.

### Task 12: Link it from the README and CLI (needs the shared link)

**Files:** Modify `README.md`, `src/cli.js`, `test/cli.test.js`.

**Interfaces:** `VIEWER_URL` constant in `src/cli.js`; `run` prints `View your bookmarks: <VIEWER_URL>` after a complete export, and not after a partial one.

- [ ] **Step 1: Write the failing test** in `test/cli.test.js`: output of a complete run contains `View your bookmarks: ` plus the constant; a partial run does not.
- [ ] **Step 2:** Run `node --test test/cli.test.js`. Expect FAIL. **Step 3:** Implement and add README "Step 3: look at your bookmarks" (link, drop the file, it never leaves the browser). **Step 4:** Run `npm test`. Expect PASS.
- [ ] **Step 5:** Commit; push.
