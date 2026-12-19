# Bookmarks viewer: design

Status: implemented on the branch `2026-12-19-bookmarks-viewer`. Where the build differs from this design, the last section, "Deviations from this design (as built)", says how.

## Intent

People who run `x-bookmarks-export` end up with a `bookmarks.json` they can't do much with by eye. The viewer is a page where they drop that file and get a browsable list of their bookmarks with the filtering, grouping and sorting needed to find things again.

It stands on its own. It is separate from the owner's own app, which also reads this JSON. The viewer reads the export format as it is today (`schemaVersion: 1`, documented in the README) and needs nothing added to the exporter.

## Goals

- Drop `bookmarks.json` on a page, see every bookmark in a list immediately.
- **Filter** by text, folder, author, post type, media, links, language and date range.
- **Group** by folder, author, month, language or link domain, or not at all.
- **Sort** by bookmark order, post date, likes, views or author.
- Stay smooth with several thousand bookmarks.
- Keep the user's bookmarks private: nothing leaves the browser.
- Make a partial export (`complete: false`) impossible to mistake for a full one.

## Non-goals (v1)

- No un-bookmarking, editing, tagging or notes.
- No Claude features (topic grouping, summaries, "ask your bookmarks"). The page can ask Claude, but it sends bookmark text off the page and needs consent; that is a separate decision for later.
- No server, accounts, or saved state shared between people or devices.
- No changes to the exporter or the JSON format.
- No filter state in the URL. Artifact pages only allow a plain `#name` hash.

## Anti-goals (a failure even if it technically works)

- Anything that uploads or transmits the bookmarks.
- A page that stalls or scrolls badly on a few thousand bookmarks.
- A page that breaks on an export with missing or extra fields.
- Rendering text from the file as markup (the file is untrusted input).

## Constraints found

These come from the artifact sandbox rules and from the export format.

1. **Remote images do not load inside an artifact.** Avatars and media thumbnails live on X's servers (`pbs.twimg.com`), and artifact pages may only show `data:` and `blob:` images. Inside Claude, every bookmark shows an initials avatar and a media badge (for example "2 photos, 1 video") with a link to the post. The same files opened from disk or hosted elsewhere (such as GitHub Pages) can show the real images. I told the owner earlier the list would show media thumbnails; that holds only outside Claude.
2. A page cannot fetch other hosts, start downloads, or change who can open it. The owner shares it from claude.ai.
3. Dropped and chosen files do work and are read in the browser.
4. Browser storage (IndexedDB) is per viewer, may be absent, and must only be a convenience.
5. A page needs a `<title>` and a `<meta name="claude:search">` tag, and may load its own files by relative path.
6. The export has no "bookmarked at" time. `position` (0 = newest bookmark) is the only bookmark ordering. Post dates (`createdAt`) are the only dates.
7. `mentionedUsers` holds handles. Tweet ids are strings and must stay strings.

## Approaches considered

1. **One viewer page published as a Claude artifact. Chosen.** No server, private by construction, works on the existing file. Risk: it only helps if the owner's users can open the shared link.
2. A local HTML file written by the CLI with the data built in. Works offline and avoids sharing, but every export produces a large new file, and it is not an artifact.
3. Claude builds a one-off artifact from pasted JSON. Rejected: thousands of bookmarks do not fit in a chat and results would vary.

If the sharing test (Step 0 below) fails, or if images turn out to matter more than Claude hosting, the same files can be hosted on GitHub Pages (the repository is public). Nothing in the design depends on Claude.

## Design

### Files

```
viewer/
  index.html   page shell, loads the three files below as classic scripts and a stylesheet
  styles.css
  logic.js     pure functions, no DOM; defines globalThis.BookmarkLogic
  app.js       DOM, events, rendering
```

Classic scripts rather than ES modules, so the page also works when opened straight from disk (browsers refuse module imports over `file://`). No build step, no minifying, no libraries.

### Loading

- A drop zone and a "Choose file" button, plus "See an example", which loads about a dozen invented bookmarks (clearly marked as example data) so the page is never an empty shell and people can see what an export looks like before making one. After a load, a header shows the file's bookmark count, folder count and export date, with "Open another file".
- Accepted: JSON with `bookmarks` as an array. `schemaVersion` greater than 1 shows a warning and still tries. Anything else gets a plain message saying what was expected ("This doesn't look like an export from x-bookmarks-export").
- `complete: false` shows a persistent banner: "This is a partial export. X cut it short, so some bookmarks are missing." plus the first error message.
- Every field except `id`, `fullText` and `tweetBy` may be missing and must not break rendering.
- Optional "Keep this file in this browser for next time" checkbox, off by default, with "Forget" once it is on. Failure to store is silent.

