// Browser check for viewer/: serves the page, drives one Chromium through it with synthetic exports and prints one
// line per check. Run with `node scripts/check-viewer.mjs` (add a word to run only the checks whose name contains it;
// a word that matches no check is an error); exits non-zero if any check fails. Not part of `npm test`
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
const OWN_FILES = ['index.html', 'styles.css', 'logic.js', 'store.js', 'example-data.js', 'app.js'];
const CHECK_TIMEOUT_MS = 30000;
const ACTION_TIMEOUT_MS = 10000; // one click, fill or wait; a control that is missing makes a check fail after this, not after Playwright's 30 s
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

// Six bookmarks that give every grouping a known set of labels: "und", a missing language, a missing date, no folder, no
// link; and hostile text in a folder name and in an author name.
function groupsExport() {
	const alice = { userName: 'alice', fullName: 'Alice Archer' };
	const post = (id, position, fullText, tweetBy, more = {}) => ({ id, position, fullText, tweetBy, ...more });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [
			{ id: '501', name: '<img src=x onerror=alert(1)> Ideas' },
			{ id: '502', name: 'Read later' },
			{ id: '503', name: 'Recipes' },
		],
		bookmarks: [
			post('g1', 0, 'First', alice, { createdAt: '2024-03-05T10:00:00.000Z', lang: 'en', likeCount: 10, folderIds: ['502'], entities: { urls: ['https://example.com/a'] } }),
			post('g2', 1, 'Second', alice, { createdAt: '2024-03-20T10:00:00.000Z', lang: 'en', likeCount: 5, folderIds: ['502', '501'], entities: { urls: ['https://example.com/b'] } }),
			post('g3', 2, 'Third', { userName: 'boris', fullName: '<b>Bold</b> Boris' }, { createdAt: '2024-02-10T10:00:00.000Z', lang: 'und', folderIds: ['503'] }),
			post('g4', 3, 'Fourth', { userName: 'carla', fullName: 'Carla Café' }, { createdAt: '2024-02-11T10:00:00.000Z', lang: 'es', entities: { urls: ['https://news.example.net/x'] } }),
			post('g5', 4, 'Fifth, almost nothing', { userName: 'dave' }),
			post('g6', 5, 'Sixth', alice, { createdAt: '2023-12-31T23:59:59.000Z', lang: 'en', folderIds: ['503'] }),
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
		groups: write('groups.json', groupsExport()),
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
	page.setDefaultTimeout(ACTION_TIMEOUT_MS);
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
	for (const name of ['app.js', 'logic.js', 'store.js']) {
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

// After a forced failure: the plain message, the chooser reachable, nothing half-built, a page that is not blank, and the
// error logged once (and removed from `problems`, since it is expected).
async function assertFailureHandled(page, problems, what) {
	const message = await waitForMessage(page);
	assert(message === 'Something went wrong showing this file. Try another file, or reload the page.', `${what}: message reads "${message}"`);
	assert((await visible(page, '#drop-zone')) && (await page.locator('#choose-file').isEnabled()), `${what}: the chooser is not reachable after the failure`);
	assert(!(await visible(page, '#viewer')) && (await rowCount(page)) === 0, `${what}: a half-built list is left on the page`);
	assert((await page.evaluate(() => document.body.innerText.trim().length)) > 50, `${what}: the page is blank`);
	const logged = problems.filter((problem) => problem.startsWith('console error:') && problem.includes('forced failure for the check'));
	assert(logged.length === 1, `${what}: expected the error to be logged once as a console error, found ${logged.length}`);
	problems.splice(0, problems.length, ...problems.filter((problem) => !logged.includes(problem))); // expected, so it does not fail the check
}

// Makes BookmarkLogic[name] throw, until restored; returns nothing. The page calls BookmarkLogic.* at the moment it needs it.
const breakLogic = (page, name) =>
	page.evaluate((fn) => {
		window.__original = { fn, original: BookmarkLogic[fn] };
		BookmarkLogic[fn] = () => {
			throw new Error('forced failure for the check');
		};
	}, name);

const restoreLogic = (page) =>
	page.evaluate(() => {
		BookmarkLogic[window.__original.fn] = window.__original.original;
	});

async function assertWorksAgain(page, what) {
	await restoreLogic(page);
	await page.click('#example'); // and the page still works once the cause is gone
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
	assert((await visible(page, '#viewer')) && !(await visible(page, '#load-message')), `${what}: the example did not open after the failure`);
}

check('a failure while showing a file gives a plain message, keeps the chooser reachable and the page usable', async ({ page, files, problems }) => {
	await breakLogic(page, 'groupItems');
	await chooseFile(page, files.small);
	await assertFailureHandled(page, problems, 'opening a file');
	await assertWorksAgain(page, 'opening a file');
});

check('a failure after a filter change gives the same plain message and keeps the chooser reachable', async ({ page, files, problems }) => {
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await breakLogic(page, 'applyFilters');
	await page.locator('#kind-options input[value="reply"]').check();
	await assertFailureHandled(page, problems, 'a filter change');
	await assertWorksAgain(page, 'a filter change');
});

check('a failure after a grouping change gives the same plain message and keeps the chooser reachable', async ({ page, files, problems }) => {
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await breakLogic(page, 'groupItems');
	await page.selectOption('#group-by', 'author');
	await assertFailureHandled(page, problems, 'a grouping change');
	await assertWorksAgain(page, 'a grouping change');
});

check('a failure while loading more rows ("Show more bookmarks") gives the same plain message', async ({ page, files, problems }) => {
	await loadBig(page, files);
	await breakLogic(page, 'linkify'); // used for every row's text, so the next batch fails
	await page.click('#show-more');
	await assertFailureHandled(page, problems, 'loading more rows');
	await assertWorksAgain(page, 'loading more rows');
});

// ---- grouping and sorting helpers -----------------------------------------------------------------------------------

const GROUP_LABELS = [['none', 'None'], ['folder', 'Folder'], ['author', 'Author'], ['month', 'Month'], ['language', 'Language'], ['domain', 'Link domain']];
const SORT_LABELS = [['bookmarked', 'Bookmarked'], ['date', 'Post date'], ['likes', 'Likes'], ['views', 'Views'], ['author', 'Author']];
const NEWEST = ['Newest first', 'Oldest first'];
const MOST = ['Most first', 'Fewest first'];
const DIRECTION_LABELS = { bookmarked: NEWEST, date: NEWEST, likes: MOST, views: MOST, author: ['A to Z', 'Z to A'] };
const FOLDER_NOTE = 'A bookmark in more than one folder is listed under each of them, so group counts can add up to more than the total.';
const BATCH = 100;

// The groups the page should show, worked out from logic.js: filter, then sort, then group.
function expectedGroups({ filters = filtersWith(), sort = 'bookmarked', reversed = false, group = 'none', data = BIG_DATA } = {}) {
	const sorted = logic.sortItems(logic.applyFilters(data.items, filters), sort, reversed);
	return logic.groupItems(sorted, group, data.folders).map((entry) => ({ key: entry.key, label: entry.label, count: entry.items.length, ids: entry.items.map((item) => String(item.id)) }));
}

// What the list holds after `budget` rows have been asked for, from the rule alone: groups are walked in order, a group's
// header is drawn when the walk reaches it, a collapsed group is a header with no rows and costs nothing from the budget.
function expectedBatch(groups, { collapsed = new Set(), budget = BATCH } = {}) {
	const headers = [];
	const rows = [];
	let left = budget;
	for (const group of groups) {
		if (left <= 0) break;
		const closed = collapsed.has(group.key);
		const shown = closed ? [] : group.ids.slice(0, left);
		headers.push({ label: group.label, count: group.count, expanded: !closed });
		rows.push(shown);
		left -= shown.length;
	}
	return { headers, rows, total: rows.reduce((sum, ids) => sum + ids.length, 0) };
}

// The list as it is in the page: one entry per group section, with its header (if any) and the ids of its rows.
const listShape = (page) =>
	page.$$eval('#list > .group', (sections) =>
		sections.map((section) => {
			const toggle = section.querySelector(':scope > h2 > button');
			return {
				label: toggle?.querySelector('.group-label')?.textContent ?? null,
				count: toggle?.querySelector('.group-count')?.textContent ?? null,
				text: toggle?.textContent ?? null,
				expanded: toggle?.getAttribute('aria-expanded') ?? null,
				ids: [...section.querySelectorAll('.bookmark')].map((row) => row.dataset.id),
			};
		}),
	);

function assertShape(shape, expected, what) {
	const brief = (value) => JSON.stringify(value).slice(0, 360);
	const seen = shape.map(({ label, count, expanded }) => ({ label, count, expanded: expanded === 'true' }));
	const want = expected.headers.map(({ label, count, expanded }) => ({ label, count: number(count), expanded }));
	assert(JSON.stringify(seen) === JSON.stringify(want), `${what}: the headers are ${brief(seen)}, expected ${brief(want)}`);
	shape.forEach((section, i) => {
		assert(section.text === `${section.label} · ${section.count}`, `${what}: the header of "${section.label}" reads "${section.text}"`);
		assert(JSON.stringify(section.ids) === JSON.stringify(expected.rows[i]), `${what}: the rows of "${section.label}" are ${brief(section.ids)}, expected ${brief(expected.rows[i])}`);
	});
}

// Waits until the page holds as many rows as expected (the next batch may arrive from scrolling), then compares.
async function assertListIs(page, expected, what) {
	try {
		await page.waitForFunction((n) => document.querySelectorAll('#list .bookmark').length === n, expected.total, { timeout: 10000 });
	} catch {
		throw new Error(`${what}: ${await rowCount(page)} rows are shown, expected ${expected.total}`);
	}
	assertShape(await listShape(page), expected, what);
}

// Asks for more rows until there are none left (the page's own button, clicked from the page so a batch that arrives
// meanwhile from scrolling cannot make the click miss).
async function loadAllRows(page) {
	for (let batches = 0; batches < 200; batches += 1) {
		if (await page.evaluate(() => document.getElementById('list-end').hidden)) return;
		await page.evaluate(() => document.getElementById('show-more').click());
	}
	throw new Error('rows keep coming');
}

const setGroup = (page, key) => page.selectOption('#group-by', key);
const setSort = (page, key) => page.selectOption('#sort-by', key);
const groupHeader = (page, index) => page.locator('#list h2 > button').nth(index);

// The first rows are the ungrouped order logic.js gives, in one section with no header.
async function assertUngrouped(page, ids, what) {
	const shape = await listShape(page);
	assert(shape.length === 1 && shape[0].label === null, `${what}: expected one section without a header, found ${shape.length} sections (${shape.map((s) => s.label)})`);
	assert(JSON.stringify(shape[0].ids.slice(0, BATCH)) === JSON.stringify(ids.slice(0, BATCH)), `${what}: the first rows are not in the expected order`);
}

// ---- grouping and sorting checks ----------------------------------------------------------------------------------

for (const via of ['http', 'file']) {
	const tag = via === 'file' ? 'file://: ' : '';

	check(
		`${tag}group and sort controls: labelled, one option per key, a direction button, defaults, beside the result line`,
		async ({ page, files }) => {
			await loadBig(page, files);
			const ui = await page.evaluate(() => {
				const options = (id) => [...document.querySelectorAll(`#${id} option`)].map((option) => [option.value, option.textContent]);
				const box = (selector) => document.querySelector(selector).getBoundingClientRect();
				const reverse = document.getElementById('sort-reverse');
				return {
					group: options('group-by'),
					sort: options('sort-by'),
					groupValue: document.getElementById('group-by').value,
					sortValue: document.getElementById('sort-by').value,
					groupLabel: document.querySelector('label[for="group-by"]')?.textContent,
					sortLabel: document.querySelector('label[for="sort-by"]')?.textContent,
					reverse: { tag: reverse.tagName, type: reverse.type, text: reverse.textContent, pressed: reverse.getAttribute('aria-pressed') },
					count: box('#result-count'),
					toolbar: box('#toolbar'),
					inFilters: document.querySelectorAll('#filters #group-by, #filters #sort-by, #filters #sort-reverse').length,
				};
			});
			assert(JSON.stringify(ui.group) === JSON.stringify(GROUP_LABELS) && JSON.stringify(ui.group.map(([key]) => key)) === JSON.stringify(logic.GROUP_KEYS), `Group by options are ${JSON.stringify(ui.group)}`);
			assert(JSON.stringify(ui.sort) === JSON.stringify(SORT_LABELS) && JSON.stringify(ui.sort.map(([key]) => key)) === JSON.stringify(logic.SORT_KEYS), `Sort by options are ${JSON.stringify(ui.sort)}`);
			assert(ui.groupLabel === 'Group by' && ui.sortLabel === 'Sort by', `select labels are "${ui.groupLabel}" and "${ui.sortLabel}"`);
			assert(ui.groupValue === 'none' && ui.sortValue === 'bookmarked', `defaults are group "${ui.groupValue}" and sort "${ui.sortValue}"`);
			assert(ui.reverse.tag === 'BUTTON' && ui.reverse.type === 'button' && ui.reverse.text === 'Newest first' && ui.reverse.pressed === 'false', `the direction button is ${JSON.stringify(ui.reverse)}`);
			assert(ui.inFilters === 0, 'the controls are inside the filter panel');
			assert(ui.count.top < ui.toolbar.bottom && ui.toolbar.top < ui.count.bottom && ui.toolbar.left > ui.count.left, 'the controls are not on the same row as the result line');
			assert((await page.getByLabel('Group by').evaluate((node) => node.id)) === 'group-by' && (await page.getByLabel('Sort by').evaluate((node) => node.id)) === 'sort-by', 'the selects are not reachable by their labels');
			assert(!(await visible(page, '#collapse-all')) && !(await visible(page, '#expand-all')) && !(await visible(page, '#group-note')), '"Collapse all", "Expand all" or the folder note show with no grouping');
			assert((await page.locator('#list h2').count()) === 0, 'a group header shows with no grouping');

			await setGroup(page, 'folder');
			assert((await visible(page, '#collapse-all')) && (await visible(page, '#expand-all')), '"Collapse all" and "Expand all" are missing while grouped');
			assert((await text(page, '#collapse-all')) === 'Collapse all' && (await text(page, '#expand-all')) === 'Expand all', 'the buttons are not named "Collapse all" and "Expand all"');
			await setGroup(page, 'author');
			assert((await visible(page, '#collapse-all')) && (await visible(page, '#expand-all')), '"Collapse all" and "Expand all" are missing while grouped by author');
			await setGroup(page, 'none');
			assert(!(await visible(page, '#collapse-all')) && !(await visible(page, '#expand-all')), '"Collapse all" and "Expand all" stay after grouping is turned off');

			await setGroup(page, 'folder'); // a phone: the controls wrap under the result line and stay on screen
			await page.setViewportSize({ width: 400, height: 900 });
			const phone = await page.evaluate(() => {
				const box = (selector) => document.querySelector(selector).getBoundingClientRect();
				const reach = [...document.querySelectorAll('#toolbar select, #toolbar button')].map((node) => node.getBoundingClientRect()).reduce((most, rect) => Math.max(most, rect.right), 0);
				return { count: box('#result-count'), toolbar: box('#toolbar'), reach, width: window.innerWidth, scroll: document.documentElement.scrollWidth };
			});
			assert(phone.toolbar.top >= phone.count.bottom - 1, 'at 400px the controls do not wrap under the result line');
			assert(phone.reach <= phone.width && phone.scroll <= phone.width, `at 400px the controls reach ${Math.round(phone.reach)}px of ${phone.width}px (page ${phone.scroll}px wide)`);
		},
		{ via },
	);
}

check('every grouping shows the groups, counts, order and rows logic.js gives; every header is reachable; the folder note only for Folder', async ({ page, files }) => {
	await loadBig(page, files);
	await setSort(page, 'likes'); // not the file's order, so a grouping that skips the sort is caught
	for (const key of logic.GROUP_KEYS) {
		await setGroup(page, key);
		const groups = expectedGroups({ group: key, sort: 'likes' });
		assert((await visible(page, '#group-note')) === (key === 'folder'), `the folder note is ${key === 'folder' ? 'missing' : 'shown'} when grouping by ${key}`);
		if (key === 'folder') assert((await text(page, '#group-note')) === FOLDER_NOTE, `the note reads "${await text(page, '#group-note')}"`);
		if (key === 'none') {
			await assertUngrouped(page, groups[0].ids, 'no grouping');
			continue;
		}
		assert(groups.length >= 3, `grouping by ${key} gives only ${groups.length} groups in this file`);
		assertShape(await listShape(page), expectedBatch(groups), `${key}: first 100 rows`);
		await loadAllRows(page);
		const all = expectedBatch(groups, { budget: Infinity });
		assertShape(await listShape(page), all, `${key}: every row`);
		assert(all.headers.length === groups.length, `${key}: not every group got a header`);
	}
});

check('sorting by each key, both directions: the order logic.js gives, and the direction button says which way', async ({ page, files }) => {
	await loadBig(page, files);
	const all = BIG_DATA.items;
	for (const [key, label] of SORT_LABELS) {
		await setSort(page, key); // the previous round ended reversed, so this also shows that a new key starts at its own default direction
		const [forward, backward] = DIRECTION_LABELS[key];
		let button = await page.locator('#sort-reverse').evaluate((node) => ({ text: node.textContent, pressed: node.getAttribute('aria-pressed') }));
		assert(button.text === forward && button.pressed === 'false', `sorting by ${label}: the button reads ${JSON.stringify(button)}, expected "${forward}" and not pressed`);
		await assertUngrouped(page, logic.sortItems(all, key, false).map((item) => String(item.id)), `sort ${key}`);
		await page.click('#sort-reverse');
		button = await page.locator('#sort-reverse').evaluate((node) => ({ text: node.textContent, pressed: node.getAttribute('aria-pressed') }));
		assert(button.text === backward && button.pressed === 'true', `sorting by ${label} reversed: the button reads ${JSON.stringify(button)}, expected "${backward}" and pressed`);
		await assertUngrouped(page, logic.sortItems(all, key, true).map((item) => String(item.id)), `sort ${key} reversed`);
		assert(await page.locator('#sort-reverse').evaluate((node) => node === document.activeElement), `focus left the direction button after reversing ${label}`);
		if (key === 'author') {
			await page.click('#sort-reverse'); // and back again
			await assertUngrouped(page, logic.sortItems(all, key, false).map((item) => String(item.id)), 'sort author, reversed twice');
			assert((await text(page, '#sort-reverse')) === 'A to Z', 'the button did not go back to "A to Z"');
		}
	}
	assert(JSON.stringify(logic.sortItems(all, 'likes', false).map((i) => i.id)) !== JSON.stringify(logic.sortItems(all, 'likes', true).map((i) => i.id)), 'reversing makes no difference in this data');
});

check('a reversed sort puts bookmarks without the value last, in every sort, across all 1,000 rows', async ({ page, files }) => {
	await loadBig(page, files);
	const hasValue = {
		bookmarked: (item) => Number.isFinite(item.position),
		date: (item) => item.x.ts !== null,
		likes: (item) => Number.isFinite(item.x.post.likeCount),
		views: (item) => Number.isFinite(item.x.post.viewCount),
		author: (item) => item.x.authorName !== '',
	};
	for (const [key] of SORT_LABELS) {
		const missing = BIG_DATA.items.filter((item) => !hasValue[key](item)).length;
		if (key !== 'author') assert(missing > 20 && missing < 500, `${key}: this file has ${missing} bookmarks without the value, which cannot show where they sort`); // every author here has a name
		await setSort(page, key);
		for (const reversed of [false, true]) {
			if (reversed) await page.click('#sort-reverse');
			await loadAllRows(page);
			const ids = await rowIds(page);
			const want = logic.sortItems(BIG_DATA.items, key, reversed);
			assert(ids.length === 1000 && JSON.stringify(ids) === JSON.stringify(want.map((item) => String(item.id))), `${key}${reversed ? ' reversed' : ''}: the 1,000 rows are not in the order logic.js gives`);
			const tail = missing === 0 ? [] : want.slice(-missing);
			assert(tail.every((item) => !hasValue[key](item)) && want.slice(0, 1000 - missing).every((item) => hasValue[key](item)), `${key}${reversed ? ' reversed' : ''}: logic.js does not put the ${missing} bookmarks without a value last`);
		}
	}
});

for (const via of ['http', 'file']) {
	const tag = via === 'file' ? 'file://: ' : '';

	check(
		`${tag}group headers collapse and expand their rows; Collapse all / Expand all; Enter and Space work; state survives a filter and ends with a new grouping`,
		async ({ page, files }) => {
			await loadBig(page, files);
			await setGroup(page, 'folder');
			const groups = expectedGroups({ group: 'folder' });
			assert(groups.length === 6 && groups[0].count >= BATCH, `folder groups are ${groups.map((g) => `${g.label} ${g.count}`)}`);
			assertShape(await listShape(page), expectedBatch(groups), 'folder grouping');
			assert((await groupHeader(page, 0).evaluate((node) => node.closest('h2') !== null && node.tagName === 'BUTTON')) === true, 'the header is not a button inside a heading');

			await groupHeader(page, 0).click(); // collapse the first group: its rows go, the next group's come
			const first = (await listShape(page))[0];
			assert(first.expanded === 'false' && first.ids.length === 0 && first.text === `${groups[0].label} · ${number(groups[0].count)}`, `the collapsed header is ${JSON.stringify(first)}`);
			await assertListIs(page, expectedBatch(groups, { collapsed: new Set([groups[0].key]) }), 'first group collapsed');
			await groupHeader(page, 0).click(); // and expand it again
			await assertListIs(page, expectedBatch(groups), 'first group expanded again');

			const heading = page.locator('#list h2 > button').first();
			await heading.focus(); // keyboard: Enter collapses, Space expands, focus stays on the header
			await page.keyboard.press('Enter');
			assert((await heading.getAttribute('aria-expanded')) === 'false' && (await listShape(page))[0].ids.length === 0, 'Enter did not collapse the group');
			assert(await heading.evaluate((node) => node === document.activeElement), 'focus left the header after Enter');
			await page.keyboard.press('Space');
			assert((await heading.getAttribute('aria-expanded')) === 'true', 'Space did not expand the group');
			assert(await heading.evaluate((node) => node === document.activeElement), 'focus left the header after Space');
			await assertListIs(page, expectedBatch(groups), 'after Enter and Space');

			await page.click('#collapse-all'); // every group is a header, none has rows, and no "more" is offered
			await assertListIs(page, expectedBatch(groups, { collapsed: new Set(groups.map((g) => g.key)) }), 'Collapse all');
			assert((await page.locator('#list h2').count()) === groups.length && !(await visible(page, '#list-end')), `Collapse all shows ${await page.locator('#list h2').count()} headers of ${groups.length}`);
			await groupHeader(page, 2).click(); // one group opened from the collapsed list shows its rows
			await assertListIs(page, expectedBatch(groups, { collapsed: new Set(groups.filter((g, i) => i !== 2).map((g) => g.key)) }), 'one group opened after Collapse all');
			await page.click('#expand-all');
			await assertListIs(page, expectedBatch(groups), 'Expand all');
			assert(await page.locator('#expand-all').evaluate((node) => node === document.activeElement), 'focus left "Expand all"');

			await groupHeader(page, 0).click(); // collapsed state survives a filter change...
			const replies = filtersWith({ kinds: ['reply'] });
			await page.locator('#kind-options input[value="reply"]').check();
			await waitForResultLine(page, expectedFor(replies).shown, 1000);
			const filtered = expectedGroups({ group: 'folder', filters: replies });
			assert(filtered.some((g) => g.key === groups[0].key) && filtered[0].count < groups[0].count, 'the filter should keep the collapsed group but make it smaller');
			await assertListIs(page, expectedBatch(filtered, { collapsed: new Set([groups[0].key]) }), 'a filter change with a collapsed group');
			await setGroup(page, 'author'); // ...and is gone once the grouping changes
			await setGroup(page, 'folder');
			await assertListIs(page, expectedBatch(filtered), 'back to folders after changing the grouping');
		},
		{ via },
	);
}

check('collapsed groups take no rows from the 100-row batch, whether a sort or a filter rebuilds the list', async ({ page, files }) => {
	await loadBig(page, files);
	await setGroup(page, 'author');
	const groups = expectedGroups({ group: 'author' });
	assert(groups[0].count + groups[1].count > BATCH && groups[1].count < BATCH, `author groups are ${groups.map((g) => g.count)}`);
	await groupHeader(page, 0).click();
	await groupHeader(page, 1).click(); // two groups, together more than a batch, are closed
	const closed = new Set([groups[0].key, groups[1].key]);
	await assertListIs(page, expectedBatch(groups, { collapsed: closed }), 'two groups collapsed');
	await setSort(page, 'likes'); // the list is rebuilt: still closed, and 100 rows from the groups after them
	const byLikes = expectedGroups({ group: 'author', sort: 'likes' });
	const wanted = expectedBatch(byLikes, { collapsed: closed });
	assert(wanted.total === BATCH, `expected a full batch, got ${wanted.total}`);
	await assertListIs(page, wanted, 'rebuilt after a sort change');
	const replies = filtersWith({ kinds: ['reply'] });
	await page.locator('#kind-options input[value="reply"]').check();
	await waitForResultLine(page, expectedFor(replies).shown, 1000);
	const filtered = expectedGroups({ group: 'author', sort: 'likes', filters: replies });
	await assertListIs(page, expectedBatch(filtered, { collapsed: closed }), 'rebuilt after a filter change');
	await loadAllRows(page);
	assertShape(await listShape(page), expectedBatch(filtered, { collapsed: closed, budget: Infinity }), 'every row, two groups collapsed');
});

check('grouping works with filters: header counts follow them; changing the grouping keeps filters, chips, sort; changing a filter keeps grouping and sort', async ({ page, files }) => {
	await loadBig(page, files);
	await page.fill('#search', 'cafe');
	await setGroup(page, 'folder');
	await setSort(page, 'views');
	await page.click('#sort-reverse');
	const cafe = filtersWith({ search: 'cafe' });
	await waitForResultLine(page, expectedFor(cafe).shown, 1000);
	let groups = expectedGroups({ filters: cafe, group: 'folder', sort: 'views', reversed: true });
	await assertListIs(page, expectedBatch(groups), 'search + folders');
	await loadAllRows(page);
	const everything = expectedBatch(groups, { budget: Infinity });
	assertShape(await listShape(page), everything, 'search + folders, every row');
	const unfiltered = expectedGroups({ group: 'folder' });
	assert(groups.every((g) => g.count < unfiltered.find((u) => u.key === g.key).count), 'the header counts did not shrink with the search');
	assert(groups.reduce((sum, g) => sum + g.count, 0) > expectedFor(cafe).shown, 'this data cannot show that a bookmark is listed under each of its folders');

	await setGroup(page, 'author'); // the filter, its chip and the sort stay
	assert((await chipNames(page)).join('|') === 'Remove filter: Search cafe' && (await page.inputValue('#search')) === 'cafe', 'the search or its chip went away when the grouping changed');
	assert((await text(page, '#result-count')) === `${number(expectedFor(cafe).shown)} of 1,000 bookmarks`, `the result line reads "${await text(page, '#result-count')}"`);
	assert((await page.inputValue('#sort-by')) === 'views' && (await page.getAttribute('#sort-reverse', 'aria-pressed')) === 'true', 'the sort changed with the grouping');
	groups = expectedGroups({ filters: cafe, group: 'author', sort: 'views', reversed: true });
	await assertListIs(page, expectedBatch(groups), 'search + authors');

	await page.locator('#kind-options input[value="reply"]').check(); // a filter change keeps grouping and sort
	const both = filtersWith({ search: 'cafe', kinds: ['reply'] });
	await waitForResultLine(page, expectedFor(both).shown, 1000);
	assert((await page.inputValue('#group-by')) === 'author' && (await page.inputValue('#sort-by')) === 'views' && (await text(page, '#sort-reverse')) === 'Fewest first', 'the grouping or sort was reset by a filter change');
	await assertListIs(page, expectedBatch(expectedGroups({ filters: both, group: 'author', sort: 'views', reversed: true })), 'search + type + authors');

	await page.fill('#search', 'qqqzzzxxx'); // nothing matches: the message, no headers
	await waitForResultLine(page, 0, 1000);
	assert((await visible(page, '#no-results')) && (await page.locator('#list h2').count()) === 0 && (await rowCount(page)) === 0, 'headers or rows are shown with no match');
	assert((await page.inputValue('#group-by')) === 'author', 'the grouping was reset by an empty result');
	await page.click('#no-results-clear');
	await waitForResultLine(page, 1000, 1000);
	assert((await page.inputValue('#group-by')) === 'author' && (await listShape(page)).length > 0, 'the grouping was lost after clearing the filters');
});

check('grouped lists load 100 rows first and 100 more on scroll or "Show more bookmarks", and every header is reachable', async ({ page, files }) => {
	await loadBig(page, files);
	await setGroup(page, 'author');
	const groups = expectedGroups({ group: 'author' });
	await assertListIs(page, expectedBatch(groups), 'first batch');
	await page.waitForTimeout(300);
	assert((await rowCount(page)) === BATCH, `${await rowCount(page)} rows before scrolling, expected ${BATCH}`);
	assert((await page.locator('#list h2').count()) < groups.length, 'every header was drawn before the rows were');
	await page.locator('#list-end').scrollIntoViewIfNeeded();
	await assertListIs(page, expectedBatch(groups, { budget: 2 * BATCH }), 'after scrolling');
	await page.waitForTimeout(300);
	assert((await rowCount(page)) === 2 * BATCH, 'scrolling once loaded more than one batch');
	await page.evaluate(() => document.getElementById('show-more').click()); // from the page: a real click would scroll it into view and let scrolling load a batch too
	await assertListIs(page, expectedBatch(groups, { budget: 3 * BATCH }), 'after "Show more bookmarks"');
	await loadAllRows(page);
	assertShape(await listShape(page), expectedBatch(groups, { budget: Infinity }), 'every row');
	assert((await page.locator('#list h2').count()) === groups.length && !(await visible(page, '#list-end')), 'a header is missing after every row was loaded');
});

check('changing sort or grouping recomputes no facet counts, keeps focus on the control, and brings the results top into view', async ({ page, files }) => {
	await loadBig(page, files);
	await page.evaluate(() => {
		window.__facetCalls = 0;
		const original = BookmarkLogic.facetCounts;
		BookmarkLogic.facetCounts = (...args) => {
			window.__facetCalls += 1;
			return original(...args);
		};
	});
	const snapshot = async () => JSON.stringify([await text(page, '#result-count'), ...(await Promise.all([...FACET_GROUPS.map(([group]) => group), 'author'].map((group) => optionRows(page, group))))]);
	const before = await snapshot();
	const steps = [
		['#group-by', () => setGroup(page, 'folder'), 'choosing a grouping'],
		['#sort-by', () => setSort(page, 'likes'), 'choosing a sort'],
		['#sort-reverse', () => page.click('#sort-reverse'), 'reversing the sort'],
		['#collapse-all', () => page.click('#collapse-all'), 'Collapse all'],
		['#expand-all', () => page.click('#expand-all'), 'Expand all'],
		['#list h2 > button >> nth=0', () => groupHeader(page, 0).click(), 'collapsing a group'],
		['#group-by', () => setGroup(page, 'none'), 'turning grouping off'],
	];
	for (const [selector, act, what] of steps) {
		if (selector.endsWith('-by')) await page.focus(selector); // a person using a select has focused it; Playwright's selectOption does not
		await act();
		await assertFocus(page, selector, what);
	}
	assert((await page.evaluate(() => window.__facetCalls)) === 0, `facetCounts was called ${await page.evaluate(() => window.__facetCalls)} times by sorting and grouping`);
	assert((await snapshot()) === before, 'the option counts or the result line changed with sorting and grouping');
	await page.locator('#kind-options input[value="reply"]').check();
	await waitForResultLine(page, expectedFor(filtersWith({ kinds: ['reply'] })).shown, 1000);
	assert((await page.evaluate(() => window.__facetCalls)) >= 1, 'a filter change did not call facetCounts, so the counter above proves nothing');

	for (const [id, value] of [['group-by', 'author'], ['sort-by', 'date'], ['group-by', 'month']]) {
		await page.evaluate(() => window.scrollTo(0, 3000)); // a change arriving while the list is scrolled far down
		assert((await page.evaluate(() => window.scrollY)) > 2000, 'the page did not scroll down');
		await page.evaluate(([selectId, to]) => {
			const select = document.getElementById(selectId);
			select.value = to;
			select.dispatchEvent(new Event('change', { bubbles: true }));
		}, [id, value]);
		const top = await page.locator('#results').evaluate((node) => node.getBoundingClientRect().top);
		assert(Math.abs(top) < 2, `after changing ${id} the results start ${Math.round(top)}px from the top of the screen`);
	}
	await page.evaluate(() => window.scrollTo(0, 3000));
	await page.evaluate(() => document.getElementById('sort-reverse').click());
	assert(Math.abs(await page.locator('#results').evaluate((node) => node.getBoundingClientRect().top)) < 2, 'reversing the sort did not bring the results top into view');
});

check('labels: "Undetermined", "Unknown", "No folder" and "No link" last; file text in labels stays text', async ({ page, files }) => {
	await chooseFile(page, files.groups);
	await waitForRows(page, 6);
	const data = logic.loadExport(groupsExport()).data;
	const want = {
		folder: ['Read later', 'Recipes', '<img src=x onerror=alert(1)> Ideas', 'No folder'],
		author: ['Alice Archer (@alice)', '<b>Bold</b> Boris (@boris)', '@dave', 'Carla Café (@carla)'],
		month: ['March 2024', 'February 2024', 'December 2023', 'Unknown'],
		language: ['English', 'Spanish', 'Undetermined', 'Unknown'],
		domain: ['example.com', 'news.example.net', 'No link'],
	};
	for (const [key, labels] of Object.entries(want)) {
		await setGroup(page, key);
		const shape = await listShape(page);
		assert(JSON.stringify(shape.map((s) => s.label)) === JSON.stringify(labels), `grouping by ${key} gives ${JSON.stringify(shape.map((s) => s.label))}`);
		assertShape(shape, expectedBatch(expectedGroups({ group: key, data })), `${key} (small file)`);
		assert((await page.locator('#list h2 *:not(button):not(span)').count()) === 0 && (await page.locator('#list img, #list b, #list [onerror]').count()) === 0, `file text became markup in the ${key} headers`);
	}
	await setGroup(page, 'folder');
	assert((await page.locator('#list h2 >> nth=2').textContent()) === '<img src=x onerror=alert(1)> Ideas · 1', 'the folder name with markup is not shown as text');
	assert((await page.locator('#list .folder-chip', { hasText: '<img src=x onerror=alert(1)> Ideas' }).count()) >= 1, 'the folder chip of that bookmark is not text either');
});

check('opening another file resets sort, grouping and collapsed groups', async ({ page, files }) => {
	await loadBig(page, files);
	await setGroup(page, 'folder');
	await setSort(page, 'likes');
	await page.click('#sort-reverse');
	await groupHeader(page, 0).click();
	assert((await page.getAttribute('#sort-reverse', 'aria-pressed')) === 'true' && (await text(page, '#sort-reverse')) === 'Fewest first', 'the setup did not reverse the sort');
	await page.click('#open-another');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	const ui = await page.evaluate(() => ({
		group: document.getElementById('group-by').value,
		sort: document.getElementById('sort-by').value,
		button: document.getElementById('sort-reverse').textContent,
		pressed: document.getElementById('sort-reverse').getAttribute('aria-pressed'),
		headers: document.querySelectorAll('#list h2').length,
		actions: document.getElementById('collapse-all').checkVisibility() || document.getElementById('expand-all').checkVisibility(),
		note: document.getElementById('group-note').checkVisibility(),
	}));
	assert(ui.group === 'none' && ui.sort === 'bookmarked' && ui.button === 'Newest first' && ui.pressed === 'false' && ui.headers === 0 && !ui.actions && !ui.note, `the controls after a new file: ${JSON.stringify(ui)}`);
	await assertUngrouped(page, logic.sortItems(SMALL_DATA.items, 'bookmarked').map((item) => String(item.id)), 'a new file');
	await setGroup(page, 'folder'); // the old collapsed group does not carry over
	const groups = expectedGroups({ group: 'folder', data: SMALL_DATA });
	assertShape(await listShape(page), expectedBatch(groups), 'a new file grouped by folder');
	assert((await page.locator('#list h2 > button[aria-expanded="false"]').count()) === 0, 'a group of the new file starts collapsed');
});

// ---- keeping the file in the browser --------------------------------------------------------------------------------
// IndexedDB lasts across reloads inside one Playwright context, and every check gets a fresh context, so each check
// starts with nothing stored.

const KEEP_LABEL = 'Keep this file in this browser for next time';
const SAVED_STATUS = 'Saved in this browser.';
const SAVED_LINE = 'A file is saved in this browser.';
const summaryOf = (data) => {
	const bookmarks = data.items.length;
	const folders = data.folders.length;
	return `${number(bookmarks)} ${bookmarks === 1 ? 'bookmark' : 'bookmarks'} · ${folders} ${folders === 1 ? 'folder' : 'folders'} · exported ${logic.formatUtcDate(data.meta.exportedAt)}`;
};
const BIG_SUMMARY = summaryOf(BIG_DATA);
const SMALL_SUMMARY = summaryOf(SMALL_DATA);

// What the keep control shows right now.
const keepUi = (page) =>
	page.evaluate(() => {
		const status = document.getElementById('keep-status');
		return {
			control: document.getElementById('keep').checkVisibility(),
			checked: document.getElementById('keep-file').checked,
			status: status.checkVisibility() ? status.textContent.trim() : '',
			forget: document.getElementById('forget-file').checkVisibility(),
		};
	});

async function assertKeepUi(page, expected, what) {
	const ui = await keepUi(page);
	for (const [key, value] of Object.entries(expected)) assert(ui[key] === value, `${what}: the keep control shows ${JSON.stringify(ui)}, expected ${key} ${JSON.stringify(value)}`);
}

// Ticks the box and waits until "Saved in this browser." shows.
async function keepIt(page) {
	await page.click('#keep-file');
	await page.waitForFunction((saved) => document.getElementById('keep-status').textContent.trim() === saved, SAVED_STATUS);
}

// The text stored in the browser, read straight from IndexedDB (null when there is none), so a check does not depend on the
// page's own code for what it asserts about it.
const storedText = (page) =>
	page.evaluate(
		() =>
			new Promise((resolve) => {
				const open = indexedDB.open('x-bookmarks-viewer');
				open.onupgradeneeded = () => open.transaction.abort(); // there is no such database yet: do not create it
				open.onerror = () => resolve(null);
				open.onsuccess = () => {
					const db = open.result;
					if (!db.objectStoreNames.contains('files')) {
						db.close();
						resolve(null);
						return;
					}
					const get = db.transaction('files').objectStore('files').get('last-export');
					get.onsuccess = () => {
						db.close();
						resolve(get.result ?? null);
					};
					get.onerror = () => {
						db.close();
						resolve(null);
					};
				};
			}),
	);

async function waitForStored(page, expected, what) {
	const deadline = Date.now() + 5000;
	for (;;) {
		const now = await storedText(page);
		if (now === expected) return;
		if (Date.now() > deadline) throw new Error(`${what}: the stored text is ${now === null ? 'empty' : `${now.length} characters`}, expected ${expected === null ? 'nothing' : `${expected.length} characters`}`);
		await page.waitForTimeout(50);
	}
}

// Puts `value` where the viewer keeps its file, as an older visit or another version might have left it.
const seedStored = (page, value) =>
	page.evaluate(
		(stored) =>
			new Promise((resolve, reject) => {
				const open = indexedDB.open('x-bookmarks-viewer', 1);
				open.onupgradeneeded = () => open.result.createObjectStore('files');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const db = open.result;
					const transaction = db.transaction('files', 'readwrite');
					transaction.objectStore('files').put(stored, 'last-export');
					transaction.oncomplete = () => {
						db.close();
						resolve();
					};
					transaction.onerror = () => reject(transaction.error);
				};
			}),
		value,
	);

// After a reload: lets the startup restore run its course, so "nothing was restored" can be asserted.
async function settleRestore(page) {
	await page.evaluate(() => BookmarkStore.load());
	await page.waitForTimeout(250);
}

// Slows the store's calls from the next page load on, by wrapping BookmarkStore as store.js assigns it.
const slowStore = (page, { load = 0, save = 0 }) =>
	page.addInitScript(
		(delays) => {
			let real;
			const later = (fn, ms) => (...args) => new Promise((resolve) => setTimeout(resolve, ms)).then(() => fn(...args));
			Object.defineProperty(globalThis, 'BookmarkStore', {
				configurable: true,
				get: () => real,
				set: (value) => {
					real = { ...value, load: later(value.load, delays.load), save: later(value.save, delays.save) };
				},
			});
		},
		{ load, save },
	);

// Makes IndexedDB fail in one way, on the next page load.
const breakIndexedDb = (page, mode) =>
	page.addInitScript((how) => {
		const answers = (handler) => () => {
			const request = {};
			setTimeout(() => request[handler]?.(new Event(handler)), 0);
			return request;
		};
		if (how === 'no-indexeddb') Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });
		else if (how === 'throws') indexedDB.open = () => { throw new DOMException('refused by the check', 'SecurityError'); };
		else if (how === 'open-error') indexedDB.open = answers('onerror');
		else if (how === 'blocked') indexedDB.open = answers('onblocked');
		else if (how === 'never') indexedDB.open = () => ({}); // a request that never answers
		else if (how === 'quota-throws') IDBObjectStore.prototype.put = function () { throw new DOMException('refused by the check', 'QuotaExceededError'); };
		else if (how === 'quota-aborts') {
			const put = IDBObjectStore.prototype.put; // the real put, then the transaction fails the way a full disk makes it fail
			IDBObjectStore.prototype.put = function (...args) {
				const request = put.apply(this, args);
				queueMicrotask(() => this.transaction.abort());
				return request;
			};
		}
	}, mode);

