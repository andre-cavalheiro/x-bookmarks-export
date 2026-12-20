import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, stat, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { Rettiwt } from 'rettiwt-api';
import { toApiKey } from '../src/credentials.js';
import { run } from '../src/cli.js';
import { buildViewerHtml } from '../src/viewer-html.js';
import { fakeX, rawTweet, LONG_TEXT } from '../test-helpers/fixtures.js';

const failure = (status, message = `X said ${status}`) => Object.assign(new Error(message), { status });

const tweets = [rawTweet({ id: '1003', longText: LONG_TEXT }), rawTweet({ id: '1002' }), rawTweet({ id: '1001' })];
const folders = [{ id: 'f1', name: 'Read later', tweetIds: ['1003'] }];

const SECRET_COOKIES = 'auth_token=SECRETAUTH; ct0=SECRETCSRF; twid=u%3D42';
const exists = (path) => access(path).then(() => true, () => false);

const VIEWER_DIR = new URL('../viewer/', import.meta.url).pathname;
const DATA_OPEN = '<script type="application/json" id="embedded-export">';

/** The export inside a generated page, read the way a browser reads it: the text up to the first "</script". */
function embeddedExport(html) {
	const start = html.indexOf(DATA_OPEN);
	assert.notEqual(start, -1, 'the page has an embedded export');
	const from = start + DATA_OPEN.length;
	return JSON.parse(html.slice(from, html.indexOf('</script', from)));
}

/** An opener that records what it was asked to open (and whether the page already existed by then). */
function recordingOpener(behaviour = async () => {}) {
	const calls = [];
	return {
		calls,
		openBrowser: async (path) => {
			calls.push({ path, existed: await exists(path) });
			return behaviour(path);
		},
	};
}

/** Runs the CLI against a real Rettiwt whose network call is replaced by fakeX. */
async function runCli(
	argv,
	{ env = { API_KEY: SECRET_COOKIES }, x = fakeX({ tweets, bookmarkIds: ['1003', '1002', '1001'], folders }), getKey, details, outName = 'bookmarks.json', prepare, ...deps } = {},
) {
	const dir = await mkdtemp(join(tmpdir(), 'x-bookmarks-export-'));
	await prepare?.(dir);
	const out = [];
	const err = [];
	const createdWith = [];
	const result = await run({
		argv: ['--delay', '0', '--out', join(dir, outName), ...argv],
		env,
		getKey,
		stdout: { write: (text) => out.push(text) },
		stderr: { write: (text) => err.push(text) },
		createRettiwt: (apiKey) => {
			createdWith.push(apiKey);
			const rettiwt = new Rettiwt({ apiKey });
			rettiwt.user.request = x.request;
			rettiwt.user.details = details ?? (async () => ({ userName: 'alice' }));
			return rettiwt;
		},
		versions: { tool: '1.2.3', rettiwt: '7.2.0' },
		exportOptions: { sleep: async () => {}, retryDelaysMs: [] },
		...deps,
	});
	return {
		code: result,
		out: out.join(''),
		err: err.join(''),
		dir,
		file: join(dir, outName),
		html: join(dir, 'bookmarks.html'),
		partial: join(dir, 'bookmarks.partial.json'),
		partialHtml: join(dir, 'bookmarks.partial.html'),
		createdWith,
		x,
	};
}

/** The rate-limit failure that makes an export stop after its first page. */
const rateLimited = () =>
	fakeX({
		tweets,
		bookmarkIds: ['1003', '1002', '1001'],
		failWhen: (resource, args) => (resource === 'USER_BOOKMARKS' && args.cursor ? failure(429, 'Rate limit exceeded') : undefined),
	});

/** Everything a run left in its folder, as text. */
async function allFilesIn(dir) {
	const names = await readdir(dir);
	return Promise.all(names.map((name) => readFile(join(dir, name), 'utf8')));
}

