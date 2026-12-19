import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rettiwt } from 'rettiwt-api';
import { toApiKey } from '../src/credentials.js';
import { exportBookmarks } from '../src/exporter.js';
import { fakeX, rawTweet, LONG_TEXT } from '../test-helpers/fixtures.js';

const failure = (status) => Object.assign(new Error(`X said ${status}`), { status });

/** A real Rettiwt whose only fake part is the network call. */
function rettiwtServedBy(x) {
	const rettiwt = new Rettiwt({ apiKey: toApiKey('auth_token=a; ct0=b; twid=u%3D42') });
	rettiwt.user.request = x.request;
	return rettiwt;
}

const run = (x, extra = {}) =>
	exportBookmarks({
		user: rettiwtServedBy(x).user,
		pageSize: 2,
		sleep: async () => {},
		retryDelaysMs: [],
		now: () => new Date('2026-01-02T03:04:05.000Z'),
		toolVersion: '9.9.9',
		rettiwtVersion: '7.2.0',
		...extra,
	});

const tweets = [
	rawTweet({ id: '1003', longText: LONG_TEXT }),
	rawTweet({ id: '1002', author: 'bob' }),
	rawTweet({ id: '1001' }),
	rawTweet({ id: '1009', text: 'only reachable through a folder' }),
];

test('exports every bookmark across pages, in the order X returns them', async () => {
	const result = await run(fakeX({ tweets, bookmarkIds: ['1003', '1002', '1001'] }));

	assert.equal(result.complete, true);
	assert.deepEqual(result.bookmarks.map((b) => b.id), ['1003', '1002', '1001']);
	assert.deepEqual(result.bookmarks.map((b) => b.position), [0, 1, 2]);
	assert.equal(result.bookmarks[1].tweetBy.userName, 'bob');
	assert.equal(result.bookmarks[1].url, 'https://x.com/bob/status/1002');
});

test('keeps the full text of long posts instead of the shortened version', async () => {
	const result = await run(fakeX({ tweets, bookmarkIds: ['1003', '1002'] }));

	assert.ok(LONG_TEXT.length > 280);
	assert.equal(result.bookmarks[0].fullText, LONG_TEXT);
	assert.equal(result.bookmarks[1].fullText, 'tweet 1002');
});

test('keeps what Rettiwt knows about each tweet: counts, links, hashtags, mentions', async () => {
	const result = await run(fakeX({ tweets, bookmarkIds: ['1001'] }));

	const [bookmark] = result.bookmarks;
	assert.equal(bookmark.likeCount, 3);
	assert.equal(bookmark.viewCount, 10);
	assert.deepEqual(bookmark.entities, { hashtags: ['tag'], mentionedUsers: ['bob'], urls: ['https://example.com'] });
	assert.equal(bookmark.createdAt, '2024-03-05T12:00:00.000Z');
});

test('records which folders each bookmark is in, and lists the folders', async () => {
	const folders = [
		{ id: 'f1', name: 'Read later', tweetIds: ['1003', '1001'] },
		{ id: 'f2', name: 'Recipes', tweetIds: ['1001'] },
	];

	const result = await run(fakeX({ tweets, bookmarkIds: ['1003', '1002', '1001'], folders }));

	assert.deepEqual(result.folders, [
		{ id: 'f1', name: 'Read later', bookmarkCount: 2 },
		{ id: 'f2', name: 'Recipes', bookmarkCount: 1 },
	]);
	const folderIdsOf = Object.fromEntries(result.bookmarks.map((b) => [b.id, b.folderIds]));
	assert.deepEqual(folderIdsOf, { 1003: ['f1'], 1002: [], 1001: ['f1', 'f2'] });
});

test('does not lose a tweet that a folder has but the main list does not', async () => {
	const folders = [{ id: 'f1', name: 'Read later', tweetIds: ['1009'] }];

	const result = await run(fakeX({ tweets, bookmarkIds: ['1003'], folders }));

	assert.deepEqual(result.bookmarks.map((b) => [b.id, b.position, b.folderIds]), [
		['1003', 0, []],
		['1009', 1, ['f1']],
	]);
});

test('works for someone with no folders', async () => {
	const result = await run(fakeX({ tweets, bookmarkIds: ['1003'], folders: [] }));

	assert.deepEqual(result.folders, []);
	assert.deepEqual(result.bookmarks[0].folderIds, []);
	assert.equal(result.complete, true);
});

