// Browser check for viewer/: serves the page, drives one Chromium through it with synthetic exports and prints one
// line per check. Run with `node scripts/check-viewer.mjs` (add a word to run only the checks whose name contains it);
// exits non-zero if any check fails. Not part of `npm test`
// (it needs a browser). Playwright is pre-installed on the machine, not a dependency of this project.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadLogic } from '../test-helpers/load-logic.js';
import { makeExport } from '../test-helpers/synthetic-export.js';

const { chromium } = createRequire(import.meta.url)('playwright');

const VIEWER_DIR = fileURLToPath(new URL('../viewer/', import.meta.url));
const OWN_FILES = ['index.html', 'styles.css', 'logic.js', 'example-data.js', 'app.js'];
const CHECK_TIMEOUT_MS = 30000;
const logic = loadLogic(); // the checks work out what the page should show with logic.js, in Node, not by reading the page back
const BIG = makeExport({ count: 1000, seed: 1 });
const BIG_DATA = logic.loadExport(BIG).data;
const SMALL = makeExport({ count: 30, seed: 2 });
const SMALL_DATA = logic.loadExport(SMALL).data;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' };

// ---- static server over viewer/ ---------------------------------------------------------------------------------

function startServer() {
	const server = createServer((request, response) => {
		const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
		const file = normalize(join(VIEWER_DIR, path === '/' ? 'index.html' : path));
		if (!file.startsWith(VIEWER_DIR) || file.endsWith(sep)) {
			response.writeHead(404).end();
			return;
		}
		try {
			const body = readFileSync(file);
			response.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
		} catch {
			response.writeHead(404).end();
		}
	});
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---- synthetic files ----------------------------------------------------------------------------------------------

// A hand-made export for highlighting: links, a quoted post, an author name with an accent, hostile text, characters
// that mean something in a regular expression. Positions give a fixed order (l1 first).
function linksExport() {
	const by = (userName, fullName) => ({ userName, fullName });
	const post = (id, position, fullText, tweetBy, more = {}) => ({ id, position, fullText, tweetBy, ...more });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: [
			post('l1', 0, 'See https://example.com/path?q=cafe for the details.', by('linker', 'Link Person')),
			post('l2', 1, 'visit:https://example.com/x now', by('linker', 'Link Person')),
			post('l3', 2, 'Plain text with Café and CAFÉ twice', by('carla', 'Carla Café'), { quoted: post('q3', 0, 'Quoted CAFÉ talk', by('quoted', 'Quoted Person')) }),
			post('l4', 3, 'Wiki (https://en.wikipedia.org/wiki/Foo_(bar)) and c++ and (parens)', by('linker', 'Link Person')),
			post('l5', 4, 'Hostile <img src=x onerror=alert(1)> cafe', by('linker', 'Link Person')),
			post('l6', 5, 'no match here', by('linker', 'Link Person')),
			post('l7', 6, 'Sneaky <img/src=x/onerror=document.title=1> payload', by('linker', 'Link Person')), // one "word" that is a complete tag
		],
	};
}

// 120 authors with one post each, for the author list's limit of 50.
function authorsExport() {
	const number = (i) => String(i).padStart(3, '0');
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: Array.from({ length: 120 }, (_, i) => ({ id: String(9000 + i), position: i, fullText: `Post ${i}`, tweetBy: { userName: `writer${number(i)}`, fullName: `Writer ${number(i)}` } })),
	};
}

function writeFiles(dir) {
	const write = (name, content) => {
		const path = join(dir, name);
		writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
		return path;
	};
	const partial = makeExport({ count: 40, seed: 3 });
	partial.complete = false;
	partial.errors = [{ phase: 'bookmarks', message: 'Rate limited by X after 40 bookmarks.' }];
	return {
		big: write('big.json', BIG),
		small: write('small.json', SMALL),
		links: write('links.json', linksExport()),
		authors: write('authors.json', authorsExport()),
		partial: write('partial.json', partial),
		newer: write('newer.json', { ...makeExport({ count: 30, seed: 4 }), schemaVersion: 2 }),
		invalidJson: write('broken.json', '{"bookmarks": [ {"id": "1", '),
		notExport: write('not-export.json', { hello: 'world', items: [1, 2, 3] }),
		allInvalid: write('all-invalid.json', { schemaVersion: 1, complete: true, bookmarks: [1, 'two', { fullText: 'no id' }] }),
		empty: write('empty.json', { schemaVersion: 1, complete: true, exportedAt: '2026-12-20T09:30:00.000Z', folders: [], bookmarks: [] }),
	};
}

// ---- check runner -------------------------------------------------------------------------------------------------

const checks = [];
function check(name, run, { via = 'http' } = {}) {
	checks.push({ name, run, via });
}

// Opens a fresh page with the network rule and error traps in place. Returns the page and a list of problems found.
async function preparePage(browser, origin) {
	const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
	const page = await context.newPage();
	const problems = [];
	const blocked = []; // { url, type } of every external request, all aborted
	const ownRequests = [];

	await page.addInitScript(() => {
		// Counts every <img> element put into the page, so a check can tell whether new ones were created.
		window.__imgAdded = 0;
		new MutationObserver((mutations) => {
			for (const mutation of mutations) {
				for (const node of mutation.addedNodes) {
					if (node.nodeName === 'IMG') window.__imgAdded += 1;
					if (node.querySelectorAll) window.__imgAdded += node.querySelectorAll('img').length;
				}
			}
		}).observe(document, { childList: true, subtree: true });
	});

	await page.route('**/*', (route) => {
		const request = route.request();
		const url = request.url();
		if (url.startsWith(origin) || url.startsWith('file:')) {
			ownRequests.push(url);
			return route.continue();
		}
		blocked.push({ url, type: request.resourceType() });
		return route.abort();
	});
	page.on('request', (request) => {
		if (request.url().startsWith('file:') && !ownRequests.includes(request.url())) ownRequests.push(request.url());
	});
	page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
	page.on('dialog', (dialog) => {
		problems.push(`dialog opened: ${dialog.type()} "${dialog.message()}"`);
		dialog.dismiss().catch(() => {});
	});
	page.on('console', (message) => {
		if (message.type() !== 'error') return;
		const source = message.location().url;
		const blockedImage = message.text().startsWith('Failed to load resource') && blocked.some((entry) => entry.url === source && entry.type === 'image');
		if (!blockedImage) problems.push(`console error: ${message.text()}`);
	});
	return { context, page, problems, blocked, ownRequests };
}

// Every request either went to one of the page's own files or was an aborted external image.
function networkProblems(blocked, ownRequests, origin, fileBase) {
	const found = [];
	for (const entry of blocked) if (entry.type !== 'image') found.push(`external ${entry.type} request to ${entry.url}`);
	const allowed = new Set([origin + '/', ...OWN_FILES.map((name) => origin + '/' + name), ...OWN_FILES.map((name) => fileBase + name)]);
	for (const url of ownRequests) if (!allowed.has(url.split('#')[0])) found.push(`request to something other than the page's own files: ${url}`);
	return found;
}

function withTimeout(promise, ms) {
	let timer;
	return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)))]).finally(() => clearTimeout(timer));
}

function assert(condition, message) {
	if (!condition) throw new Error(message);
}

// ---- page helpers -------------------------------------------------------------------------------------------------

const ROWS = '#list .bookmark';
const rowCount = (page) => page.locator(ROWS).count();
const visible = (page, selector) => page.locator(selector).isVisible();
const text = (page, selector) => page.locator(selector).innerText();

async function chooseFile(page, path) {
	await page.setInputFiles('#file-input', path);
}

async function waitForRows(page, count) {
	await page.waitForFunction((n) => document.querySelectorAll('#list .bookmark').length === n, count, { timeout: 10000 });
}