check('keep: the control sits in the viewer header, off by default, with its note; nothing is stored unasked; the example has none', async ({ page, files }) => {
	assert(!(await visible(page, '#saved-file')), 'the chooser offers a saved file when nothing was saved');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	const box = page.getByLabel(KEEP_LABEL);
	assert(await box.isVisible(), `no checkbox labelled "${KEEP_LABEL}"`);
	assert((await page.locator('#viewer-header #keep-file').count()) === 1, 'the control is not in the viewer header');
	assert((await box.getAttribute('type')) === 'checkbox', 'the control is not a checkbox');
	assert((await text(page, '#keep')).includes('Stored only in this browser.'), `the note is missing: "${await text(page, '#keep')}"`);
	await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'a file just opened');
	assert((await storedText(page)) === null, 'a file was stored without being asked');
	await page.reload();
	await settleRestore(page);
	assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file that was never kept');
	await page.click('#example');
	await page.locator(ROWS).first().waitFor();
	assert(!(await visible(page, '#keep')) && !(await visible(page, '#keep-file')), 'the example offers to be kept');
});

check('keep: ticking saves the file ("Saved in this browser." and Forget); a reload restores the same export with filters, sort and grouping at their defaults', async ({ page, files }) => {
	await loadBig(page, files);
	await page.fill('#search', 'cafe');
	await waitForResultLine(page, logic.applyFilters(BIG_DATA.items, filtersWith({ search: 'cafe' })).length, 1000);
	await setSort(page, 'likes');
	await setGroup(page, 'author');
	await keepIt(page);
	await assertKeepUi(page, { control: true, checked: true, status: SAVED_STATUS, forget: true }, 'after keeping');
	assert((await storedText(page)) === readFileSync(files.big, 'utf8'), 'the stored text is not the file as it was chosen');
	await page.reload();
	await waitForRows(page, 100);
	await waitForResultLine(page, 1000, 1000);
	assert((await text(page, '#summary')) === BIG_SUMMARY, `the restored header reads "${await text(page, '#summary')}"`);
	assert(!(await visible(page, '#chooser')) && !(await visible(page, '#load-message')), 'the chooser or a message shows next to the restored file');
	await assertKeepUi(page, { control: true, checked: true, status: SAVED_STATUS, forget: true }, 'after a reload');
	const arrangement = await page.evaluate(() => ({ search: document.getElementById('search').value, sort: document.getElementById('sort-by').value, group: document.getElementById('group-by').value }));
	assert(arrangement.search === '' && arrangement.sort === 'bookmarked' && arrangement.group === 'none', `the restored file did not start from the defaults: ${JSON.stringify(arrangement)}`);
	assert(!(await visible(page, '#example-label')), 'a restored file is labelled as example data');
});

