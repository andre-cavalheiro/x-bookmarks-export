# X Bookmarks Export

Save **all your X (Twitter) bookmarks** to a single JSON file on your computer, including your **bookmark folders** and the **full text of long posts**. You also get `bookmarks.html`, one page you open with a double-click to browse them as they look on X.

There are three steps: get your login key (Step 1), run one command (Step 2), open `bookmarks.html` (Step 3). It takes about 10 minutes the first time. Nothing is uploaded anywhere: both files are created on your own machine. (The page does ask X for the pictures and videos; see Step 3.)

## What you need

- **Node.js 22.21 or newer.** To check, open a terminal and run `node --version`. If it's older (or the command isn't found), install the current LTS from <https://nodejs.org>, then open a *new* terminal.
- **Your X account**, logged in on a web browser.

## Step 1: Get your login key

This tool logs in to X *as you*, using the same cookies your browser uses. You need to copy them once. Pick **one** option.

> **Treat the key like your password.** Anyone who has it can use your X account. Don't post it, email it or commit it anywhere.

### Option A: Firefox (easiest)

1. Install the **[Rettiwt Auth Helper](https://addons.mozilla.org/en-US/firefox/addon/rettiwt-auth-helper)** extension and allow it to run in private windows.
2. Open a **private window** and log in to <https://x.com>.
3. Click the extension's icon, press **Get API Key**, then **Copy API Key**.
4. Close the private window **without logging out** of X (logging out would cancel the key).

### Option B: Any browser (Chrome, Edge, Brave, Firefox)

1. Log in to <https://x.com> and press **F12** (on a Mac: **Cmd + Option + I**) to open the developer tools.
2. Open the cookie list for x.com:
   - **Chrome / Edge / Brave:** the **Application** tab → **Cookies** → `https://x.com`
   - **Firefox:** the **Storage** tab → **Cookies** → `https://x.com`
3. Find these three rows and copy each **Value** (double-click it to select it):
   - `auth_token`
   - `ct0`
   - `twid`
4. Put them on one line, like this (no extra quotes):

   ```
   auth_token=PASTE_VALUE; ct0=PASTE_VALUE; twid=PASTE_VALUE
   ```

That one line is your key. You can paste it as it is.

## Step 2: Run the export

Open a terminal in the folder where you'd like the files to be saved, and run:

```bash
npx github:andre-cavalheiro/x-bookmarks-export
```

(If it asks *"Ok to proceed?"*, type `y`. It's installing the tool.)

It will ask you to paste your key. **Nothing is shown while you paste, that's normal.** Press Enter, then wait. You'll see progress like:

```
Logged in as @yourname.
Fetching your bookmarks. This can take a few minutes if you have a lot of them.
  Bookmarks: 300 so far (page 3)
  Bookmarks: 412 so far (page 5)
  Folder "Read later": 37 so far (page 1)
Saved 412 bookmarks and 3 folders to bookmarks.json.
Open your bookmarks: /Users/you/x-exports/bookmarks.html
```

It goes at a gentle pace on purpose, so a large collection can take several minutes.

Two files are saved next to each other:

- **`bookmarks.json`** is the real export. Keep this one: it is the file other apps import (see "What's in the file").
- **`bookmarks.html`** is one page for looking at your bookmarks (Step 3). It has the viewer and a copy of your bookmarks inside it, so there is nothing to upload or install. If you chose another name with `--out`, the page gets that name with `.html` instead of `.json`.

### Options

| Option | What it does | Default |
| --- | --- | --- |
| `--out <file>` | Where to save the export | `bookmarks.json` |
| `--open` | Open the page for browsing your bookmarks in your browser once it is saved | off |
| `--page-size <1-100>` | How many bookmarks to ask X for at a time | `100` |
| `--delay <ms>` | Pause between requests | `1500` |

To skip the prompt (for scripts), set the key in `API_KEY`:

```bash
API_KEY="auth_token=...; ct0=...; twid=..." npx github:andre-cavalheiro/x-bookmarks-export --out my-bookmarks.json
```

## Step 3: Look at your bookmarks

**Double-click `bookmarks.html`.** Step 2 saved it next to `bookmarks.json`. Or add `--open` to the command in Step 2, and your browser opens the page by itself once the export is saved. (If it can't, the tool says so and prints where the file is.)

Your bookmarks are inside the file, so there is nothing to choose, upload or install, and no account is needed. Each bookmark looks as it does on X: the profile picture, the photos, videos and GIFs that play in place, the post it quotes, and the counts of replies, reposts, likes, views and bookmarks. The page has X's three looks, **Light**, **Dim** and **Lights Out**, with a switch at the top. Until you choose one it follows your system (light gives Light, dark gives Dim), and it remembers your choice in your browser.

What it offers:

- Search the text of your bookmarks.
- Filter by folder, author, post type, media, links, language and date.
- Group by folder, author, month, language or link domain.
- Sort by bookmark order, post date, likes, views or author.
- Read long posts in full.

**Pictures and videos need a connection.** The text of your bookmarks is inside the file and works offline. Pictures and videos are not: the file holds only their addresses, and your browser fetches them from X's servers (photos as you scroll to them; a video's file only when you press play). So you need to be online to see them, and X can see which posts you open. The page sends no referrer, so X is not told which page asked, but it still sees what your browser asks for.

When a picture or video can't load, the card shows labels such as "2 photos" or "1 video" instead, and its **Open on X** link takes you to the post. See Troubleshooting.

**If you only have the JSON file.** Clone or download this repository and open `viewer/index.html` in a browser. It is the same page, without your bookmarks inside: drop `bookmarks.json` on it, or choose the file from your computer. The file is read in your browser and never uploaded. The page can keep a copy in your browser for next time, but only if you tick a box. To look around first, press **See an example**. It needs no account, and no connection for the text.

**A text-only copy inside Claude.** The same page is also a Claude artifact: <https://claude.ai/artifact/XKwo75RyE4pefoshuYAhGw>. Load `bookmarks.json` into it the same way. Pictures and videos can't load inside Claude, so it shows each author's initials in place of a profile picture, and labels such as "2 photos" or "1 video" in place of the media. A Claude artifact opens for other people only once its owner has shared it, so if that link does not open for you, use `bookmarks.html` or `viewer/index.html`.

## What's in the file

`bookmarks.json` is one JSON file, UTF-8. It is the real export; `bookmarks.html` holds the same data inside a page. The layout:

```jsonc
{
  "schemaVersion": 1,                  // changes only if the layout below changes
  "complete": true,                    // false means something went wrong: see "Troubleshooting"
  "exportedAt": "2026-12-20T09:30:00.000Z",
  "source": { "tool": "x-bookmarks-export", "toolVersion": "0.1.0", "rettiwtVersion": "7.2.0" },
  "errors": [],                        // what went wrong, if complete is false
  "folders": [
    { "id": "1700000000000000000", "name": "Read later", "bookmarkCount": 1 }
  ],
  "bookmarks": [
    {
      "position": 0,                   // 0 = newest bookmark, in the order X lists them
      "folderIds": ["1700000000000000000"],   // which folders it's in (empty = none)
      "id": "1790000000000000002",
      "url": "https://x.com/alice/status/1790000000000000002",
      "fullText": "Notes on how I organise my reading list.",   // complete text, even for long posts
      "createdAt": "2024-03-05T12:00:00.000Z",
      "lang": "en",
      "conversationId": "1790000000000000002",
      "likeCount": 3, "replyCount": 1, "retweetCount": 2, "quoteCount": 0, "bookmarkCount": 4, "viewCount": 10,
      "entities": { "hashtags": ["tag"], "mentionedUsers": ["bob"], "urls": ["https://example.com"] },
      "tweetBy": {
        "id": "42", "userName": "alice", "fullName": "ALICE", "profileImage": "https://pbs.twimg.com/alice.png",
        "isVerified": false, "followersCount": 2, "followingsCount": 3, "statusesCount": 4, "createdAt": "2018-01-01T00:00:00.000Z"
      }
      // Only present when they apply:
      //   "media":          [{ "id", "type", "url", "thumbnailUrl" }]
      //   "quoted":         the quoted post, in this same shape
      //   "retweetedTweet": the original post, in this same shape
      //   "replyTo":        id of the post this replies to
    }
  ]
}
```

Notes for anyone reading the file in code:

- **All ids are strings.** They are too big for a JavaScript number, so don't convert them.
- X doesn't say *when* you bookmarked something, only the order, which is what `position` records.
- A bookmark can be in several folders, so `folderIds` is a list.
- Bookmarks whose post was deleted or is no longer visible are skipped, because X doesn't return anything readable for them.

## Is it safe?

- **Your key stays on your machine.** The tool and the libraries it uses only talk to X's own servers (x.com and X's own file servers), never save the key, and print nothing that contains it. The code is small, so you can read it: it's all in [`src/`](src/).
- **It only reads.** It never posts, likes, follows or changes anything.
- **It is not an official X tool.** It uses X's web interface through the open-source [Rettiwt-API](https://github.com/Rishikant181/Rettiwt-API) library. Rettiwt's own documentation warns there is a small chance of X restricting an account that's used this way. This tool reads only and goes slowly, which should help, but it can't promise anything. It is your call.
- **Your export is private.** It lists everything you've bookmarked. Don't share or upload it by accident.
- **`bookmarks.html` is just as private.** The page and your bookmarks are in one file, so it contains **all** of them. Treat it like `bookmarks.json`: don't share it, send it or upload it anywhere. This repository's `.gitignore` covers `bookmarks*.json`, `bookmarks*.html` and the `.partial` files, so with the default names they can't be committed here by accident.
- **The page does not upload your data.** It reads your bookmarks from inside its own file. The only thing it asks for over the network is pictures and videos, and only from X's own media servers (addresses on `twimg.com`); any other address found in a file is ignored. X can still see which pictures and videos your browser asks for, so it can tell which posts you open.
- **To cancel a key** you no longer want, log out of x.com in the browser session you got it from (or use "log out of other sessions" in your X security settings).

## Troubleshooting

**"This tool needs Node.js 22.21 or newer"**: install the current LTS from <https://nodejs.org> and open a new terminal.

**"X rejected the login"**: the key has expired or its session was logged out. Repeat Step 1 and use the new key.

**"The export did not finish"**: X usually does this when you've made a lot of requests (you'll see `HTTP 429`). The tool already waited and retried. What it managed to fetch is saved as `bookmarks.partial.json`, with a page for it named `bookmarks.partial.html`. **Both are incomplete**, and the page says so. Wait 15 minutes and run the command again; it will write a proper `bookmarks.json` and `bookmarks.html`.