async function waitForMessage(page) {
	await page.locator('#load-message').waitFor({ state: 'visible', timeout: 10000 });
	return text(page, '#load-message');
}

// ---- checks -------------------------------------------------------------------------------------------------------

for (const via of ['http', 'file']) {
	const tag = via === 'file' ? 'file://: ' : '';

	check(
		`${tag}first screen shows the drop zone, Choose file and See an example`,
		async ({ page }) => {
			assert(await visible(page, '#drop-zone'), 'drop zone not visible');
			assert((await page.locator('#choose-file').innerText()).includes('Choose file'), 'no "Choose file" control');
			assert((await page.locator('#file-input').getAttribute('accept'))?.includes('.json'), 'file input does not accept .json');
			assert((await page.locator('#example').innerText()).includes('See an example'), 'no "See an example" button');
			assert(!(await visible(page, '#viewer')), 'the bookmark view is showing before anything is loaded');
			assert((await page.title()) === 'Bookmarks viewer', `title is "${await page.title()}"`);
			const search = await page.locator('meta[name="claude:search"]').getAttribute('content');
			assert(search && search.length < 600, 'claude:search meta missing or too long');
		},
		{ via },
	);

	check(
		`${tag}the example loads, is labelled as example data and shows rows`,
		async ({ page }) => {
			await page.click('#example');
			await page.locator(ROWS).first().waitFor({ timeout: 10000 });
			assert(await visible(page, '#viewer'), 'bookmark view not visible');
			assert(!(await visible(page, '#chooser')), 'chooser still visible');
			const label = page.locator('#example-label');
			assert((await label.isVisible()) && (await label.textContent()) === 'Example data', 'no visible "Example data" label');
			const rows = await rowCount(page);
			assert(rows >= 10 && rows <= 16, `expected about a dozen example rows, got ${rows}`);
			assert(/\d+ bookmarks · 3 folders · exported \d+ [A-Z][a-z]{2} \d{4}/.test(await text(page, '#summary')), `summary reads "${await text(page, '#summary')}"`);
			assert((await page.locator('#list .repost-label').count()) >= 1, 'no repost shown with a "Reposted" label');
			assert((await page.locator('#list .quoted').count()) >= 1, 'no quoted post shown');
			const badges = await page.locator('#list .badge').allInnerTexts();
			for (const wanted of [/^\d+ photos?$/, /^\d+ videos?$/, /^\d+ GIFs?$/]) assert(badges.some((badge) => wanted.test(badge)), `no media badge like ${wanted}`);
			assert((await page.locator('#list .folder-chip').count()) >= 1, 'no folder chips');
			assert((await page.locator('#list .text-toggle:visible').count()) >= 1, 'no "Show more" on the long example post');
		},
		{ via },
	);

	check(
		`${tag}a 1,000-bookmark file fills the header and shows 100 rows, more after scrolling`,
		async ({ page, files }) => {
			await chooseFile(page, files.big);
			await waitForRows(page, 100);
			const summary = await text(page, '#summary');
			assert(summary === '1,000 bookmarks · 5 folders · exported 20 Dec 2026', `summary reads "${summary}"`);
			assert(!(await visible(page, '#example-label')), 'a real file is labelled as example data');
			assert(!(await visible(page, '#partial-banner')), 'partial banner shown for a complete export');
			await page.waitForTimeout(300);
			assert((await rowCount(page)) === 100, `expected exactly 100 rows before scrolling, got ${await rowCount(page)}`);
			await page.locator('#list-end').scrollIntoViewIfNeeded();
			await waitForRows(page, 200);
		},
		{ via },
	);

	check(
		`${tag}invalid JSON shows a message`,
		async ({ page, files }) => {
			await chooseFile(page, files.invalidJson);
			const message = await waitForMessage(page);
			assert(/not valid JSON/i.test(message), `message reads "${message}"`);
			assert(await visible(page, '#drop-zone'), 'chooser not offered again');
		},
		{ via },
	);

	check(
		`${tag}post text with markup stays text; no element is created from file text`,
		async ({ page, files }) => {
			await chooseFile(page, files.big);
			await waitForRows(page, 100);
			const hostile = page.locator('#list .post-text', { hasText: '<img src=x onerror=alert(1)>' });
			assert((await hostile.count()) >= 1, 'the bookmark with <img onerror> markup is not shown as text');
			const counts = await page.evaluate(() => ({
				onerror: document.querySelectorAll('img[onerror], [onerror]').length,
				scripts: document.querySelectorAll('#list script').length,
				jsLinks: document.querySelectorAll('a[href^="javascript:" i]').length,
				badLinks: [...document.querySelectorAll('#list a')].filter((a) => !a.getAttribute('href').startsWith('https://') || a.target !== '_blank' || a.rel !== 'noopener noreferrer').length,
				links: document.querySelectorAll('#list a').length,
			}));
			assert(counts.onerror === 0, `${counts.onerror} elements with onerror`);
			assert(counts.scripts === 0, `${counts.scripts} script elements in the list`);
			assert(counts.jsLinks === 0, `${counts.jsLinks} javascript: links`);
			assert(counts.links > 0 && counts.badLinks === 0, `${counts.badLinks} of ${counts.links} links are not https with target _blank and rel noopener noreferrer`);
			assert((await page.locator('#list .post-text', { hasText: 'javascript:alert(1)' }).count()) >= 1, 'the javascript: text is not shown as text');
		},
		{ via },
	);
}

check('a file that is not an export shows a message', async ({ page, files }) => {
	await chooseFile(page, files.notExport);
	const message = await waitForMessage(page);
	assert(message.includes("doesn't look like an export from x-bookmarks-export"), `message reads "${message}"`);
	assert(!(await visible(page, '#viewer')), 'bookmark view shown for a non-export');
});

check('a file whose entries are all unreadable shows a message', async ({ page, files }) => {
	await chooseFile(page, files.allInvalid);
	const message = await waitForMessage(page);
	assert(message.includes("None of the 3 entries in this file could be read, so it doesn't look like an export from x-bookmarks-export"), `message reads "${message}"`);
	assert(message.includes('3 entries in the file could not be read as a bookmark'), 'the warning text is missing from the message');
});

check('an export with no bookmarks shows an empty state', async ({ page, files }) => {
	await chooseFile(page, files.empty);
	await page.locator('#empty').waitFor({ state: 'visible', timeout: 10000 });
	assert((await text(page, '#empty')).includes('This export has no bookmarks'), `empty state reads "${await text(page, '#empty')}"`);
	assert((await text(page, '#summary')).startsWith('0 bookmarks · 0 folders'), `summary reads "${await text(page, '#summary')}"`);
	assert((await rowCount(page)) === 0, 'rows shown for an empty export');
	assert(!(await visible(page, '#filters')) && !(await visible(page, '#no-results')), 'filter panel or "no results" message shown for an empty export');
});

check('a partial export shows the partial banner', async ({ page, files }) => {
	await chooseFile(page, files.partial);
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
	const banner = page.locator('#partial-banner');
	assert(await banner.isVisible(), 'no partial banner');
	assert((await banner.getAttribute('role')) === 'alert', 'banner is not role="alert"');
	const said = await banner.innerText();
	assert(said.includes('This is a partial export. X cut it short, so some bookmarks are missing.'), `banner reads "${said}"`);
	assert(said.includes('Rate limited by X after 40 bookmarks.'), 'banner does not include the first error message');
});

check('a schemaVersion 2 file shows a warning and still loads', async ({ page, files }) => {
	await chooseFile(page, files.newer);
	await waitForRows(page, 30);
	const notices = await text(page, '#notices');
	assert(notices.includes('export format version 2'), `notices read "${notices}"`);
});