test('writes everything to the file you name and exits cleanly', async () => {
	const { code, file, out } = await runCli([]);

	assert.equal(code, 0);
	const saved = JSON.parse(await readFile(file, 'utf8'));
	assert.equal(saved.complete, true);
	assert.deepEqual(saved.bookmarks.map((b) => b.id), ['1003', '1002', '1001']);
	assert.equal(saved.bookmarks[0].fullText, LONG_TEXT);
	assert.deepEqual(saved.bookmarks[0].folderIds, ['f1']);
	assert.deepEqual(saved.folders, [{ id: 'f1', name: 'Read later', bookmarkCount: 1 }]);
	assert.equal(saved.source.toolVersion, '1.2.3');
	assert.match(out, /Logged in as @alice/);
	assert.match(out, /Saved 3 bookmarks and 1 folder/);
});

test('turns pasted cookies into the key Rettiwt expects', async () => {
	const { createdWith } = await runCli([]);

	assert.equal(Buffer.from(createdWith[0], 'base64').toString(), 'auth_token=SECRETAUTH;ct0=SECRETCSRF;twid=u%3D42;');
});

test('asks for the key when it is not in the environment', async () => {
	let asked = 0;
	const { code, createdWith } = await runCli([], { env: {}, getKey: async () => (asked++, SECRET_COOKIES) });

	assert.equal(code, 0);
	assert.equal(asked, 1);
	assert.equal(createdWith.length, 1);
});

test('explains what to do when there is no key and nobody to ask', async () => {
	const { code, err, file } = await runCli([], { env: {} });

	assert.equal(code, 2);
	assert.match(err, /API_KEY/);
	assert.equal(await exists(file), false);
});