### Layout

```
+--------------------------------------------------------------------+
| X bookmarks  1,204 bookmarks · 3 folders · exported 20 Dec 2026  [Open another file] |
| [!] partial export banner (only when complete is false)            |
+-----------------------+--------------------------------------------+
| Search [__________]   | 312 of 1,204   Group [Folder v]  Sort [Bookmarked v] [newest first] |
|                       |--------------------------------------------|
| Folders               | Read later (87)                       [-]  |
|  ( ) All              |  +--------------------------------------+  |
|  ( ) Read later  87   |  | (AL) Alice @alice · 5 Mar 2024   open|  |
|  ( ) Recipes     12   |  | Notes on how I organise my reading...|  |
|  ( ) No folder  1,105 |  | [quoted post]                        |  |
| Author [v]            |  | 2 photos · nytimes.com               |  |
| Type   [ ] posts      |  | 3 likes  2 reposts  1 reply  10 views|  |
|        [ ] replies    |  +--------------------------------------+  |
|        [ ] quotes     |                                            |
|        [ ] reposts    |                                            |
| Media  [ ] photo      |                                            |
|        [ ] video/gif  |                                            |
| [ ] has links         |                                            |
| Language [v]          |                                            |
| Posted from [..] to [..]                                           |
| [Clear all filters]   |                                            |
+-----------------------+--------------------------------------------+
```

On a phone the filters collapse behind a "Filters" button above the list. Light and dark themes follow the viewer's setting.

### Filtering

- Different filters combine with AND. Several choices inside one filter (several authors, several types) combine with OR.
- **Search:** case-insensitive and accent-insensitive, every word must match somewhere in the bookmark's text, the quoted or reposted post's text, author name and handle, hashtags and link addresses. Matching words are highlighted in the list.
- **Folder:** one folder at a time, "All", or "No folder". A bookmark in two folders matches both.
- **Author:** searchable list with counts.
- **Type:** original posts, replies (`replyTo` set), quotes (`quoted` set), reposts (`retweetedTweet` set).
- **Media:** photo, video or GIF, from `media[].type`. **Has links:** the post has at least one link in `entities.urls` that is not on x.com or twitter.com (those are almost always the quoted post).
- **Language:** from `lang`. **Posted from / to:** date range on `createdAt`.
- Counts next to each option show how many results it would give with the other filters applied. Options that would give zero are dimmed, not removed.
- Active filters appear as removable chips above the list, with "Clear all".

### Grouping

- None (default), folder, author, month of post, language, link domain (the first link of the post that is not on x.com or twitter.com; posts without one go under "No link").
- Folder grouping lists a bookmark under each of its folders and shows a note that group counts can add up to more than the total. Bookmarks in no folder go in a "No folder" group, shown last.
- Months are newest first. Other groups are ordered by size, then name. "Unknown" groups go last.
- Each group header shows its name and how many bookmarks in it match the current filters, and collapses and expands. "Collapse all / Expand all".
- Items inside a group follow the chosen sort.

### Sorting

Bookmarked (by `position`; default, newest bookmark first), post date, likes, views, author name. Each can be reversed. Bookmarks missing the sorted value go last in either direction.

### Each bookmark in the list

Author (initials avatar, name, handle), post date, an "open on X" link to `url`, the text, then the quoted post (smaller, inside the card), media badges, link domains, counts, and folder chips. A repost shows the original post's text with "Reposted" above it. Text is clamped to about six lines with "Show more" when longer, since long posts are the point of this export. Newlines in the text are kept. Web addresses in the text become links, `https://` only.

### Performance

The list renders in batches of 100, loading the next batch as the user scrolls. Rows use `content-visibility: auto`. Derived values (search text, month, domain, type flags) are computed once when the file loads, not on every keystroke. Search input is debounced. Target: a 5,000-bookmark file loads in a couple of seconds and typing in search stays responsive.

### Safety

