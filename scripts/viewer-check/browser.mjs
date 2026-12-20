// The static server over viewer/, the Chromium setup and the page rules every check runs under: the network rule
// (only the page's own files may be requested; external images are aborted and counted) and the error traps.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const { chromium } = createRequire(import.meta.url)('playwright'); // not a dependency of this project: install it where Node can find it (see the README's maintainer note)

export const VIEWER_DIR = fileURLToPath(new URL('../../viewer/', import.meta.url));
export const OWN_FILES = ['index.html', 'styles.css', 'logic.js', 'store.js', 'example-data.js', 'app.js'];
export const CHECK_TIMEOUT_MS = 30000;
const ACTION_TIMEOUT_MS = 10000; // one click, fill or wait; a control that is missing makes a check fail after this, not after Playwright's 30 s

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' };

// ---- static server over viewer/ ---------------------------------------------------------------------------------

export function startServer() {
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

// Opens a fresh page with the network rule and error traps in place. Returns the page and a list of problems found.
export async function preparePage(browser, origin) {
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

// Every request either went to one of the page's own files or was an aborted external image. A one-file page (`openedFile`,
// its file:// address) has no files of its own: the only request allowed is for the page itself.
export function networkProblems(blocked, ownRequests, origin, fileBase, openedFile = null) {
	const found = [];
	for (const entry of blocked) if (entry.type !== 'image') found.push(`external ${entry.type} request to ${entry.url}`);
	const allowed = new Set(openedFile !== null ? [openedFile] : [origin + '/', ...OWN_FILES.map((name) => origin + '/' + name), ...OWN_FILES.map((name) => fileBase + name)]);
	for (const url of ownRequests) if (!allowed.has(url.split('#')[0])) found.push(`request to something other than the page's own files: ${url}`);
	return found;
}

export function withTimeout(promise, ms) {
	let timer;
	return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)))]).finally(() => clearTimeout(timer));
}