test('explains the problem when the key is malformed', async () => {
	const { code, err, x } = await runCli([], { env: { API_KEY: 'hello world' } });

	assert.equal(code, 2);
	assert.match(err, /doesn't look like/);
	assert.equal(x.requests.length, 0);
});

test('neither the output nor any file it writes, the page included, contains the key or the cookies', async () => {
	const opener = recordingOpener();
	const complete = await runCli(['--open'], { openBrowser: opener.openBrowser });
	const partial = await runCli(['--open'], { x: rateLimited(), openBrowser: opener.openBrowser });

	// What the test passed in, taken apart: each cookie's value, the raw string, and the key Rettiwt is given.
	const cookieValues = SECRET_COOKIES.split(';').map((cookie) => cookie.trim().split('=').slice(1).join('='));
	const key = toApiKey(SECRET_COOKIES);
	const secrets = [SECRET_COOKIES, ...cookieValues, key, key.slice(0, 20)];
	assert.deepEqual(cookieValues, ['SECRETAUTH', 'SECRETCSRF', 'u%3D42'], 'the test knows what the secrets are');

	for (const run of [complete, partial]) {
		assert.equal(run.createdWith[0], key);
		const everything = [run.out, run.err, ...(await allFilesIn(run.dir))].join('\n');
		for (const secret of secrets) assert.ok(!everything.includes(secret), `output or a file contained ${secret}`);
	}
	assert.ok((await readFile(complete.html, 'utf8')).includes(DATA_OPEN), 'the page was checked, and it has the data in it');
	assert.ok((await readFile(partial.partialHtml, 'utf8')).includes(DATA_OPEN), 'the partial page was checked too');
	for (const call of opener.calls) for (const secret of secrets) assert.ok(!call.path.includes(secret));
});

test('stops with a clear message when X rejects the login', async () => {
	const { code, err, x, file } = await runCli([], { details: async () => { throw failure(401); } });

	assert.equal(code, 1);
	assert.match(err, /rejected/i);
	assert.match(err, /new key|fresh/i);
	assert.equal(x.requests.length, 0);
	assert.equal(await exists(file), false);
});

test('mentions the HTTP status only once when X already put it in the message', async () => {
	const { err } = await runCli([], { details: async () => { throw failure(401, 'Request failed with status code 401'); } });

	assert.equal(err.match(/401/g).length, 1, err);
});

test('carries on, with a warning, when the login check fails for some other reason', async () => {
	const { code, out, file } = await runCli([], { details: async () => { throw failure(500, 'X is having a moment'); } });

	assert.equal(code, 0);
	assert.match(out, /could not check/i);
	assert.equal(JSON.parse(await readFile(file, 'utf8')).bookmarks.length, 3);
});

test('saves a separate partial file, and fails, when the export could not be finished', async () => {
	const { code, file, partial, err } = await runCli([], { x: rateLimited() });

	assert.equal(code, 1);
	assert.equal(await exists(file), false, 'must not leave something that looks like a finished export');
	const saved = JSON.parse(await readFile(partial, 'utf8'));
	assert.equal(saved.complete, false);
	assert.equal(saved.bookmarks.length, 2);
	assert.match(err, /Rate limit exceeded/);
	assert.match(err, /partial/i);
});

test('suggests a smaller page size when X says the request was bad', async () => {
	const x = fakeX({ tweets, bookmarkIds: ['1003'], failWhen: (resource) => (resource === 'USER_BOOKMARKS' ? failure(400) : undefined) });

	const { code, err } = await runCli([], { x });

	assert.equal(code, 1);
	assert.match(err, /--page-size 20/);
});

test('does not suggest a smaller page size for unrelated failures', async () => {
	const x = fakeX({ tweets, bookmarkIds: ['1003'], failWhen: (resource) => (resource === 'USER_BOOKMARKS' ? failure(429) : undefined) });

	const { err } = await runCli([], { x });

	assert.doesNotMatch(err, /--page-size/);
});

test('shows progress as it goes', async () => {
	const { out } = await runCli([]);

	assert.match(out, /Bookmarks: 2 so far/);
	assert.match(out, /Bookmarks: 3 so far/);
	assert.match(out, /Folder "Read later": 1 so far/);
});

test('uses the page size you ask for', async () => {
	const { x } = await runCli(['--page-size', '40']);

	assert.ok(x.requests.filter((r) => r.resource === 'USER_BOOKMARKS').every((r) => r.count === 40));
});

test('rejects a page size that is not a sensible number', async () => {
	for (const bad of ['abc', '0', '101']) {
		const { code, err } = await runCli(['--page-size', bad]);
		assert.equal(code, 2, `page size ${bad}`);
		assert.match(err, /page-size/);
	}
});

test('prints help', async () => {
	const { code, out } = await runCli(['--help']);

	assert.equal(code, 0);
	assert.match(out, /--out/);
	assert.match(out, /API_KEY/);
});

test('help mentions --open and the one-click page, and no longer sends you to an artifact', async () => {
	const { out } = await runCli(['--help']);

	assert.match(out, /--open/);
	assert.match(out, /bookmarks\.html/);
	assert.match(out, /partial\.html/);
	assert.doesNotMatch(out, /claude\.ai/);
	assert.doesNotMatch(out, /Drop /);
});

test('a complete export also writes bookmarks.html next to the JSON, with that same export inside', async () => {
	const { code, out, err, file, html, dir } = await runCli([]);

	assert.equal(code, 0);
	assert.deepEqual((await readdir(dir)).sort(), ['bookmarks.html', 'bookmarks.json']);
	const exportText = await readFile(file, 'utf8');
	const page = await readFile(html, 'utf8');
	assert.deepEqual(embeddedExport(page), JSON.parse(exportText));
	assert.equal(embeddedExport(page).bookmarks[0].fullText, LONG_TEXT);
	assert.equal(page, buildViewerHtml({ viewerDir: VIEWER_DIR, exportText }), 'the page is the viewer, built from the saved JSON text');

	const lines = out.split('\n');
	const saved = lines.findIndex((line) => line.startsWith('Saved '));
	assert.notEqual(saved, -1, out);
	assert.equal(lines[saved], `Saved 3 bookmarks and 1 folder to ${file}.`);
	assert.equal(lines[saved + 1], `Open your bookmarks: ${resolve(html)}`);
	for (const text of [out, err]) {
		assert.doesNotMatch(text, /claude\.ai/);
		assert.doesNotMatch(text, /View your bookmarks/);
		assert.doesNotMatch(text, /Drop /);
	}
	assert.equal(err, '');
});

test('the page keeps hostile text in the export as plain text inside the data', async () => {
	const hostile = '</script><!-- \u2028 <img src=x onerror=alert(1)>';
	const x = fakeX({ tweets: [rawTweet({ id: '1001', longText: hostile })], bookmarkIds: ['1001'], folders: [] });

	const { file, html } = await runCli([], { x });

	const page = await readFile(html, 'utf8');
	assert.equal(embeddedExport(page).bookmarks[0].fullText, hostile);
	assert.deepEqual(embeddedExport(page), JSON.parse(await readFile(file, 'utf8')));
	const data = page.slice(page.indexOf(DATA_OPEN) + DATA_OPEN.length).split('</script')[0];
	assert.ok(!data.includes('<') && !data.includes('\u2028'), 'no "<" and no raw U+2028 inside the data script');
});

test('the page is named after --out: .json becomes .html in any case, anything else gets .html added', async () => {
	for (const [outName, pageName] of [
		['mine.json', 'mine.html'],
		['Mine.JSON', 'Mine.html'],
		['mine', 'mine.html'],
		['mine.data', 'mine.data.html'],
		['my.json.backup', 'my.json.backup.html'],
	]) {
		const { code, dir } = await runCli([], { outName });

		assert.equal(code, 0, outName);
		assert.deepEqual((await readdir(dir)).sort(), [outName, pageName].sort(), outName);
	}
});

test('a partial export writes bookmarks.partial.html, never bookmarks.html, and says the preview is partial', async () => {
	const { code, out, err, file, html, partial, partialHtml, dir } = await runCli([], { x: rateLimited() });

	assert.equal(code, 1);
	assert.deepEqual((await readdir(dir)).sort(), ['bookmarks.partial.html', 'bookmarks.partial.json']);
	assert.equal(await exists(html), false, 'must not leave a page that looks like a finished export');
	assert.equal(await exists(file), false);
	const savedPartial = JSON.parse(await readFile(partial, 'utf8'));
	assert.equal(savedPartial.complete, false);
	assert.deepEqual(embeddedExport(await readFile(partialHtml, 'utf8')), savedPartial);

	// One line is about the preview page, and it says "partial" in words (not only through the file name).
	const line = err.split('\n').find((text) => text.includes(partialHtml));
	assert.ok(line, `no line about ${partialHtml} in: ${err}`);
	assert.match(line.replace(partialHtml, ''), /partial/i);
	assert.match(err, /Rate limit exceeded/);
	assert.doesNotMatch(out + err, /Open your bookmarks/);
	assert.doesNotMatch(out + err, /claude\.ai/);
});

test('when the page cannot be written, warns, still exits 0 and keeps the JSON', async () => {
	const opener = recordingOpener();
	const { code, out, err, file, html, dir } = await runCli(['--open'], {
		prepare: (dir) => mkdir(join(dir, 'bookmarks.html')),
		openBrowser: opener.openBrowser,
	});

	assert.equal(code, 0);
	assert.match(out, /^Warning: could not write .*bookmarks\.html/m);
	assert.ok(out.includes(html), 'the warning names the path');
	assert.doesNotMatch(out, /Open your bookmarks/);
	assert.equal(err, '');
	assert.equal(JSON.parse(await readFile(file, 'utf8')).complete, true);
	assert.match(out, /Saved 3 bookmarks and 1 folder/);
	assert.ok((await stat(html)).isDirectory(), 'what was in the way is untouched');
	assert.deepEqual((await readdir(dir)).sort(), ['bookmarks.html', 'bookmarks.json'], 'no temporary file is left behind');
	assert.deepEqual(opener.calls, [], 'nothing to open, so the browser is not started');
});

test('when the page cannot be written for a partial export, warns and still exits 1 with the partial JSON saved', async () => {
	const { code, out, err, partial } = await runCli([], {
		x: rateLimited(),
		prepare: (dir) => mkdir(join(dir, 'bookmarks.partial.html')),
	});

	assert.equal(code, 1);
	assert.match(out, /^Warning: could not write .*bookmarks\.partial\.html/m);
	assert.equal(JSON.parse(await readFile(partial, 'utf8')).complete, false);
	assert.match(err, /Rate limit exceeded/);
});

test('when the viewer files cannot be read, warns and still exits 0 with the JSON saved', async () => {
	const { code, out, file, html } = await runCli([], { viewerDir: join(tmpdir(), 'x-bookmarks-export-no-such-viewer') });

	assert.equal(code, 0);
	assert.match(out, /^Warning: could not write .*bookmarks\.html/m);
	assert.equal(JSON.parse(await readFile(file, 'utf8')).complete, true);
	assert.equal(await exists(html), false);
});

test('--open opens the saved page once, by its absolute path, after it exists', async () => {
	const opener = recordingOpener();
	const { code, out, html, dir } = await runCli(['--open'], { openBrowser: opener.openBrowser });

	assert.equal(code, 0);
	assert.deepEqual(opener.calls, [{ path: resolve(html), existed: true }]);
	assert.ok(out.includes(`Open your bookmarks: ${resolve(html)}`));
	assert.doesNotMatch(out, /open it yourself/);
	assert.deepEqual((await readdir(dir)).sort(), ['bookmarks.html', 'bookmarks.json']);
});

test('--open hands over an absolute path even when --out is relative', async () => {
	const opener = recordingOpener();
	const target = join(await mkdtemp(join(tmpdir(), 'x-bookmarks-export-')), 'relative.json');
	const relativeTarget = relative(process.cwd(), target);
	assert.notEqual(relativeTarget, target, 'the test really uses a relative path');

	const { code, out } = await runCli(['--open', '--out', relativeTarget], { openBrowser: opener.openBrowser });

	assert.equal(code, 0);
	const page = target.replace(/\.json$/, '.html');
	assert.deepEqual(opener.calls.map((call) => call.path), [page]);
	assert.ok(out.includes(`Open your bookmarks: ${page}`));
	assert.ok(out.includes(`to ${relativeTarget}.`), 'the Saved line still shows the path as given');
	assert.equal(await exists(page), true);
});

test('without --open the browser is not started', async () => {
	const opener = recordingOpener();
	const { code } = await runCli([], { openBrowser: opener.openBrowser });

	assert.equal(code, 0);
	assert.deepEqual(opener.calls, []);
});

test('if the browser cannot be started, says where the page is and to open it yourself, and still exits 0', async () => {
	for (const behaviour of [
		async () => { throw new Error('spawn xdg-open ENOENT'); },
		() => { throw new Error('thrown at once'); },
	]) {
		const opener = recordingOpener(behaviour);
		const { code, out, html } = await runCli(['--open'], { openBrowser: opener.openBrowser });

		assert.equal(code, 0);
		assert.equal(opener.calls.length, 1);
		const line = out.split('\n').find((text) => /open it yourself/i.test(text));
		assert.ok(line, out);
		assert.ok(line.includes(resolve(html)), line);
		assert.match(out, /ENOENT|thrown at once/, 'and why');
	}
});

test('--open without a way to open a browser behaves like one that failed, and never starts anything', async () => {
	const { code, out, html } = await runCli(['--open']);

	assert.equal(code, 0);
	const line = out.split('\n').find((text) => /open it yourself/i.test(text));
	assert.ok(line, out);
	assert.ok(line.includes(resolve(html)), line);
	assert.equal(await exists(html), true);
});

test('with a partial export --open still opens the (partial) page that was written', async () => {
	const opener = recordingOpener();
	const { code, partialHtml } = await runCli(['--open'], { x: rateLimited(), openBrowser: opener.openBrowser });

	assert.equal(code, 1);
	assert.deepEqual(opener.calls, [{ path: resolve(partialHtml), existed: true }]);
});

test('no page, and no browser, when there is no export at all', async () => {
	const opener = recordingOpener();
	const rejected = await runCli(['--open'], { details: async () => { throw failure(401); }, openBrowser: opener.openBrowser });
	const noKey = await runCli(['--open'], { env: {}, openBrowser: opener.openBrowser });
	const badOption = await runCli(['--open', '--page-size', '0'], { openBrowser: opener.openBrowser });

	for (const { code, out, err, dir } of [rejected, noKey, badOption]) {
		assert.notEqual(code, 0);
		for (const text of [out, err]) {
			assert.doesNotMatch(text, /Open your bookmarks/);
			assert.doesNotMatch(text, /claude\.ai/);
		}
		assert.deepEqual(await readdir(dir), [], 'nothing was written');
	}
	assert.deepEqual(opener.calls, []);
});

test('complains about options it does not know', async () => {
	const { code, err } = await runCli(['--nope']);

	assert.equal(code, 2);
	assert.match(err, /--nope/);
});