check('"Open another file" returns to the chooser', async ({ page, files }) => {
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await page.click('#open-another');
	assert(await visible(page, '#drop-zone'), 'drop zone not shown');
	assert(!(await visible(page, '#viewer')), 'bookmark view still visible');
	assert((await rowCount(page)) === 0, 'old rows still in the page');
	await page.click('#example');
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
	assert(await visible(page, '#example-label'), 'example loads after going back');
});

check('the "Show more bookmarks" button loads the next batch', async ({ page, files }) => {
	await chooseFile(page, files.big);
	await waitForRows(page, 100);
	await page.click('#show-more');
	await waitForRows(page, 200);
});

check('dropping a file on the page loads it', async ({ page, files }) => {
	const content = readFileSync(files.small, 'utf8');
	await page.evaluate((json) => {
		const transfer = new DataTransfer();
		transfer.items.add(new File([json], 'bookmarks.json', { type: 'application/json' }));
		document.body.dispatchEvent(new DragEvent('dragover', { dataTransfer: transfer, bubbles: true, cancelable: true }));
		document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
	}, content);
	await waitForRows(page, 30);
});

check('long text is clamped with "Show more" / "Show less"; short text has no toggle', async ({ page, files }) => {
	await chooseFile(page, files.big);
	await waitForRows(page, 100);
	const long = page.locator('#list .bookmark[data-id="1790000000000000987"]'); // position 13: about 20,000 characters
	const toggle = long.locator('.text-toggle').first();
	assert(await toggle.isVisible(), 'no "Show more" on a 20,000-character post');
	const before = await long.locator('.post-text').first().evaluate((node) => node.clientHeight);
	await toggle.click();
	assert((await toggle.innerText()) === 'Show less', 'toggle does not change to "Show less"');
	assert((await toggle.getAttribute('aria-expanded')) === 'true', 'toggle aria-expanded not true');
	const after = await long.locator('.post-text').first().evaluate((node) => node.clientHeight);
	assert(after > before * 5, `text did not expand (${before}px -> ${after}px)`);
	const shortTexts = await page.evaluate(() =>
		[...document.querySelectorAll('#list .bookmark > .post-body > .post-text')]
			.filter((node) => node.textContent.length < 80)
			.map((node) => node.parentElement.querySelector(':scope > .text-toggle')?.checkVisibility() ?? false),
	);
	assert(shortTexts.length > 5, `expected short posts in the first batch, found ${shortTexts.length}`);
	assert(shortTexts.every((shown) => !shown), '"Show more" shown on a short post');
});

check('blocked avatars fall back to initials; after 5 failures no more <img> are created', async ({ page, files, blocked }) => {
	await chooseFile(page, files.big);
	await waitForRows(page, 100);
	await page.waitForFunction(() => document.querySelectorAll('#list img').length === 0, null, { timeout: 10000 });
	assert(blocked.some((entry) => entry.type === 'image'), 'no avatar image was even tried');
	const firstBatch = await page.evaluate(() => window.__imgAdded);
	assert(firstBatch > 5, `expected avatar images in the first batch, got ${firstBatch}`);
	const initials = await page.locator('#list .avatar').allTextContents(); // textContent: rows off screen are not rendered
	assert(initials.length === 100 && initials.every((value) => /^\S{1,2}$/.test(value)), 'some rows lost their initials');
	await page.click('#show-more');
	await waitForRows(page, 200);
	await page.waitForTimeout(300);
	const later = await page.evaluate(() => window.__imgAdded);
	assert(later === firstBatch, `${later - firstBatch} new <img> elements created after repeated failures`);
});

check('the example page makes no requests besides its own files', async ({ page, ownRequests, blocked, origin }) => {
	await page.click('#example');
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
	await page.click('#open-another');
	assert(blocked.length === 0, `the example page tried ${blocked.length} external request(s): ${blocked.map((entry) => `${entry.type} ${entry.url}`).join(', ')}`);
	const paths = ownRequests.map((url) => url.slice(origin.length));
	for (const name of OWN_FILES.slice(1)) assert(paths.includes('/' + name), `${name} was not loaded`);
});

// ---- filter helpers -----------------------------------------------------------------------------------------------

const number = (value) => value.toLocaleString('en');
const filtersWith = (changes = {}) => ({ ...logic.emptyFilters(), ...changes });
const fold = (value) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const handleOf = (bookmark) => (bookmark.retweetedTweet ?? bookmark).tweetBy.userName.toLowerCase();
const postTime = (bookmark) => Date.parse((bookmark.retweetedTweet ?? bookmark).createdAt);
const sameList = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// What the page should show for a set of filters, worked out here from logic.js on the same export.
function expectedFor(filters, data = BIG_DATA) {
	const shown = logic.applyFilters(data.items, filters);
	return {
		shown: shown.length,
		total: data.items.length,
		ids: logic.sortItems(shown, 'bookmarked').slice(0, 100).map((item) => String(item.id)),
		facets: logic.facetCounts(data.items, filters),
	};
}

async function waitForResultLine(page, shown, total) {
	const wanted = `${number(shown)} of ${number(total)} ${total === 1 ? 'bookmark' : 'bookmarks'}`;
	try {
		await page.waitForFunction((line) => document.getElementById('result-count').textContent === line, wanted, { timeout: 10000 });
	} catch {
		throw new Error(`the result line reads "${await text(page, '#result-count')}", expected "${wanted}"`);
	}
}

const rowIds = (page) => page.$$eval(ROWS, (nodes) => nodes.map((node) => node.dataset.id));

async function optionRows(page, group) {
	return page.$$eval(`#${group}-options .option`, (nodes) =>
		nodes.map((node) => {
			const input = node.querySelector('input');
			return { value: input.value, label: node.querySelector('.option-text').textContent, count: node.querySelector('.option-count')?.textContent ?? null, dimmed: node.classList.contains('is-empty'), disabled: input.disabled };
		}),
	);
}

const FACET_GROUPS = [['folder', 'folders'], ['kind', 'kinds'], ['media', 'media'], ['language', 'languages']];

// Every option shows the count facetCounts gives, and is dimmed exactly when that count is 0 (never disabled).
async function assertCounts(page, facets) {
	for (const [group, key] of FACET_GROUPS) {
		const rows = await optionRows(page, group);
		assert(rows.length > 0, `no ${group} options`);
		for (const row of rows) {
			assert(!row.disabled, `the ${group} option "${row.label}" is disabled`);
			if (row.count === null) continue; // the folder "All"
			const expected = Object.hasOwn(facets[key], row.value) ? facets[key][row.value] : 0;
			assert(row.count === number(expected), `${group} "${row.label}" shows ${row.count}, expected ${expected}`);
			assert(row.dimmed === (expected === 0), `${group} "${row.label}" has ${expected} results and is ${row.dimmed ? '' : 'not '}dimmed`);
		}
	}
	const authors = await optionRows(page, 'author');
	const expectedAuthors = new Map(facets.authors.map((author) => [author.handle, author.count]));
	for (const row of authors) {
		assert(row.count === number(expectedAuthors.get(row.value)), `author "${row.label}" shows ${row.count}, expected ${expectedAuthors.get(row.value)}`);
		assert(row.dimmed === (expectedAuthors.get(row.value) === 0) && !row.disabled, `author "${row.label}" is dimmed or disabled wrongly`);
	}
}

// The result line, the rows and every option count agree with what logic.js says for these filters.
async function assertResults(page, filters, data = BIG_DATA) {
	const want = expectedFor(filters, data);
	await waitForResultLine(page, want.shown, want.total);
	const ids = await rowIds(page);
	assert(JSON.stringify(ids.slice(0, 100)) === JSON.stringify(want.ids), `the rows are not the expected first ${want.ids.length} of ${want.shown}`);
	if (want.shown < 100) assert(ids.length === want.shown, `${ids.length} rows shown, expected ${want.shown}`);
	await assertCounts(page, want.facets);
	return want;
}