**"X said the request was bad"**: run again with a smaller page size: add `--page-size 20`.

**Pictures or videos don't show**: you may be offline, an ad or tracker blocker may be stopping requests to X's media servers, or the post or its media may have been deleted. The card then shows labels such as "2 photos" or "1 video", and **Open on X** takes you to the post. After five pictures or videos in a row fail to load, the page stops trying to load any more; reload the page to try again.

**`--open` did nothing, or says "Could not open your browser"**: open the page yourself. The tool prints where it is (`Open your bookmarks: ...`), so double-click that file, or open it from your browser's File menu.

**"Warning: could not write the page ..."**: the page is a convenience, so your bookmarks are still saved in `bookmarks.json`. Open `viewer/index.html` from this repository and choose that file (see Step 3).

**You have fewer bookmarks than expected**: posts that were deleted, from suspended or protected accounts, or otherwise unavailable are skipped.

**"The cookies you pasted are missing ..."**: Option B needs all three of `auth_token`, `ct0` and `twid`.

---

## For the maintainer

```bash
npm install
npm test        # runs offline, no X account needed
```

**How it works.** `src/exporter.js` asks Rettiwt for the "all bookmarks" list, the folder list and each folder's own list (X's main list doesn't say which folder a bookmark is in), then matches them up by post id. `src/collect.js` is the paging loop with delays and retries, which Rettiwt's own CLI doesn't have. Output is Rettiwt's own `toJSON()` payload, which already prefers X's long-post text (`note_tweet`) over the cut-off one, plus `position` and `folderIds`.

