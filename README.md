# X Bookmarks Export

Save **all your X (Twitter) bookmarks** to a single JSON file on your computer, including your **bookmark folders** and the **full text of long posts**.

It takes about 10 minutes the first time. Nothing is uploaded anywhere: the file is created on your own machine.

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

Open a terminal in the folder where you'd like the file to be saved, and run:

```bash
npx github:andre-cavalheiro/x-bookmarks-export
```

(If it asks *"Ok to proceed?"*, type `y`. It's installing the tool.)

It will ask you to paste your key. **Nothing is shown while you paste, that's normal.** Press Enter, then wait. You'll see progress like:

```
Logged in as @yourname.
  Bookmarks: 300 so far (page 3)
  Bookmarks: 412 so far (page 5)
  Folder "Read later": 37 so far (page 1)
Saved 412 bookmarks and 3 folders to bookmarks.json.
View your bookmarks: https://claude.ai/artifact/XKwo75RyE4pefoshuYAhGw
Drop bookmarks.json on that page. It is read in your browser and never uploaded.
```

It goes at a gentle pace on purpose, so a large collection can take several minutes.

### Options

| Option | What it does | Default |
| --- | --- | --- |
| `--out <file>` | Where to save the export | `bookmarks.json` |
| `--page-size <1-100>` | How many bookmarks to ask X for at a time | `100` |
| `--delay <ms>` | Pause between requests | `1500` |

To skip the prompt (for scripts), set the key in `API_KEY`:

```bash
API_KEY="auth_token=...; ct0=...; twid=..." npx github:andre-cavalheiro/x-bookmarks-export --out my-bookmarks.json
```

## Step 3: Look at your bookmarks

Open the viewer: <https://claude.ai/artifact/XKwo75RyE4pefoshuYAhGw>

The hosted viewer is a Claude artifact. If that link does not open for you, use the local copy described at the end of this step.

Drop `bookmarks.json` on the page, or choose it from your computer. The file is read in your browser and never uploaded. The page can keep a copy in your browser for next time, but only if you tick a box. To look around first, press **See an example**.

What it offers:

- Search the text of your bookmarks.
- Filter by folder, author, post type, media, links, language and date.
- Group by folder, author, month, language or link domain.
- Sort by bookmark order, post date, likes, views or author.
- Read long posts in full.

Inside Claude, the page can't load profile pictures, so it shows each author's initials instead.

**The local copy needs no Claude account.** Clone or download this repository and open `viewer/index.html` in a browser. It is the same page. It needs no account and no connection, and it shows profile pictures when you are online.

## What's in the file

One JSON file, UTF-8:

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
- **Your export is private.** It lists everything you've bookmarked. Don't share or upload it by accident. The viewer reads the file in your browser and does not upload it.
- **To cancel a key** you no longer want, log out of x.com in the browser session you got it from (or use "log out of other sessions" in your X security settings).

## Troubleshooting

**"This tool needs Node.js 22.21 or newer"**: install the current LTS from <https://nodejs.org> and open a new terminal.

**"X rejected the login"**: the key has expired or its session was logged out. Repeat Step 1 and use the new key.

**"The export did not finish"**: X usually does this when you've made a lot of requests (you'll see `HTTP 429`). The tool already waited and retried. What it managed to fetch is saved as `bookmarks.partial.json`. **That file is incomplete.** Wait 15 minutes and run the command again; it will write a proper `bookmarks.json`.

**"X said the request was bad"**: run again with a smaller page size: add `--page-size 20`.

**You have fewer bookmarks than expected**: posts that were deleted, from suspended or protected accounts, or otherwise unavailable are skipped.

**"The cookies you pasted are missing ..."**: Option B needs all three of `auth_token`, `ct0` and `twid`.

---

## For the maintainer

```bash
npm install
npm test        # runs offline, no X account needed
```

**How it works.** `src/exporter.js` asks Rettiwt for the "all bookmarks" list, the folder list and each folder's own list (X's main list doesn't say which folder a bookmark is in), then matches them up by post id. `src/collect.js` is the paging loop with delays and retries, which Rettiwt's own CLI doesn't have. Output is Rettiwt's own `toJSON()` payload, which already prefers X's long-post text (`note_tweet`) over the cut-off one, plus `position` and `folderIds`.

**The viewer.** It lives in `viewer/`: plain HTML, CSS and JavaScript, with no build step. `npm test` covers its logic (`viewer/logic.js`). `node scripts/check-viewer.mjs` runs the checks in a real browser and takes about two minutes. It needs Playwright with Chromium installed, which is not a dependency of this package: install it where Node can find it, for example with `npm install --no-save playwright` and then `npx playwright install chromium`. The link to the published viewer is the `VIEWER_URL` constant in `src/cli.js`. The README repeats that link (in the sample output and in Step 3), so change those copies with it; a test fails if they differ.

**Tests.** They run Rettiwt's real parsing code against responses shaped like X's, with only the network call replaced (`test-helpers/fixtures.js`). Nothing in the test suite talks to X.

**When X changes something and the export breaks.** Rettiwt hard-codes X's internal endpoints, so this will happen from time to time. Check whether a newer `rettiwt-api` exists, change the **exact** version in `package.json`, run `npm test`, then do a real export before telling anyone to update. Keep `schemaVersion` the same unless the output layout changes.

**Not yet verified against live X:** very large collections (thousands), the default page size of 100, and folder exports. Try a real export before announcing this to users.

## License

[MIT](LICENSE)