// The panel's controls show exactly these filters.
async function assertControls(page, filters) {
	const ui = await page.evaluate(() => {
		const checked = (name) => [...document.querySelectorAll(`#filters input[name="${name}"]:checked`)].map((input) => input.value);
		const value = (id) => document.getElementById(id).value;
		return { search: value('search'), folder: checked('folder'), authors: checked('author'), kinds: checked('kind'), media: checked('media'), languages: checked('language'), hasLinks: document.getElementById('has-links').checked, from: value('date-from'), to: value('date-to') };
	});
	assert(ui.search === filters.search, `the search box holds "${ui.search}", expected "${filters.search}"`);
	assert(sameList(ui.folder, [filters.folder ?? '']), `folder selection is ${JSON.stringify(ui.folder)}, expected ${JSON.stringify(filters.folder ?? '')}`);
	for (const [key, value] of [['authors', ui.authors], ['kinds', ui.kinds], ['media', ui.media], ['languages', ui.languages]]) assert(sameList(value, filters[key]), `${key} checked: ${JSON.stringify(value)}, expected ${JSON.stringify(filters[key])}`);
	assert(ui.hasLinks === filters.hasLinks, `has links is ${ui.hasLinks}`);
	assert(ui.from === (filters.from ?? '') && ui.to === (filters.to ?? ''), `dates are "${ui.from}" to "${ui.to}"`);
}

const chipNames = (page) => page.locator('#chips .filter-chip').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));

async function assertFocus(page, selector, after) {
	const ok = await page.locator(selector).evaluate((node) => node === document.activeElement);
	if (!ok) throw new Error(`focus left ${selector} after ${after} (now on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)})`);
}

async function loadBig(page, files) {
	await chooseFile(page, files.big);
	await waitForRows(page, 100);
	await waitForResultLine(page, 1000, 1000);
}

// ---- filter checks ------------------------------------------------------------------------------------------------

check('the source never puts markup on the page (no innerHTML, outerHTML, insertAdjacentHTML or document.write)', async () => {
	for (const name of ['app.js', 'logic.js']) {
		const found = readFileSync(join(VIEWER_DIR, name), 'utf8').match(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/g);
		assert(found === null, `${name} uses ${found?.join(', ')}`);
	}
});

for (const via of ['http', 'file']) {
	const tag = via === 'file' ? 'file://: ' : '';
	check(
		`${tag}searching narrows the result line and rows; "Clear all filters" restores them`,
		async ({ page, files }) => {
			await loadBig(page, files);
			await page.fill('#search', 'cafe');
			const want = await assertResults(page, filtersWith({ search: 'cafe' }));
			assert(want.shown > 100 && want.shown < 1000, `the search should narrow 1,000 to a few hundred, got ${want.shown}`);
			assert((await page.locator('#list mark').count()) > 0, 'no highlighted words');
			await page.click('#clear-filters');
			await assertResults(page, filtersWith());
			assert((await page.inputValue('#search')) === '', 'the search box was not emptied');
		},
		{ via },
	);
}

check('filter panel: labelled controls in order, a column beside the list when wide, stacked when narrow', async ({ page, files }) => {
	await loadBig(page, files);
	assert(await visible(page, '#filters'), 'no filter panel');
	const order = ['#search', '#filter-folder', '#filter-author', '#filter-kind', '#filter-media', '#has-links', '#filter-language', '#filter-date', '#clear-filters'];
	const tops = await Promise.all(order.map((selector) => page.locator(selector).evaluate((node) => node.getBoundingClientRect().top)));
	assert(tops.every((top, i) => i === 0 || top > tops[i - 1]), `controls are not in the order Search, Folder, Author, Type, Media, Has links, Language, Posted, Clear: ${tops.map(Math.round)}`);
	const legends = await page.locator('#filters fieldset > legend').allTextContents();
	assert(JSON.stringify(legends) === JSON.stringify(['Folder', 'Author', 'Type', 'Media', 'Language', 'Posted']), `legends are ${JSON.stringify(legends)}`);
	assert((await page.locator('label[for="search"]').textContent()) === 'Search bookmarks' && (await page.getAttribute('#search', 'type')) === 'search', 'search box is not a labelled type=search');
	assert((await page.locator('label[for="author-find"]').textContent()) === 'Find an author', 'no "Find an author" label');
	assert((await page.getAttribute('#date-from', 'type')) === 'date' && (await page.getAttribute('#date-to', 'type')) === 'date', 'dates are not date inputs');
	const unlabelled = await page.$$eval('#filters input, #filters button', (nodes) =>
		nodes.filter((node) => !(node.labels?.length > 0 || node.getAttribute('aria-label') || (node.tagName === 'BUTTON' && node.textContent.trim() !== ''))).map((node) => node.id || node.name),
	);
	assert(unlabelled.length === 0, `controls without a label: ${unlabelled.join(', ')}`);
	const folderLabels = (await optionRows(page, 'folder')).map((row) => row.label);
	assert(JSON.stringify(folderLabels) === JSON.stringify(['All', ...BIG.folders.map((folder) => folder.name), 'No folder']), `folder options are ${JSON.stringify(folderLabels)}`);
	const typeLabels = (await optionRows(page, 'kind')).map((row) => row.label);
	assert(JSON.stringify(typeLabels) === JSON.stringify(['Original posts', 'Replies', 'Quotes', 'Reposts']), `type options are ${JSON.stringify(typeLabels)}`);
	const mediaLabels = (await optionRows(page, 'media')).map((row) => row.label);
	assert(JSON.stringify(mediaLabels) === JSON.stringify(['Photo', 'Video', 'GIF']), `media options are ${JSON.stringify(mediaLabels)}`);
	const languageLabels = (await optionRows(page, 'language')).map((row) => row.label);
	assert(languageLabels.includes('English') && languageLabels.includes('Spanish'), `language options are ${JSON.stringify(languageLabels)}`);
	assert((await page.locator('label:has(#has-links) .option-count').count()) === 0, '"Has links" shows a count');
	assert(await page.locator('#clear-filters').isDisabled(), '"Clear all filters" is enabled with no filter active');
	assert(!(await visible(page, '#chips')) && !(await visible(page, '#no-results')), 'chips or "no results" shown with no filter active');
	await assertResults(page, filtersWith());

	const boxes = () => page.evaluate(() => {
		const box = (id) => document.getElementById(id).getBoundingClientRect();
		return { filters: box('filters'), results: box('results'), width: window.innerWidth, inputs: [...document.querySelectorAll('#filters input, #filters button')].map((node) => node.getBoundingClientRect().right) };
	});
	const wide = await boxes();
	assert(wide.filters.right <= wide.results.left + 1 && Math.abs(wide.filters.top - wide.results.top) < 40, 'at 1200px the filters are not a column beside the list');
	await page.setViewportSize({ width: 800, height: 900 });
	const narrow = await boxes();
	assert(narrow.filters.bottom <= narrow.results.top + 1, 'at 800px the filters are not stacked above the list');
	await page.setViewportSize({ width: 400, height: 900 });
	const phone = await boxes();
	assert(phone.filters.right <= phone.width && phone.inputs.every((right) => right <= phone.width), 'at 400px the filter panel is wider than the screen');
});