check('keep: a restored file goes through the usual path: the partial banner and the schema warning come back', async ({ page, files }) => {
	await chooseFile(page, files.partial);
	await waitForRows(page, 40);
	await keepIt(page);
	await page.reload();
	await waitForRows(page, 40);
	const said = await text(page, '#partial-banner');
	assert(said.includes('This is a partial export.') && said.includes('Rate limited by X after 40 bookmarks.'), `the restored partial export shows "${said}"`);
	await page.click('#open-another');
	await chooseFile(page, files.newer);
	await waitForRows(page, 30);
	await keepIt(page);
	await page.reload();
	await waitForRows(page, 30);
	assert((await text(page, '#notices')).includes('export format version 2'), `the restored file shows notices "${await text(page, '#notices')}"`);
});

check('keep: a file that is not ticked is not restored; opening and leaving a file stores nothing', async ({ page, files }) => {
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await page.reload();
	await settleRestore(page);
	assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')) && !(await visible(page, '#load-message')), 'a reload did not show the plain chooser');
	assert((await storedText(page)) === null, 'a file was stored without being kept');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await page.click('#keep-file');
	await page.click('#keep-file'); // ticked, then unticked again
	await page.waitForTimeout(300);
	await page.reload();
	await settleRestore(page);
	assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a file that was unticked again was restored');
	await waitForStored(page, null, 'after ticking and unticking');
});

