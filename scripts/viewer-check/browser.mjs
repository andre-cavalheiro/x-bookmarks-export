// The static server over viewer/, the Chromium setup and the page rules every check runs under: the network rule
// (only the page's own files may be requested; external images are aborted and counted) and the error traps.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePng } from './png.mjs';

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

// ---- the fake X media server --------------------------------------------------------------------------------------
// With { fakeCdn } a check's page gets answers from X's media hosts instead of aborts: pbs.twimg.com and abs.twimg.com give a
// PNG of the size the path names ("/media/w640h360.png" is 640 by 360; DEFAULT_SIZE when it names none), video.twimg.com a
// few bytes of video/mp4. Every answer is recorded in `served`. A check makes chosen addresses fail with cdn.fail, a function of
// the address giving false (answer it), 'abort' (no answer) or an HTTP status such as 404; a failure is recorded in `refused`.
// cdn.fail can be passed as { fakeCdn: { fail } } or replaced on the returned `cdn` at any time. Every other host is aborted.

export const FAKE_IMAGE_HOSTS = ['pbs.twimg.com', 'abs.twimg.com'];
export const FAKE_VIDEO_HOST = 'video.twimg.com';
const DEFAULT_SIZE = [600, 400];
const MAX_SIDE = 4000;
// The start of an MP4 file (an ftyp box): enough to be served as video/mp4; headless Chromium cannot play anything here anyway.
const FAKE_MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0x02, 0, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32]);
const pngCache = new Map();

// The size a fake picture's path asks for, [width, height].
export function sizeFromPath(pathname) {
	const found = /w(\d{1,5})h(\d{1,5})/.exec(pathname);
	if (found === null) return DEFAULT_SIZE;
	return [Math.min(MAX_SIDE, Math.max(1, Number(found[1]))), Math.min(MAX_SIDE, Math.max(1, Number(found[2])))];
}

// A colour that is the same for the same path, so photos side by side can be told apart in a screenshot.
function colourOf(pathname) {
	let hash = 0;
	for (const character of pathname) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) | 0;
	return [64 + (hash & 0x7f), 64 + ((hash >>> 8) & 0x7f), 64 + ((hash >>> 16) & 0x7f)];
}

function fakePng(pathname) {
	const [width, height] = sizeFromPath(pathname);
	const rgb = colourOf(pathname);
	const key = `${width}x${height}:${rgb}`;
	if (!pngCache.has(key)) pngCache.set(key, makePng(width, height, rgb));
	return pngCache.get(key);
}

// Opens a fresh page with the network rule and error traps in place. Returns the page and a list of problems found. With
// { fakeCdn } X's media hosts are answered by the fake server above (`served`, `refused`, `cdn`); without it, as before, every
// external request is aborted and recorded in `blocked`.
export async function preparePage(browser, origin, { fakeCdn = false } = {}) {
	const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
	const page = await context.newPage();
	page.setDefaultTimeout(ACTION_TIMEOUT_MS);
	const problems = [];
	const blocked = []; // { url, type } of every external request, all aborted
	const ownRequests = [];
	const served = []; // { url, type } answered by the fake media server
	const refused = []; // { url, type, how } the fake media server was told to fail
	const cdn = fakeCdn ? { fail: typeof fakeCdn === 'object' && typeof fakeCdn.fail === 'function' ? fakeCdn.fail : () => false } : null;

	await page.addInitScript(() => {
		// Headless Chromium has no H.264, so no page here can really play the videos and GIFs it asks for. play() and pause() are
		// replaced by stand-ins that only record the element they were called on (window.__playback.plays and .pauses) and answer
		// as a played video would; a check that wants the real ones calls window.__playback.real.play.call(video), or puts them back
		// on HTMLMediaElement.prototype. Nothing asks for a video's bytes unless a check does that.
		const real = { play: HTMLMediaElement.prototype.play, pause: HTMLMediaElement.prototype.pause };
		window.__playback = { real, plays: [], pauses: [] };
		HTMLMediaElement.prototype.play = function () {
			window.__playback.plays.push(this);
			return Promise.resolve();
		};
		HTMLMediaElement.prototype.pause = function () {
			window.__playback.pauses.push(this);
		};
	});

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
		const { hostname, pathname } = new URL(url);
		const fakeImage = FAKE_IMAGE_HOSTS.includes(hostname);
		if (cdn !== null && url.startsWith('https://') && (fakeImage || hostname === FAKE_VIDEO_HOST)) {
			const how = cdn.fail(url);
			if (how) {
				refused.push({ url, type: request.resourceType(), how });
				return how === 'abort' ? route.abort() : route.fulfill({ status: typeof how === 'number' ? how : 404, body: '' });
			}
			served.push({ url, type: request.resourceType() });
			return fakeImage ? route.fulfill({ status: 200, contentType: 'image/png', body: fakePng(pathname) }) : route.fulfill({ status: 200, contentType: 'video/mp4', body: FAKE_MP4 });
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
		const failedOnPurpose = [...blocked.filter((entry) => entry.type === 'image'), ...refused];
		const blockedImage = message.text().startsWith('Failed to load resource') && failedOnPurpose.some((entry) => entry.url === source);
		if (!blockedImage) problems.push(`console error: ${message.text()}`);
	});
	return { context, page, problems, blocked, ownRequests, served, refused, cdn };
}

// Every request either went to one of the page's own files or was an aborted external image. A one-file page (`openedFile`,
// its file:// address) has no files of its own: the only request allowed is for the page itself. With the fake media server
// (`fakeCdn`), only its hosts may be asked at all: any other external request, an image too, is a problem.
export function networkProblems(blocked, ownRequests, origin, fileBase, openedFile = null, fakeCdn = false) {
	const found = [];
	for (const entry of blocked) if (fakeCdn || entry.type !== 'image') found.push(`external ${entry.type} request to ${entry.url}`);
	const allowed = new Set(openedFile !== null ? [openedFile] : [origin + '/', ...OWN_FILES.map((name) => origin + '/' + name), ...OWN_FILES.map((name) => fileBase + name)]);
	for (const url of ownRequests) if (!allowed.has(url.split('#')[0])) found.push(`request to something other than the page's own files: ${url}`);
	return found;
}

export function withTimeout(promise, ms) {
	let timer;
	return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)))]).finally(() => clearTimeout(timer));
}