check('search is debounced: one update for a burst of typing, about 150 ms after the last key', async ({ page, files }) => {
	await loadBig(page, files);
	const seen = await page.evaluate(
		() =>
			new Promise((resolve) => {
				const line = document.getElementById('result-count');
				const updates = [];
				new MutationObserver(() => updates.push({ text: line.textContent, at: performance.now() })).observe(line, { childList: true, characterData: true, subtree: true });
				const search = document.getElementById('search');
				let lastKey = 0;
				let sameTask = null;
				for (const value of ['c', 'ca', 'caf', 'cafe']) {
					search.value = value;
					search.dispatchEvent(new Event('input', { bubbles: true }));
					lastKey = performance.now();
					sameTask = line.textContent; // read in the same task as the last keystroke
				}
				setTimeout(() => resolve({ sameTask, updates, lastKey }), 900);
			}),
	);
	assert(seen.sameTask === '1,000 of 1,000 bookmarks', `the result line changed at once, to "${seen.sameTask}"`);
	assert(seen.updates.length === 1, `${seen.updates.length} updates for one burst of typing: ${JSON.stringify(seen.updates)}`);
	const waited = seen.updates[0].at - seen.lastKey;
	assert(waited >= 140 && waited < 800, `the list updated ${Math.round(waited)} ms after the last key, expected about 150 ms`);
	await assertResults(page, filtersWith({ search: 'cafe' }));
});

check('typing in search highlights only the matching words, changes no text, and keeps focus and caret', async ({ page, files }) => {
	await loadBig(page, files);
	const search = page.locator('#search');
	await search.click();
	await search.pressSequentially('cafe', { delay: 220 }); // slower than the 150 ms debounce, so the list is rebuilt between keys
	await assertResults(page, filtersWith({ search: 'cafe' }));
	const caret = () => page.evaluate(() => ({ active: document.activeElement.id, value: document.activeElement.value, start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd }));
	let at = await caret();
	assert(at.active === 'search' && at.value === 'cafe' && at.start === 4 && at.end === 4, `after typing: ${JSON.stringify(at)}`);

	const rows = await page.$$eval('#list .bookmark > .post-body > .post-text', (nodes) => nodes.map((node) => ({ id: node.closest('.bookmark').dataset.id, text: node.textContent, marks: [...node.querySelectorAll('mark')].map((mark) => ({ text: mark.textContent, children: mark.childElementCount })) })));
	const source = new Map(BIG_DATA.items.map((item) => [String(item.id), item.x.text]));
	assert(rows.length === 100, `expected 100 rows, got ${rows.length}`);
	let withMarks = 0;
	for (const row of rows) {
		assert(row.text === source.get(row.id), `the text of ${row.id} changed`);
		assert((row.marks.length > 0) === fold(row.text).includes('cafe'), `row ${row.id}: ${row.marks.length} marks but the text ${fold(row.text).includes('cafe') ? 'has' : 'lacks'} "cafe"`);
		for (const mark of row.marks) assert(mark.children === 0 && /^(cafe)+$/.test(fold(mark.text)), `a mark holds "${mark.text}" with ${mark.children} child elements`);
		if (row.marks.length > 0) withMarks += 1;
	}
	assert(withMarks > 10, `only ${withMarks} rows have a highlight`);

	await page.evaluate(() => document.getElementById('search').setSelectionRange(0, 0));
	await page.keyboard.type('x'); // "xcafe" matches nothing, so the list is rebuilt again
	await waitForResultLine(page, 0, 1000);
	at = await caret();
	assert(at.active === 'search' && at.value === 'xcafe' && at.start === 1 && at.end === 1, `after typing in the middle: ${JSON.stringify(at)}`);
});

check('highlights sit inside links and quoted posts, split at link edges, and file text never becomes markup', async ({ page, files }) => {
	await chooseFile(page, files.links);
	await waitForRows(page, 7);
	await waitForResultLine(page, 7, 7);
	const search = async (query, wantIds) => {
		await page.fill('#search', query);
		await page.waitForFunction((words) => document.querySelector('#chips .filter-chip')?.textContent.startsWith(`Search: ${words}`), query, { timeout: 10000 }); // the result line alone cannot tell "c++" from "(" here
		await waitForResultLine(page, wantIds.length, 7);
		const ids = await rowIds(page);
		assert(JSON.stringify(ids) === JSON.stringify(wantIds), `searching "${query}" shows ${JSON.stringify(ids)}, expected ${JSON.stringify(wantIds)}`);
	};
	const shape = (id) =>
		page.locator(`${ROWS}[data-id="${id}"] > .post-body > .post-text`).evaluate((paragraph) => {
			const describe = (node) => (node.nodeType === 3 ? { text: node.textContent } : { tag: node.tagName, href: node.getAttribute('href'), kids: [...node.childNodes].map(describe) });
			return { text: paragraph.textContent, nodes: [...paragraph.childNodes].map(describe) };
		});

	await search('example', ['l1', 'l2']);
	let l1 = await shape('l1');
	assert(l1.text === 'See https://example.com/path?q=cafe for the details.', `l1 text is "${l1.text}"`);
	assert(JSON.stringify(l1.nodes) === JSON.stringify([{ text: 'See ' }, { tag: 'A', href: 'https://example.com/path?q=cafe', kids: [{ text: 'https://' }, { tag: 'MARK', href: null, kids: [{ text: 'example' }] }, { text: '.com/path?q=cafe' }] }, { text: ' for the details.' }]), `l1 is built as ${JSON.stringify(l1.nodes)}`);

	await search('visit:https', ['l2']); // one match that starts in plain text and ends inside the link
	const l2 = await shape('l2');
	assert(l2.text === 'visit:https://example.com/x now', `l2 text is "${l2.text}"`);
	assert(JSON.stringify(l2.nodes) === JSON.stringify([{ tag: 'MARK', href: null, kids: [{ text: 'visit:' }] }, { tag: 'A', href: 'https://example.com/x', kids: [{ tag: 'MARK', href: null, kids: [{ text: 'https' }] }, { text: '://example.com/x' }] }, { text: ' now' }]), `l2 is built as ${JSON.stringify(l2.nodes)}`);

	await search('cafe', ['l1', 'l3', 'l5']);
	const l3 = await page.locator(`${ROWS}[data-id="l3"]`).evaluate((row) => ({
		post: [...row.querySelectorAll(':scope > .post-body mark')].map((mark) => mark.textContent),
		quoted: [...row.querySelectorAll('.quoted mark')].map((mark) => mark.textContent),
		author: [...row.querySelectorAll('.byline .author-name mark')].map((mark) => mark.textContent),
	}));
	assert(JSON.stringify(l3) === JSON.stringify({ post: ['Café', 'CAFÉ'], quoted: ['CAFÉ'], author: ['Café'] }), `l3 highlights: ${JSON.stringify(l3)}`);
	const l5 = await shape('l5');
	assert(l5.text === 'Hostile <img src=x onerror=alert(1)> cafe', `l5 text is "${l5.text}"`);
	assert(JSON.stringify(l5.nodes) === JSON.stringify([{ text: 'Hostile <img src=x onerror=alert(1)> ' }, { tag: 'MARK', href: null, kids: [{ text: 'cafe' }] }]), `l5 is built as ${JSON.stringify(l5.nodes)}`);
	assert((await page.locator('#list img, #list [onerror]').count()) === 0, 'an element was made from hostile text');

	await search('<img/src=x/onerror=document.title=1>', ['l7']); // the matched word is itself a whole tag: it must stay text
	const l7 = await shape('l7');
	assert(JSON.stringify(l7.nodes) === JSON.stringify([{ text: 'Sneaky ' }, { tag: 'MARK', href: null, kids: [{ text: '<img/src=x/onerror=document.title=1>' }] }, { text: ' payload' }]), `l7 is built as ${JSON.stringify(l7.nodes)}`);
	assert((await page.locator('#list img, #list [onerror]').count()) === 0 && (await page.title()) === 'Bookmarks viewer', 'a tag in the matched text became an element');

	await search('c++', ['l4']); // regular expression characters match literally
	assert(JSON.stringify((await shape('l4')).nodes.filter((node) => node.tag === 'MARK').map((node) => node.kids[0].text)) === JSON.stringify(['c++']), 'c++ is not highlighted as literal text');
	await search('(', ['l4', 'l5']); // l5 has one in "alert(1)"
	const l4 = await shape('l4');
	assert(l4.nodes.find((node) => node.tag === 'A').href === 'https://en.wikipedia.org/wiki/Foo_(bar)', 'the link changed when a "(" inside it was highlighted');
	assert((await page.locator('#list mark').allTextContents()).join('') === '((((', `expected four highlighted "(", found ${await page.locator('#list mark').allTextContents()}`);
	await page.fill('#search', '   '); // only whitespace: no filter
	await page.waitForTimeout(400);
	assert((await text(page, '#result-count')) === '7 of 7 bookmarks' && !(await visible(page, '#chips')) && (await page.locator('#list mark').count()) === 0, 'a whitespace-only search filtered or highlighted');
});