check('keep: "Forget" and unticking clear the stored file, untick the box, hide the status, and a reload shows the chooser', async ({ page, files }) => {
	const small = readFileSync(files.small, 'utf8');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await keepIt(page);
	await page.click('#forget-file');
	await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after Forget');
	await assertFocus(page, '#keep-file', 'Forget');
	await waitForStored(page, null, 'after Forget');
	assert((await rowCount(page)) === 30, 'forgetting closed the file that is open');
	await page.reload();
	await settleRestore(page);
	assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file that was forgotten');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await keepIt(page); // keeping again works after forgetting
	await waitForStored(page, small, 'after keeping again');
	await page.click('#keep-file'); // unticking does the same as Forget
	await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after unticking');
	await assertFocus(page, '#keep-file', 'unticking');
	await waitForStored(page, null, 'after unticking');
	await page.reload();
	await settleRestore(page);
	assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file that was unticked');
});

check('keep: opening a different file unticks the box while the old file stays stored, until the new one is kept', async ({ page, files }) => {
	const small = readFileSync(files.small, 'utf8');
	const big = readFileSync(files.big, 'utf8');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await keepIt(page);
	await page.click('#open-another');
	await chooseFile(page, files.big);
	await waitForRows(page, 100);
	await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'a different file opened');
	assert((await storedText(page)) === small, 'opening another file changed what is stored');
	await page.reload();
	await waitForRows(page, 30);
	assert((await text(page, '#summary')) === SMALL_SUMMARY, 'a reload did not restore the file that was kept');
	await assertKeepUi(page, { control: true, checked: true, status: SAVED_STATUS, forget: true }, 'the old file restored');
	await page.click('#open-another');
	await page.click('#example');
	await page.locator(ROWS).first().waitFor();
	assert(!(await visible(page, '#keep')), 'the example offers to be kept');
	assert((await storedText(page)) === small, 'opening the example changed what is stored');
	await page.click('#open-another');
	await chooseFile(page, files.big);
	await waitForRows(page, 100);
	await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'the example left');
	await keepIt(page);
	assert((await storedText(page)) === big, 'keeping the new file did not replace the old one');
	await page.reload();
	await waitForRows(page, 100);
	assert((await text(page, '#summary')) === BIG_SUMMARY, 'a reload did not restore the file that was kept last');
});

