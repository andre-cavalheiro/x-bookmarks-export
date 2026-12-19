// Browser check for viewer/: serves the page, drives one Chromium through it with synthetic exports and prints one
// line per check. Run with `node scripts/check-viewer.mjs`; exits non-zero if any check fails. Not part of `npm test`
// (it needs a browser). Playwright is pre-installed on the machine, not a dependency of this project.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeExport } from '../test-helpers/synthetic-export.js';

const { chromium } = createRequire(import.meta.url)('playwright');

const VIEWER_DIR = fileURLToPath(new URL('../viewer/', import.meta.url));
const OWN_FILES = ['index.html', 'styles.css', 'logic.js', 'example-data.js', 'app.js'];
const CHECK_TIMEOUT_MS = 30000;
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
		big: write('big.json', makeExport({ count: 1000, seed: 1 })),
		small: write('small.json', makeExport({ count: 30, seed: 2 })),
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

check('the example page makes no requests besides its own files', async ({ page, ownRequests, origin }) => {
	await page.click('#example');
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
	await page.click('#open-another');
	const paths = ownRequests.map((url) => url.slice(origin.length));
	for (const name of OWN_FILES.slice(1)) assert(paths.includes('/' + name), `${name} was not loaded`);
});

// ---- main ---------------------------------------------------------------------------------------------------------

const server = await startServer();
const origin = `http://127.0.0.1:${server.address().port}`;
const tempDir = mkdtempSync(join(tmpdir(), 'viewer-check-'));
const fileBase = pathToFileURL(VIEWER_DIR).href;
const browser = await chromium.launch();
let failed = 0;

try {
	const files = writeFiles(tempDir);
	for (const { name, run, via } of checks) {
		const prepared = await preparePage(browser, origin);
		const { context, page, problems, blocked, ownRequests } = prepared;
		let error = null;
		try {
			await withTimeout(
				(async () => {
					await page.goto(via === 'file' ? fileBase + 'index.html' : origin + '/');
					await run({ page, files, blocked, ownRequests, origin });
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
	await browser.close();
	server.close();
	rmSync(tempDir, { recursive: true, force: true });
}

console.log(`\n${checks.length - failed} of ${checks.length} checks passed`);
process.exitCode = failed > 0 ? 1 : 0;