check('choosing a folder filters the list; "No folder" and "All" work too', async ({ page, files }) => {
	await loadBig(page, files);
	const folder = BIG.folders[0];
	await page.getByRole('radio', { name: folder.name }).check();
	const want = await assertResults(page, filtersWith({ folder: folder.id }));
	assert(want.shown === BIG.bookmarks.filter((bookmark) => (bookmark.folderIds ?? []).includes(folder.id)).length, 'logic.js and the raw file disagree on the folder count');
	assert(want.shown > 50 && want.shown < 400, `folder count ${want.shown} looks wrong`);
	assert((await chipNames(page)).join('|') === `Remove filter: Folder ${folder.name}`, `chips: ${await chipNames(page)}`);
	assert((await text(page, '#chips .filter-chip')).includes(`Folder: ${folder.name}`), 'chip text does not name the folder');
	await page.locator('#folder-options input[value="none"]').check();
	const none = await assertResults(page, filtersWith({ folder: 'none' }));
	assert(none.shown === BIG.bookmarks.filter((bookmark) => (bookmark.folderIds ?? []).length === 0).length, 'logic.js and the raw file disagree on "No folder"');
	await page.locator('#folder-options input[value=""]').check();
	await assertResults(page, filtersWith());
	assert(!(await visible(page, '#chips')), 'a chip is left after choosing All');
});

check('selecting two authors shows both (OR); their counts and the other options follow', async ({ page, files }) => {
	await loadBig(page, files);
	const rawCount = (...handles) => BIG.bookmarks.filter((bookmark) => handles.includes(handleOf(bookmark))).length;
	await page.locator('#author-options input[value="alice"]').check();
	const one = await assertResults(page, filtersWith({ authors: ['alice'] }));
	assert(one.shown === rawCount('alice'), 'logic.js and the raw file disagree on alice');
	await page.locator('#author-options input[value="grace"]').check();
	const two = await assertResults(page, filtersWith({ authors: ['alice', 'grace'] }));
	assert(two.shown === rawCount('alice', 'grace') && two.shown > one.shown, `two authors give ${two.shown}, one gives ${one.shown}`);
	assert((await chipNames(page)).join('|') === 'Remove filter: Author Alice Archer|Remove filter: Author Grace Ünder', `chips: ${await chipNames(page)}`);
	const handles = new Set(await page.$$eval(ROWS, (nodes) => nodes.map((node) => node.querySelector('.handle')?.textContent ?? node.querySelector('.author-name').textContent)));
	assert([...handles].every((handle) => /alice|grace|Alice|Grace/.test(handle)), `rows by other authors: ${[...handles]}`);
});

check('filters of different kinds AND together while choices inside one filter OR', async ({ page, files }) => {
	await loadBig(page, files);
	await page.fill('#search', 'cafe');
	const searchOnly = await assertResults(page, filtersWith({ search: 'cafe' }));
	await page.locator('#kind-options input[value="reply"]').check();
	const withReplies = await assertResults(page, filtersWith({ search: 'cafe', kinds: ['reply'] }));
	await page.locator('#media-options input[value="photo"]').check();
	const both = await assertResults(page, filtersWith({ search: 'cafe', kinds: ['reply'], media: ['photo'] }));
	const single = (changes) => logic.applyFilters(BIG_DATA.items, filtersWith(changes));
	const orIds = new Set([...single({ search: 'cafe' }), ...single({ kinds: ['reply'] }), ...single({ media: ['photo'] })].map((item) => item.id));
	assert(both.shown > 0 && both.shown < withReplies.shown && withReplies.shown < searchOnly.shown, `AND should narrow: ${searchOnly.shown} -> ${withReplies.shown} -> ${both.shown}`);
	assert(orIds.size > searchOnly.shown, 'this data cannot tell AND from OR across filters');
	assert(both.shown !== orIds.size && both.shown < Math.min(single({ kinds: ['reply'] }).length, single({ media: ['photo'] }).length), 'results look like an OR across different filters');
	await page.locator('#kind-options input[value="quote"]').check();
	const orWithin = await assertResults(page, filtersWith({ search: 'cafe', kinds: ['reply', 'quote'], media: ['photo'] }));
	assert(orWithin.shown > both.shown, `adding a second type should widen the results: ${both.shown} -> ${orWithin.shown}`);
});

check('has links, language and the date range filter; dates are inclusive days', async ({ page, files }) => {
	await loadBig(page, files);
	await page.fill('#date-from', '2024-01-01');
	await page.fill('#date-to', '2024-12-31');
	const dated = await assertResults(page, filtersWith({ from: '2024-01-01', to: '2024-12-31' }));
	const from = Date.UTC(2024, 0, 1);
	const until = Date.UTC(2025, 0, 1);
	assert(dated.shown === BIG.bookmarks.filter((bookmark) => postTime(bookmark) >= from && postTime(bookmark) < until).length && dated.shown > 100, `date range gives ${dated.shown}`);
	assert((await chipNames(page)).join('|') === 'Remove filter: Posted 1 Jan 2024 to 31 Dec 2024', `chips: ${await chipNames(page)}`);
	await page.locator('#has-links').check();
	const linked = await assertResults(page, filtersWith({ from: '2024-01-01', to: '2024-12-31', hasLinks: true }));
	assert(linked.shown > 0 && linked.shown < dated.shown, `has links: ${dated.shown} -> ${linked.shown}`);
	await page.locator('#language-options input[value="es"]').check();
	const spanish = await assertResults(page, filtersWith({ from: '2024-01-01', to: '2024-12-31', hasLinks: true, languages: ['es'] }));
	assert(spanish.shown > 0 && spanish.shown < linked.shown, `language: ${linked.shown} -> ${spanish.shown}`);
	await page.locator('#language-options input[value="en"]').check();
	const either = await assertResults(page, filtersWith({ from: '2024-01-01', to: '2024-12-31', hasLinks: true, languages: ['es', 'en'] }));
	assert(either.shown > spanish.shown, `a second language should widen the results: ${spanish.shown} -> ${either.shown}`);
	await page.fill('#date-from', ''); // an emptied date means no limit
	await assertResults(page, filtersWith({ to: '2024-12-31', hasLinks: true, languages: ['es', 'en'] }));
	assert((await chipNames(page)).includes('Remove filter: Posted to 31 Dec 2024'), `chips: ${await chipNames(page)}`);
});