All file content is put on the page with `textContent` or built from escaped strings, never as markup. Links are only created for URLs that start with `https://`, open in a new tab and use `rel="noopener noreferrer"`. The page makes no network requests of its own.

### Errors and empty states

Unreadable file, wrong shape, zero bookmarks, and "no results for these filters" each get a plain message that says what happened and what to do, and "no results" offers "Clear all filters".

## Testing

- `logic.js` is developed test-first with `node:test` (loaded in tests with `vm.runInThisContext`, since it is a classic script). Covers search normalising, each filter, facet counts, each grouping, each sort and missing values, and loading odd input.
- Browser check with the pre-installed Chromium: generate a synthetic 5,000-bookmark export (long posts, media, replies, quotes, reposts, several folders, several languages, missing fields), load it through the real file picker, exercise filter/group/sort, check timings and take screenshots in light and dark and at phone width.
- Acceptance: the owner drops their own real export on the published page.
- `npm test` stays free of browser dependencies.

## Delivery

0. **Step 0, before the viewer:** publish a tiny test page as an artifact. The owner shares it and opens the link logged out or in a private window, to learn whether their users can get in. This is the riskiest assumption and costs minutes to test.
1. Build and verify the viewer in `viewer/`.
2. Publish `viewer/` as the artifact (private until the owner shares it).
3. README: a "Step 3: look at your bookmarks" section with the link, "drop `bookmarks.json` here", and a line that the file never leaves the browser.
4. Once the shared link is known, `x-bookmarks-export` prints it after a successful export. The link lives in one constant.

## Calls made (the owner can change any of these)

- Plain HTML, CSS and JavaScript with no build, split in four files.
- Dates are shown and grouped in UTC, so results are the same for everyone and testable.
- Loading more as you scroll, not true list virtualization, because rows have uneven heights.
- Keeping the file in the browser is opt-in and off by default, since it is private data.
- Facet counts follow the other active filters.
- Folder filter is single-choice; author, type, media and language are multi-choice.
- Links to x.com and twitter.com do not count as links, for the "has links" filter and for link-domain grouping.
- Quoted posts are shown one level deep; a quote of a quote is not expanded.
- The page opens on the drop zone with an "example data" button instead of an empty screen.

## Left to the builder

Exact visual design (within the artifact design rules), icon style, copy for messages, the folder-colour or chip styling, keyboard shortcuts, and how facet counts are computed efficiently.

## Deviations from this design (as built)

- **Six files, not four.** `example-data.js` (the example bookmarks) and `store.js` (keeping a file in the browser) were added to `index.html`, `styles.css`, `logic.js` and `app.js`.
- **No media thumbnails.** Rows show media badges only ("2 photos", "1 video"), in every setting. So the note in Constraint 1 that the list shows thumbnails outside Claude does not apply. The only real images are the author avatars.
- **Only the file's text is kept in the browser** when "Keep this file in this browser" is ticked. The filters, the sort and the grouping are not kept; each time a file is shown they start from the defaults.
- **Avatar images are the one network request the page makes.** An avatar `<img>` is created only for an https address on twimg.com or one of its subdomains, so this is an exception to "The page makes no network requests of its own" in Safety, and only to those hosts. After five failures in a row (as in Claude, where remote images are blocked) no more are tried and the initials stay.
- **Filter panel layout.** Above 880 px wide the panel is a sidebar beside the list. Narrower than that, the panel folds behind a "Filters" button above the list.
- **The viewer link is a private artifact for now.** The link in the CLI output and the README (Delivery steps 3 and 4) was added before the owner shared the artifact, so it opens only for the owner until it is shared. The README says that the hosted viewer is a Claude artifact and that the copy in `viewer/` can be opened from disk instead.
- **Two behaviours were added after the final review of the build.**
  - HTML entities in post text: X gives the text of a post HTML-escaped, so `&amp;`, `&lt;` and `&gt;` in the text of a post and of a quoted post are turned back into `&`, `<` and `>` for display and search. Each entity is read once (`&amp;lt;` reads as `&lt;`). The text is still put on the page only as text, never as markup.
  - Host allowlists for addresses in the file: "Open on X" uses an address from the file only when it is https and on x.com or twitter.com (or a subdomain of either). Otherwise it links to `https://x.com/i/status/<id>` when the post id is all digits, and has no link when it is not. An avatar is requested only from twimg.com or a subdomain of it.