check('keep: on the chooser, a saved file is offered with "Open it" and "Forget"', async ({ page, files }) => {
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await keepIt(page);
	await page.click('#open-another');
	assert((await text(page, '#saved-file')).includes(SAVED_LINE), `the chooser line reads "${await text(page, '#saved-file')}"`);
	assert((await page.locator('#saved-file button').allInnerTexts()).join('|') === 'Open it|Forget', 'the saved file line lacks its "Open it" and "Forget" buttons');
	assert((await page.locator('#drop-zone ~ #saved-file').count()) === 1, 'the saved file line is not under the drop zone');
	await page.click('#open-saved');
	await waitForRows(page, 30);
	await assertKeepUi(page, { control: true, checked: true, status: SAVED_STATUS, forget: true }, 'opened from the chooser');
	assert(!(await visible(page, '#saved-file')), 'the saved line is still showing next to the open file');
	await page.click('#open-another');
	await page.click('#forget-saved');
	assert(!(await visible(page, '#saved-file')), 'the saved line stays after Forget');
	await assertFocus(page, '#choose-file', 'Forget on the chooser');
	await waitForStored(page, null, 'Forget on the chooser');
	await page.reload();
	await settleRestore(page);
	assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file that was forgotten on the chooser');
});

check('keep: stored text that is not JSON, or not an export, is forgotten silently and the chooser shows', async ({ page }) => {
	const notExports = [
		['{"bookmarks": [ {"id": "1", ', 'cut-off JSON'],
		['', 'an empty string'],
		['null', 'null'],
		['"just a string"', 'a JSON string'],
		['[]', 'an array'],
		['{"hello":"world","items":[1,2,3]}', 'an object that is not an export'],
		['{"schemaVersion":1,"complete":true,"bookmarks":[1,"two",{"fullText":"no id"}]}', 'an export whose entries are all unreadable'],
	];
	for (const [value, what] of notExports) {
		await seedStored(page, value);
		await page.reload();
		await waitForStored(page, null, what);
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), `${what}: the chooser is not showing`);
		assert(!(await visible(page, '#load-message')) && (await text(page, '#load-message')) === '', `${what}: a message was shown`);
		assert(!(await visible(page, '#saved-file')), `${what}: the chooser still offers a saved file`);
	}
});