test('works for someone with no bookmarks at all', async () => {
	const result = await run(fakeX({ tweets, bookmarkIds: [] }));

	assert.deepEqual(result.bookmarks, []);
	assert.equal(result.complete, true);
});

test('labels the file with its version, the tools used and when it was made', async () => {
	const result = await run(fakeX({ tweets, bookmarkIds: ['1001'] }));

	assert.equal(result.schemaVersion, 1);
	assert.equal(result.exportedAt, '2026-01-02T03:04:05.000Z');
	assert.deepEqual(result.source, { tool: 'x-bookmarks-export', toolVersion: '9.9.9', rettiwtVersion: '7.2.0' });
	assert.deepEqual(result.errors, []);
});

test('produces plain JSON that survives being written out and read back', async () => {
	const folders = [{ id: 'f1', name: 'Read later', tweetIds: ['1003'] }];
	const result = await run(fakeX({ tweets, bookmarkIds: ['1003', '1002'], folders }));

	const reread = JSON.parse(JSON.stringify(result));

	assert.equal(reread.bookmarks[0].fullText, LONG_TEXT);
	assert.deepEqual(reread.bookmarks[0].folderIds, ['f1']);
	assert.equal(reread.bookmarks[0].tweetBy.userName, 'alice');
});

test('reports progress while it works', async () => {
	const folders = [{ id: 'f1', name: 'Read later', tweetIds: ['1003'] }];
	const progress = [];

	await run(fakeX({ tweets, bookmarkIds: ['1003', '1002', '1001'], folders }), { onProgress: (info) => progress.push(info) });

	const stages = [...new Set(progress.map((info) => info.stage))];
	assert.deepEqual(stages, ['bookmarks', 'folders', 'folder:f1']);
	assert.equal(progress.filter((info) => info.stage === 'bookmarks').at(-1).totalItems, 3);
	assert.equal(progress.find((info) => info.stage === 'folder:f1').label, 'Folder "Read later"');
});

test('marks the export incomplete when X fails midway, and keeps what it already fetched', async () => {
	const x = fakeX({
		tweets,
		bookmarkIds: ['1003', '1002', '1001'],
		failWhen: (resource, args) => (resource === 'USER_BOOKMARKS' && args.cursor ? failure(500) : undefined),
	});

	const result = await run(x);

	assert.equal(result.complete, false);
	assert.deepEqual(result.bookmarks.map((b) => b.id), ['1003', '1002']);
	assert.equal(result.errors.length, 1);
	assert.equal(result.errors[0].stage, 'bookmarks');
	assert.equal(result.errors[0].status, 500);
	assert.ok(!x.requests.some((r) => r.resource.startsWith('USER_BOOKMARK_FOLDER')), 'should not go on to folders');
});

test('marks the export incomplete when one folder cannot be read, and says which', async () => {
	const folders = [
		{ id: 'f1', name: 'Read later', tweetIds: ['1003'] },
		{ id: 'f2', name: 'Recipes', tweetIds: ['1001'] },
	];
	const x = fakeX({
		tweets,
		bookmarkIds: ['1003', '1002', '1001'],
		folders,
		failWhen: (resource, args) => (resource === 'USER_BOOKMARK_FOLDER_TWEETS' && args.id === 'f2' ? failure(429) : undefined),
	});

	const result = await run(x);

	assert.equal(result.complete, false);
	assert.deepEqual(result.bookmarks.map((b) => b.id), ['1003', '1002', '1001']);
	assert.deepEqual(result.bookmarks[0].folderIds, ['f1']);
	assert.equal(result.errors[0].stage, 'folder:f2');
	assert.equal(result.errors[0].status, 429);
});

test('asks X for the bookmarks and folder tweets using the page size it was given', async () => {
	const folders = [{ id: 'f1', name: 'Read later', tweetIds: ['1003'] }];
	const x = fakeX({ tweets, bookmarkIds: ['1003'], folders });

	await run(x, { pageSize: 100 });

	const counts = x.requests.filter((r) => r.resource !== 'USER_BOOKMARK_FOLDERS').map((r) => r.count);
	assert.ok(counts.length > 0 && counts.every((count) => count === 100), `counts were ${counts}`);
});
