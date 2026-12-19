import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Rettiwt } from 'rettiwt-api';
import { toApiKey } from '../src/credentials.js';
import { run, VIEWER_URL } from '../src/cli.js';
import { fakeX, rawTweet, LONG_TEXT } from '../test-helpers/fixtures.js';

const failure = (status, message = `X said ${status}`) => Object.assign(new Error(message), { status });

const tweets = [rawTweet({ id: '1003', longText: LONG_TEXT }), rawTweet({ id: '1002' }), rawTweet({ id: '1001' })];
const folders = [{ id: 'f1', name: 'Read later', tweetIds: ['1003'] }];

const SECRET_COOKIES = 'auth_token=SECRETAUTH; ct0=SECRETCSRF; twid=u%3D42';
const exists = (path) => access(path).then(() => true, () => false);

/** Runs the CLI against a real Rettiwt whose network call is replaced by fakeX. */
async function runCli(argv, { env = { API_KEY: SECRET_COOKIES }, x = fakeX({ tweets, bookmarkIds: ['1003', '1002', '1001'], folders }), getKey, details } = {}) {
	const dir = await mkdtemp(join(tmpdir(), 'x-bookmarks-export-'));
	const out = [];
	const err = [];
	const createdWith = [];
	const result = await run({
		argv: ['--delay', '0', '--out', join(dir, 'bookmarks.json'), ...argv],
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
	});
	return { code: result, out: out.join(''), err: err.join(''), dir, file: join(dir, 'bookmarks.json'), partial: join(dir, 'bookmarks.partial.json'), createdWith, x };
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

test('never prints the key or the cookies', async () => {
	const { out, err, file } = await runCli([]);
	const everything = out + err + (await readFile(file, 'utf8'));

	for (const secret of ['SECRETAUTH', 'SECRETCSRF', Buffer.from('auth_token=SECRETAUTH', 'utf8').toString('base64').slice(0, 20)]) {
		assert.ok(!everything.includes(secret), `output contained ${secret}`);
	}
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
	const x = fakeX({
		tweets,
		bookmarkIds: ['1003', '1002', '1001'],
		failWhen: (resource, args) => (resource === 'USER_BOOKMARKS' && args.cursor ? failure(429, 'Rate limit exceeded') : undefined),
	});

	const { code, file, partial, err } = await runCli([], { x });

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

test('help mentions the viewer and where to find it', async () => {
	const { out } = await runCli(['--help']);

	assert.match(out, /viewer/i);
	assert.ok(out.includes(VIEWER_URL), out);
});

test('the viewer link is a plain https address', () => {
	assert.match(VIEWER_URL, /^https:\/\/[^\s]+$/);
});

test('every viewer link in the README is the VIEWER_URL the tool prints', async () => {
	const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
	const found = readme.match(/https?:\/\/claude\.ai\/artifact\/[^\s<>)"'`]+/g) ?? [];

	assert.ok(found.length > 0, 'the README has no viewer link, so this check would prove nothing');
	assert.deepEqual(found.filter((url) => url !== VIEWER_URL), [], 'change the README links together with VIEWER_URL in src/cli.js');
});

test('after a complete export, points to the viewer and says the file is not uploaded', async () => {
	const { code, out, file } = await runCli([]);

	assert.equal(code, 0);
	const lines = out.split('\n');
	const saved = lines.findIndex((line) => line.startsWith('Saved '));
	assert.notEqual(saved, -1, out);
	assert.equal(lines[saved + 1], `View your bookmarks: ${VIEWER_URL}`);
	assert.equal(lines[saved + 2], `Drop ${file} on that page. It is read in your browser and never uploaded.`);
});

test('does not point to the viewer after a partial export', async () => {
	const x = fakeX({
		tweets,
		bookmarkIds: ['1003', '1002', '1001'],
		failWhen: (resource, args) => (resource === 'USER_BOOKMARKS' && args.cursor ? failure(429, 'Rate limit exceeded') : undefined),
	});

	const { code, out, err } = await runCli([], { x });

	assert.equal(code, 1);
	for (const text of [out, err]) {
		assert.doesNotMatch(text, /View your bookmarks/);
		assert.doesNotMatch(text, /Drop /);
		assert.ok(!text.includes(VIEWER_URL), text);
	}
});

test('does not point to the viewer when there is no export at all', async () => {
	const rejected = await runCli([], { details: async () => { throw failure(401); } });
	const noKey = await runCli([], { env: {} });
	const badOption = await runCli(['--page-size', '0']);

	for (const { code, out, err } of [rejected, noKey, badOption]) {
		assert.notEqual(code, 0);
		for (const text of [out, err]) {
			assert.doesNotMatch(text, /View your bookmarks/);
			assert.ok(!text.includes(VIEWER_URL), text);
		}
	}
});

test('complains about options it does not know', async () => {
	const { code, err } = await runCli(['--nope']);

	assert.equal(code, 2);
	assert.match(err, /--nope/);
});