check('keep: a restore that finishes late does not replace a file chosen, or the example opened, meanwhile; the chooser is not delayed', async ({ page, files }) => {
	const small = readFileSync(files.small, 'utf8');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await keepIt(page);
	await slowStore(page, { load: 1500 });
	await page.reload({ waitUntil: 'domcontentloaded' });
	assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'the chooser is not showing while the restore is pending');
	await chooseFile(page, files.big);
	await waitForRows(page, 100);
	await page.waitForTimeout(2200); // the restore finishes about 1.5 s after the page started
	assert((await text(page, '#summary')) === BIG_SUMMARY, `a late restore replaced the chosen file: the header reads "${await text(page, '#summary')}"`);
	await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after the late restore');
	assert((await storedText(page)) === small, 'the stored file changed');
	await page.click('#open-another');
	assert(await visible(page, '#saved-file'), 'the file found by the late restore is not offered on the chooser');
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.click('#example');
	await page.locator(ROWS).first().waitFor();
	await page.waitForTimeout(2200);
	assert((await visible(page, '#example-label')) && !(await visible(page, '#keep')), 'a late restore replaced the example');
	await page.reload({ waitUntil: 'domcontentloaded' }); // and with nothing in its way, the restore does switch to the file
	assert(await visible(page, '#drop-zone'), 'the chooser is not showing while the restore is pending');
	await waitForRows(page, 30);
	assert((await text(page, '#summary')) === SMALL_SUMMARY, 'the restore did not open the kept file');
});