**The viewer.** It lives in `viewer/`: plain HTML, CSS and JavaScript (six files, no libraries), with no build step. `src/viewer-html.js` makes the one-file page: it inlines the stylesheet and the scripts of `viewer/index.html` and puts the export into a data script, escaping it so no text in the file can end the script or break the page. `src/cli.js` writes that page next to the JSON, and `src/open-browser.js` is `--open`. `npm test` needs no browser: it covers the viewer's logic (`viewer/logic.js`), the HTML builder and the command line. `node scripts/check-viewer.mjs` runs the viewer in a real browser and takes a few minutes; add a word to run only the checks whose name contains it (for example `node scripts/check-viewer.mjs themes`). It needs Playwright with Chromium installed, which is not a dependency of this package: install it where Node can find it, for example with `npm install --no-save playwright` and then `npx playwright install chromium`.

**The Claude artifact.** The text-only copy linked in Step 3 is the files in `viewer/`. To update it, upload the six files (`index.html` first) as a new version of the same artifact, so the link stays the same. The README repeats that link, and `test/readme-links.test.js` ties every artifact link in this README to one constant in that test. If the owner shares the artifact under a different link, change the constant and the README together: the test fails while they differ.

**Tests.** They run Rettiwt's real parsing code against responses shaped like X's, with only the network call replaced (`test-helpers/fixtures.js`). Nothing in the test suite talks to X.

**When X changes something and the export breaks.** Rettiwt hard-codes X's internal endpoints, so this will happen from time to time. Check whether a newer `rettiwt-api` exists, change the **exact** version in `package.json`, run `npm test`, then do a real export before telling anyone to update. Keep `schemaVersion` the same unless the output layout changes.

**Not yet verified against live X:** very large collections (thousands), the default page size of 100, and folder exports. Also not yet seen with a real export: the page asks X for smaller photo sizes and larger profile pictures, and falls back to the original address if X refuses. Try a real export and open `bookmarks.html` before announcing this to users.

## License

[MIT](LICENSE)