check('every active filter has a chip; removing a chip removes only that filter and restores the results', async ({ page, files }) => {
	await loadBig(page, files);
	const folder = BIG.folders[0];
	let filters = filtersWith({ search: 'notes', folder: folder.id, authors: ['alice', 'grace'], kinds: ['reply'], media: ['photo'], hasLinks: true, languages: ['en'], from: '2022-01-01', to: '2025-12-31' });
	await page.fill('#search', 'notes');
	await page.locator(`#folder-options input[value="${folder.id}"]`).check();
	await page.locator('#author-options input[value="alice"]').check();
	await page.locator('#author-options input[value="grace"]').check();
	await page.locator('#kind-options input[value="reply"]').check();
	await page.locator('#media-options input[value="photo"]').check();
	await page.locator('#has-links').check();
	await page.locator('#language-options input[value="en"]').check();
	await page.fill('#date-from', '2022-01-01');
	await page.fill('#date-to', '2025-12-31');
	await assertResults(page, filters);
	await assertControls(page, filters);
	const expectedChips = [
		'Remove filter: Search notes',
		`Remove filter: Folder ${folder.name}`,
		'Remove filter: Author Alice Archer',
		'Remove filter: Author Grace Ünder',
		'Remove filter: Type Replies',
		'Remove filter: Media Photo',
		'Remove filter: Has links',
		'Remove filter: Language English',
		'Remove filter: Posted 1 Jan 2022 to 31 Dec 2025',
	];
	assert(JSON.stringify(await chipNames(page)) === JSON.stringify(expectedChips), `chips are ${JSON.stringify(await chipNames(page))}`);
	assert((await page.locator('#clear-filters').isEnabled()) && (await visible(page, '#chips-clear')), '"Clear all" is missing while filters are active');

	const removals = [
		[`Remove filter: Folder ${folder.name}`, { folder: null }],
		['Remove filter: Language English', { languages: [] }],
		['Remove filter: Search notes', { search: '' }],
		['Remove filter: Author Alice Archer', { authors: ['grace'] }],
		['Remove filter: Posted 1 Jan 2022 to 31 Dec 2025', { from: null, to: null }],
		['Remove filter: Media Photo', { media: [] }],
		['Remove filter: Has links', { hasLinks: false }],
		['Remove filter: Type Replies', { kinds: [] }],
		['Remove filter: Author Grace Ünder', { authors: [] }],
	];
	let remaining = expectedChips.length;
	for (const [name, change] of removals) {
		await page.getByRole('button', { name, exact: true }).click();
		filters = { ...filters, ...change };
		remaining -= 1;
		await assertResults(page, filters);
		await assertControls(page, filters);
		assert((await page.locator('#chips .filter-chip').count()) === remaining, `${remaining} chips expected after removing "${name}", found ${await page.locator('#chips .filter-chip').count()}`);
		assert(await page.evaluate(() => document.activeElement !== document.body), `focus was lost after removing "${name}"`);
	}
	assert(!(await visible(page, '#chips')) && (await page.locator('#clear-filters').isDisabled()), 'chips or an enabled "Clear all filters" are left');
	await waitForResultLine(page, 1000, 1000);
});

check('"Clear all filters" (panel and chip row) resets every control and restores all bookmarks', async ({ page, files }) => {
	await loadBig(page, files);
	const folder = BIG.folders[1];
	const apply = async () => {
		await page.fill('#search', 'cafe');
		await page.locator(`#folder-options input[value="${folder.id}"]`).check();
		await page.locator('#author-options input[value="kofi"]').check();
		await page.fill('#author-find', 'ko');
		await page.locator('#has-links').check();
		await page.fill('#date-to', '2025-06-30');
		await assertResults(page, filtersWith({ search: 'cafe', folder: folder.id, authors: ['kofi'], hasLinks: true, to: '2025-06-30' }));
	};
	for (const button of ['#clear-filters', '#chips-clear']) {
		await apply();
		await page.click(button);
		await assertResults(page, filtersWith());
		await assertControls(page, filtersWith());
		assert((await page.inputValue('#author-find')) === '', `${button} left the author finder filled`);
		assert(!(await visible(page, '#chips')) && (await page.locator('#clear-filters').isDisabled()), `${button} left chips or an enabled Clear button`);
		await assertFocus(page, '#result-count', button);
	}
});

check('no matches shows a message with "Clear all filters"', async ({ page, files }) => {
	await loadBig(page, files);
	await page.fill('#search', 'qqqzzzxxx');
	await waitForResultLine(page, 0, 1000);
	assert(await visible(page, '#no-results'), 'no "no results" message');
	assert((await text(page, '#no-results')).includes('No bookmarks match these filters.'), `message reads "${await text(page, '#no-results')}"`);
	assert((await rowCount(page)) === 0 && !(await visible(page, '#list-end')), 'rows or "Show more" still shown');
	assert(await visible(page, '#filters'), 'the panel went away with the results');
	await page.click('#no-results-clear');
	await waitForResultLine(page, 1000, 1000);
	await waitForRows(page, 100);
	assert(!(await visible(page, '#no-results')) && (await page.inputValue('#search')) === '', 'the message or the search text is still there');
});

check('changing a filter while scrolled down shows the new results from their top', async ({ page, files }) => {
	await loadBig(page, files);
	await page.evaluate(() => window.scrollTo(0, 4000));
	assert((await page.evaluate(() => window.scrollY)) > 3000, 'the page did not scroll down');
	await page.locator('#kind-options input[value="reply"]').check();
	const want = await assertResults(page, filtersWith({ kinds: ['reply'] }));
	const top = await page.locator('#results').evaluate((node) => node.getBoundingClientRect().top);
	assert(want.shown > 100 && Math.abs(top) < 2, `the results start ${Math.round(top)}px from the top of the screen`);
	await assertFocus(page, '#kind-options input[value="reply"]', 'ticking a type while scrolled down');
});

check('options with no results are dimmed, not removed and not disabled', async ({ page, files }) => {
	await loadBig(page, files);
	const before = {};
	for (const [group] of [...FACET_GROUPS, ['author']]) before[group] = (await optionRows(page, group)).map((row) => row.value);
	await page.fill('#search', 'ñandú'); // Spanish: the other languages should drop to 0
	const want = await assertResults(page, filtersWith({ search: 'ñandú' }));
	const zero = Object.entries(want.facets.languages).filter(([, count]) => count === 0).map(([code]) => code);
	assert(zero.length >= 2 && want.shown > 0, `this search gives ${zero.length} empty languages`);
	const languages = await optionRows(page, 'language');
	for (const code of zero) assert(languages.find((row) => row.value === code)?.dimmed === true, `the empty language "${code}" is not dimmed`);
	assert(languages.some((row) => !row.dimmed), 'every language is dimmed');
	for (const [group] of [...FACET_GROUPS, ['author']]) assert(sameList((await optionRows(page, group)).map((row) => row.value), before[group]), `${group} options were added or removed`);
	// An empty option stays usable: choosing it gives no results rather than being blocked.
	await page.locator(`#language-options input[value="${zero[0]}"]`).check();
	await waitForResultLine(page, 0, 1000);
	assert(await visible(page, '#no-results'), 'choosing an empty option did not show the "no results" message');
});