check('keep: a save that finishes after another file was opened, or after the box was unticked, does not mark what is on screen as kept', async ({ page, files }) => {
	const big = readFileSync(files.big, 'utf8');
	await slowStore(page, { save: 1000 });
	await page.reload();
	await chooseFile(page, files.big);
	await waitForRows(page, 100);
	await page.click('#keep-file'); // the save takes a second
	await page.click('#open-another');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	await page.waitForTimeout(1500);
	await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'the save of the previous file finished');
	assert((await text(page, '#summary')) === SMALL_SUMMARY, 'the file on screen changed');
	assert((await storedText(page)) === big, 'the save of the previous file did not complete');
	await page.click('#keep-file');
	await page.click('#keep-file'); // unticked before the save finished
	await page.waitForTimeout(1500);
	await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'the box was unticked before the save finished');
});

for (const mode of ['no-indexeddb', 'throws', 'open-error', 'blocked', 'never', 'quota-throws', 'quota-aborts']) {
	check(`keep: when storage fails (${mode}), loading still works, nothing is shown, the box ends unticked, and the store never rejects`, async ({ page, files, problems }) => {
		await breakIndexedDb(page, mode);
		await page.reload({ waitUntil: 'domcontentloaded' });
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#load-message')) && !(await visible(page, '#saved-file')), 'the chooser is not showing at once, or shows a message');
		const started = Date.now();
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		assert(Date.now() - started < 2000, `opening a file took ${Date.now() - started} ms: it waited for storage`);
		assert(!(await visible(page, '#load-message')) && (await text(page, '#notices')) === '', 'something was shown about storage when a file opened');
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'a file just opened');
		const ticked = Date.now();
		await page.click('#keep-file');
		if (mode === 'never') {
			await assertKeepUi(page, { checked: true, status: '' }, 'a save that has not answered yet');
			assert(!(await visible(page, '#load-message')), 'a message shows while the save is pending');
		}
		await page.waitForFunction(() => !document.getElementById('keep-file').checked, null, { timeout: 4500 });
		const took = Date.now() - ticked;
		assert(mode !== 'never' || took > 1500, `the box was unticked after ${took} ms, before the store could have given up waiting`);
		assert(took < 4200, `the box was unticked only after ${took} ms`);
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after the failed save');
		assert(!(await visible(page, '#load-message')) && (await text(page, '#notices')) === '' && (await rowCount(page)) === 30, 'the failed save showed a message or disturbed the file');
		const direct = await page.evaluate(() => {
			const outcome = (name, call) => call().then((value) => [name, value === undefined ? 'undefined' : value], (error) => [`${name} rejected`, String(error)]);
			return Promise.all([outcome('save', () => BookmarkStore.save('text')), outcome('load', () => BookmarkStore.load()), outcome('forget', () => BookmarkStore.forget())]);
		});
		assert(JSON.stringify(direct) === JSON.stringify([['save', false], ['load', null], ['forget', 'undefined']]), `the store answered ${JSON.stringify(direct)}`);
		assert(problems.length === 0, `problems: ${problems.join('; ')}`);
	});
}