check('author finder: 50 at most with a note, narrows as you type, selected first; focus stays', async ({ page, files }) => {
	await chooseFile(page, files.authors);
	await waitForRows(page, 100);
	await waitForResultLine(page, 120, 120);
	assert((await page.locator('#author-options input').count()) === 50, `${await page.locator('#author-options input').count()} authors listed, expected 50`);
	assert((await text(page, '#author-note')) === '70 more, keep typing to narrow', `note reads "${await text(page, '#author-note')}"`);
	await page.locator('#author-find').click();
	await page.keyboard.type('writer11');
	const narrowed = await page.locator('#author-options input').evaluateAll((nodes) => nodes.map((node) => node.value));
	assert(JSON.stringify(narrowed) === JSON.stringify(Array.from({ length: 10 }, (_, i) => `writer11${i}`)), `narrowed list is ${JSON.stringify(narrowed)}`);
	assert(!(await visible(page, '#author-note')), 'the "more" note is still shown for 10 authors');
	await assertFocus(page, '#author-find', 'typing in the author finder');
	assert((await page.inputValue('#author-find')) === 'writer11', 'the finder lost typed text');

	await page.locator('#author-options input[value="writer115"]').check();
	await waitForResultLine(page, 1, 120);
	await assertFocus(page, '#author-options input[value="writer115"]', 'ticking an author');
	assert((await rowIds(page)).join() === '9115', `rows: ${await rowIds(page)}`);
	await page.keyboard.press('Space'); // keyboard: untick it again
	await waitForResultLine(page, 120, 120);
	await assertFocus(page, '#author-options input[value="writer115"]', 'unticking an author with the keyboard');
	await page.keyboard.press('Space');
	await waitForResultLine(page, 1, 120);

	await page.fill('#author-find', ''); // every author again; the ticked one comes first
	const first = await page.locator('#author-options input').first().evaluate((node) => ({ value: node.value, checked: node.checked }));
	assert(first.value === 'writer115' && first.checked, `first author is ${JSON.stringify(first)}, expected the selected writer115`);
	assert((await page.locator('#author-options input').count()) === 50, 'not 50 authors after clearing the finder');
	await page.fill('#author-find', 'nobody-has-this-name');
	assert((await page.locator('#author-options input').count()) === 0 && (await visible(page, '#author-note')), 'no empty-list message for an unmatched author search');
});

check('ticking, choosing and typing in the panel never moves focus away from the control', async ({ page, files }) => {
	await loadBig(page, files);
	const folder = BIG.folders[2];
	const steps = [
		[`#folder-options input[value="${folder.id}"]`, 'choosing a folder'],
		['#author-options input[value="mateo"]', 'ticking an author'],
		['#kind-options input[value="quote"]', 'ticking a type'],
		['#media-options input[value="video"]', 'ticking a media kind'],
		['#has-links', 'ticking "Has links"'],
		['#language-options input[value="en"]', 'ticking a language'],
	];
	for (const [selector, what] of steps) {
		await page.locator(selector).focus();
		await page.keyboard.press('Space');
		assert(await page.locator(selector).isChecked(), `${what} did not select it`);
		await page.waitForTimeout(60);
		await assertFocus(page, selector, what);
	}
	await page.locator('#date-from').fill('2023-01-01');
	await assertFocus(page, '#date-from', 'filling the "from" date');
	await page.locator('#date-to').fill('2025-12-31');
	await assertFocus(page, '#date-to', 'filling the "to" date');
	await page.locator('#search').click();
	await page.keyboard.type('a');
	await page.waitForTimeout(400);
	await assertFocus(page, '#search', 'typing a search');
	await assertResults(page, filtersWith({ folder: folder.id, authors: ['mateo'], kinds: ['quote'], media: ['video'], hasLinks: true, languages: ['en'], from: '2023-01-01', to: '2025-12-31', search: 'a' }));
});

check('opening another file resets the filters and rebuilds the panel for the new file', async ({ page, files }) => {
	await loadBig(page, files);
	await page.fill('#search', 'cafe');
	await page.locator(`#folder-options input[value="${BIG.folders[0].id}"]`).check();
	await page.locator('#author-options input[value="alice"]').check();
	await page.fill('#author-find', 'ali');
	await page.fill('#date-from', '2024-01-01');
	await waitForResultLine(page, expectedFor(filtersWith({ search: 'cafe', folder: BIG.folders[0].id, authors: ['alice'], from: '2024-01-01' })).shown, 1000);
	await page.click('#open-another');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await waitForResultLine(page, 30, 30);
	await assertControls(page, filtersWith());
	assert((await page.inputValue('#author-find')) === '' && !(await visible(page, '#chips')) && (await page.locator('#clear-filters').isDisabled()), 'filter text, chips or the Clear button survived the new file');
	const want = await assertResults(page, filtersWith(), SMALL_DATA);
	assert(JSON.stringify(want.ids) === JSON.stringify(await rowIds(page)), 'rows are not the new file');
	const languages = (await optionRows(page, 'language')).map((row) => row.value);
	assert(sameList(languages, Object.keys(logic.facetCounts(SMALL_DATA.items, filtersWith()).languages)), `language options ${JSON.stringify(languages)} are not the new file's`);
	const authors = (await optionRows(page, 'author')).map((row) => row.value);
	assert(sameList(authors, logic.facetCounts(SMALL_DATA.items, filtersWith()).authors.map((author) => author.handle)), 'author options are not the new file\'s');
	// A pending search from the old file must not be applied to the new one.
	await page.fill('#search', 'cafe');
	await page.click('#open-another');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await page.waitForTimeout(400);
	assert((await text(page, '#result-count')) === '30 of 30 bookmarks' && (await page.inputValue('#search')) === '', 'a search typed before opening another file was applied to it');
});

check('a failure while showing a file gives a plain message, keeps the chooser reachable and the page usable', async ({ page, files, problems }) => {
	await page.evaluate(() => {
		window.__groupItems = BookmarkLogic.groupItems;
		BookmarkLogic.groupItems = () => {
			throw new Error('forced failure for the check');
		};
	});
	await chooseFile(page, files.small);
	const message = await waitForMessage(page);
	assert(message === 'Something went wrong showing this file. Try another file, or reload the page.', `message reads "${message}"`);
	assert(await visible(page, '#drop-zone') && (await page.locator('#choose-file').isEnabled()), 'the chooser is not reachable after the failure');
	assert(!(await visible(page, '#viewer')) && (await rowCount(page)) === 0, 'a half-built list is left on the page');
	assert((await page.evaluate(() => document.body.innerText.trim().length)) > 50, 'the page is blank');
	const logged = problems.filter((problem) => problem.includes('forced failure for the check'));
	assert(logged.length === 1, `expected the error to be logged once, found ${logged.length}`);
	problems.splice(0, problems.length, ...problems.filter((problem) => !logged.includes(problem))); // expected, so it does not fail the check
	await page.evaluate(() => {
		BookmarkLogic.groupItems = window.__groupItems;
	});
	await page.click('#example'); // and the page still works once the cause is gone
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
	assert(await visible(page, '#viewer') && !(await visible(page, '#load-message')), 'the example did not open after the failure');
});

// ---- main ---------------------------------------------------------------------------------------------------------

const server = await startServer();
const origin = `http://127.0.0.1:${server.address().port}`;
const fileBase = pathToFileURL(VIEWER_DIR).href;
const wanted = process.argv[2]?.toLowerCase();
const selected = wanted ? checks.filter(({ name }) => name.toLowerCase().includes(wanted)) : checks;
let tempDir;
let browser;
let failed = 0;

try {
	tempDir = mkdtempSync(join(tmpdir(), 'viewer-check-'));
	browser = await chromium.launch();
	const files = writeFiles(tempDir);
	for (const { name, run, via } of selected) {
		const prepared = await preparePage(browser, origin);
		const { context, page, problems, blocked, ownRequests } = prepared;
		let error = null;
		try {
			await withTimeout(
				(async () => {
					await page.goto(via === 'file' ? fileBase + 'index.html' : origin + '/');
					await run({ page, files, blocked, ownRequests, origin, problems });
				})(),
				CHECK_TIMEOUT_MS,
			);
		} catch (caught) {
			error = caught;
		}
		const found = [...problems, ...networkProblems(blocked, ownRequests, origin, fileBase)];
		await context.close();
		if (error || found.length > 0) {
			failed += 1;
			console.log(`FAIL ${name}: ${[error?.message.split('\n')[0], ...found].filter(Boolean).join('; ')}`);
		} else {
			console.log(`PASS ${name}`);
		}
	}
} finally {
	await browser?.close();
	server.close();
	if (tempDir) rmSync(tempDir, { recursive: true, force: true });
}

console.log(`\n${selected.length - failed} of ${selected.length} checks passed`);
process.exitCode = failed > 0 ? 1 : 0;