check('keep: without BookmarkStore the page works as before and offers no keep control', async ({ page, files }) => {
	await page.route('**/store.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
	await page.reload();
	assert((await page.evaluate(() => typeof BookmarkStore)) === 'undefined', 'BookmarkStore is still defined');
	assert((await visible(page, '#drop-zone')) && !(await visible(page, '#load-message')), 'the chooser is not showing');
	await chooseFile(page, files.small);
	await waitForRows(page, 30);
	assert(!(await visible(page, '#keep')), 'the keep control shows with no storage behind it');
	await page.click('#open-another');
	assert(!(await visible(page, '#saved-file')), 'the saved file line shows with no storage behind it');
	await page.click('#example');
	await page.locator(ROWS).first().waitFor();
});

check('keep: BookmarkStore saves one text under one key, replaces it, never rejects, closes its connection, and uses no other storage', async ({ page }) => {
	const run = await page.evaluate(async () => {
		const out = {};
		out.first = await BookmarkStore.save('first');
		out.loaded = await BookmarkStore.load();
		out.second = await BookmarkStore.save('second');
		out.replaced = await BookmarkStore.load();
		out.notText = await BookmarkStore.save(42);
		out.still = await BookmarkStore.load();
		out.forgot = (await BookmarkStore.forget()) === undefined;
		out.gone = await BookmarkStore.load();
		out.forgotAgain = (await BookmarkStore.forget()) === undefined;
		return out;
	});
	assert(JSON.stringify(run) === JSON.stringify({ first: true, loaded: 'first', second: true, replaced: 'second', notText: false, still: 'second', forgot: true, gone: null, forgotAgain: true }), `the store answered ${JSON.stringify(run)}`);
	await page.evaluate(() => BookmarkStore.save('kept text'));
	assert((await storedText(page)) === 'kept text', 'the text is not stored under the key "last-export" in the "files" store of "x-bookmarks-viewer"');
	const shape = await page.evaluate(async () => {
		const databases = await indexedDB.databases();
		const db = await new Promise((resolve) => {
			const open = indexedDB.open('x-bookmarks-viewer');
			open.onsuccess = () => resolve(open.result);
		});
		const stores = [...db.objectStoreNames];
		const keys = await new Promise((resolve) => {
			const request = db.transaction('files').objectStore('files').getAllKeys();
			request.onsuccess = () => resolve(request.result);
		});
		db.close();
		const deleted = await new Promise((resolve) => {
			const request = indexedDB.deleteDatabase('x-bookmarks-viewer'); // "blocked" means a connection was left open
			request.onblocked = () => resolve(true);
			request.onsuccess = () => resolve(false);
			request.onerror = () => resolve('error');
		});
		return { databases: databases.map((entry) => `${entry.name}@${entry.version}`), stores, keys, blocked: deleted, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie, caches: await caches.keys() };
	});
	assert(JSON.stringify(shape) === JSON.stringify({ databases: ['x-bookmarks-viewer@1'], stores: ['files'], keys: ['last-export'], blocked: false, local: 0, session: 0, cookie: '', caches: [] }), `the storage looks like ${JSON.stringify(shape)} (blocked: true means a connection was left open)`);
});

check('keep: the source keeps only the file text, in IndexedDB: no localStorage, sessionStorage, cookies or cache storage', async () => {
	for (const name of ['app.js', 'store.js']) {
		const found = readFileSync(join(VIEWER_DIR, name), 'utf8').match(/localStorage|sessionStorage|document\.cookie|caches\.|cookieStore|navigator\.storage/g);
		assert(found === null, `${name} uses ${found?.join(', ')}`);
	}
});

check(
	'file://: keep: keeping works or fails silently; the page loads and nothing fails',
	async ({ page, files }) => {
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await page.click('#keep-file');
		await page.waitForFunction((saved) => document.getElementById('keep-status').textContent.trim() === saved || !document.getElementById('keep-file').checked, SAVED_STATUS, { timeout: 5000 });
		const ui = await keepUi(page);
		assert(ui.checked ? ui.status === SAVED_STATUS && ui.forget : ui.status === '' && !ui.forget, `the keep control shows ${JSON.stringify(ui)}`);
		assert(!(await visible(page, '#load-message')), 'a message was shown');
		await page.reload();
		if (ui.checked) await waitForRows(page, 30);
		else await settleRestore(page);
		assert(ui.checked ? (await rowCount(page)) === 30 : await visible(page, '#drop-zone'), `after a reload the page shows neither the kept file nor the chooser (kept: ${ui.checked})`);
	},
	{ via: 'file' },
);

// ---- main ---------------------------------------------------------------------------------------------------------

const wanted = process.argv[2]?.toLowerCase();
const selected = wanted ? checks.filter(({ name }) => name.toLowerCase().includes(wanted)) : checks;
if (selected.length === 0) {
	console.error(`No check has "${process.argv[2]}" in its name, so nothing was run. Run without a name to run every check.`);
	process.exit(1);
}
const server = await startServer();
const origin = `http://127.0.0.1:${server.address().port}`;
const fileBase = pathToFileURL(VIEWER_DIR).href;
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
