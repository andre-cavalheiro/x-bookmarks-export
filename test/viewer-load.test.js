import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLogic } from '../test-helpers/load-logic.js';
import { makeExport } from '../test-helpers/synthetic-export.js';

const logic = loadLogic();
const NOT_AN_EXPORT = /doesn't look like an export from x-bookmarks-export/;

const author = (userName, fullName) => ({ id: '42', userName, ...(fullName === undefined ? {} : { fullName }) });
const bookmark = (overrides = {}) => ({
	position: 0,
	folderIds: [],
	id: '1790000000000000002',
	url: 'https://x.com/alice/status/1790000000000000002',
	fullText: 'Notes on how I organise my reading list.',
	createdAt: '2024-03-05T12:00:00.000Z',
	lang: 'en',
	entities: { hashtags: ['tag'], mentionedUsers: ['bob'], urls: ['https://example.com'] },
	tweetBy: author('alice', 'ALICE'),
	...overrides,
});
const exportOf = (bookmarks, overrides = {}) => ({
	schemaVersion: 1,
	complete: true,
	exportedAt: '2026-12-20T09:30:00.000Z',
	errors: [],
	folders: [],
	bookmarks,
	...overrides,
});
const load = (bookmarks, overrides) => {
	const result = logic.loadExport(exportOf(bookmarks, overrides));
	assert.equal(result.ok, true, result.message);
	return result.data;
};
const loadOne = (overrides) => load([bookmark(overrides)]).items[0];
const deepFreeze = (value) => {
	if (value && typeof value === 'object' && !Object.isFrozen(value)) {
		Object.freeze(value);
		Object.values(value).forEach(deepFreeze);
	}
	return value;
};

test('normalize lowercases, strips accents, collapses whitespace and trims', () => {
	assert.equal(logic.normalize('  Café  ÑANDÚ\n'), 'cafe nandu');
	assert.equal(logic.normalize('a\t\u00a0b\r\nc'), 'a b c');
	assert.equal(logic.normalize('   '), '');
	assert.equal(logic.normalize('C++ (draft)'), 'c++ (draft)');
});

test('normalize only folds accents, so voiced kana stay distinct', () => {
	assert.notEqual(logic.normalize('が'), logic.normalize('か'));
	assert.equal(logic.normalize('が'), logic.normalize('が'.normalize('NFC')));
});

test('normalize copes with values that are not strings', () => {
	assert.equal(logic.normalize(undefined), '');
	assert.equal(logic.normalize(null), '');
});

test('a v1 export loads and keeps its ids exactly', () => {
	const result = logic.loadExport(exportOf([bookmark()], { folders: [{ id: '17', name: 'Read later', bookmarkCount: 1 }] }));
	assert.equal(result.ok, true);
	assert.equal(result.data.items.length, 1);
	assert.equal(result.data.items[0].id, '1790000000000000002');
	assert.deepEqual(result.data.folders, [{ id: '17', name: 'Read later', bookmarkCount: 1 }]);
	assert.deepEqual(result.data.meta, {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		errors: [],
		warnings: [],
	});
});

test('things that are not an export are refused with a plain message', () => {
	for (const input of [null, undefined, [], {}, { bookmarks: 'x' }, { bookmarks: { length: 1 } }, 'text', 42]) {
		const result = logic.loadExport(input);
		assert.equal(result.ok, false, JSON.stringify(input));
		assert.match(result.message, NOT_AN_EXPORT);
	}
});

test('schemaVersion above 1 loads with one warning', () => {
	const data = load([bookmark()], { schemaVersion: 2 });
	assert.equal(data.items.length, 1);
	assert.equal(data.meta.schemaVersion, 2);
	assert.equal(data.meta.warnings.length, 1);
	assert.match(data.meta.warnings[0], /version 2/);
});

test('a partial export reaches meta with its first error', () => {
	const errors = [
		{ stage: 'bookmarks', message: 'Rate limited', status: 429 },
		{ stage: 'folders', message: 'Gateway timeout' },
	];
	const data = load([bookmark()], { complete: false, errors });
	assert.equal(data.meta.complete, false);
	assert.deepEqual(data.meta.errors, errors);
	assert.equal(data.meta.errors[0].message, 'Rate limited');
});

test('complete defaults to true and errors and folders to empty lists', () => {
	const data = logic.loadExport({ bookmarks: [bookmark()] }).data;
	assert.equal(data.meta.complete, true);
	assert.deepEqual(data.meta.errors, []);
	assert.deepEqual(data.folders, []);
	assert.equal(data.meta.schemaVersion, null);
	assert.equal(data.meta.exportedAt, null);
});

test('an empty export loads with zero items', () => {
	const data = load([]);
	assert.deepEqual(data.items, []);
	assert.deepEqual(data.meta.warnings, []);
});

test('entries that are not bookmarks are skipped with one warning that counts them', () => {
	const data = load([null, bookmark({ id: '1' }), 'text', { fullText: 'no id' }, 7, bookmark({ id: '2' }), { id: '' }, []]);
	assert.deepEqual(data.items.map((item) => item.id), ['1', '2']);
	assert.equal(data.meta.warnings.length, 1);
	assert.match(data.meta.warnings[0], /\b6\b/);
	assert.match(data.meta.warnings[0], /skipped/);
});

test('a later duplicate id is dropped silently', () => {
	const data = load([bookmark({ id: '5', fullText: 'first' }), bookmark({ id: '6' }), bookmark({ id: '5', fullText: 'second' })]);
	assert.deepEqual(data.items.map((item) => item.id), ['5', '6']);
	assert.equal(data.items[0].fullText, 'first');
	assert.deepEqual(data.meta.warnings, []);
});

test('loading does not change the parsed input', () => {
	const input = deepFreeze(
		exportOf([
			bookmark({ retweetedTweet: bookmark({ id: '9', tweetBy: author('Orig', 'Original') }) }),
			bookmark({ id: '3', quoted: bookmark({ id: '4' }), replyTo: '8' }),
		]),
	);
	const copy = structuredClone(input);
	const result = logic.loadExport(input);
	assert.equal(result.ok, true);
	assert.deepEqual(input, copy);
	assert.ok(!('x' in input.bookmarks[0]));
	assert.notEqual(result.data.items[0], input.bookmarks[0]);
});

test('x.post is the bookmark itself when it is not a repost', () => {
	const input = exportOf([bookmark()]);
	assert.equal(logic.loadExport(input).data.items[0].x.post, input.bookmarks[0]);
});

test('an item is the bookmark plus its derived fields', () => {
	const item = loadOne();
	assert.equal(item.fullText, 'Notes on how I organise my reading list.');
	assert.equal(item.url, 'https://x.com/alice/status/1790000000000000002');
	assert.deepEqual(Object.keys(item.x).sort(), [
		'authorName', 'domain', 'folderIds', 'handle', 'hasLinks', 'kinds', 'lang', 'media', 'month', 'post', 'quotedText', 'search', 'text', 'ts',
	]);
	assert.equal(item.x.text, 'Notes on how I organise my reading list.');
	assert.equal(item.x.handle, 'alice');
	assert.equal(item.x.authorName, 'ALICE');
	assert.equal(item.x.lang, 'en');
	assert.deepEqual(item.x.kinds, ['post']);
	assert.deepEqual(item.x.media, []);
	assert.equal(item.x.domain, 'example.com');
	assert.equal(item.x.hasLinks, true);
	assert.deepEqual(item.x.folderIds, []);
});

test('a repost takes text, author, language, media, links and date from the original', () => {
	const original = bookmark({
		id: '1790000000000000100',
		fullText: 'Original words',
		createdAt: '2023-11-30T23:59:59.000Z',
		lang: 'es',
		tweetBy: author('OrigAuthor', 'Original Author'),
		media: [{ id: 'm1', type: 'VIDEO', url: 'https://video.example/v.mp4', thumbnailUrl: 'https://img.example/t.jpg' }],
		entities: { hashtags: [], urls: ['https://news.example.org/story'] },
	});
	const item = loadOne({
		fullText: 'RT @OrigAuthor: Original wo…',
		createdAt: '2024-03-05T12:00:00.000Z',
		lang: 'en',
		tweetBy: author('reposter', 'The Reposter'),
		entities: { hashtags: [], urls: [] },
		retweetedTweet: original,
	});
	assert.equal(item.x.post, original);
	assert.equal(item.x.text, 'Original words');
	assert.equal(item.x.handle, 'origauthor');
	assert.equal(item.x.authorName, 'Original Author');
	assert.equal(item.x.lang, 'es');
	assert.deepEqual(item.x.media, ['video']);
	assert.equal(item.x.domain, 'news.example.org');
	assert.equal(item.x.hasLinks, true);
	assert.equal(item.x.ts, Date.parse('2023-11-30T23:59:59.000Z'));
	assert.equal(item.x.month, '2023-11');
	assert.deepEqual(item.x.kinds, ['repost']);
	assert.equal(item.x.post.tweetBy.userName, 'OrigAuthor');
});

test('kinds lists repost, quote and reply, or post when none apply', () => {
	assert.deepEqual(loadOne({ quoted: bookmark({ id: '2' }) }).x.kinds, ['quote']);
	assert.deepEqual(loadOne({ replyTo: '1790000000000000001' }).x.kinds, ['reply']);
	assert.deepEqual(loadOne({ quoted: bookmark({ id: '2' }), replyTo: '1' }).x.kinds.sort(), ['quote', 'reply']);
	assert.deepEqual(loadOne({ retweetedTweet: bookmark({ id: '2', quoted: bookmark({ id: '3' }) }) }).x.kinds.sort(), ['quote', 'repost']);
	assert.deepEqual(loadOne({ retweetedTweet: bookmark({ id: '2', replyTo: '1' }), quoted: bookmark({ id: '3' }) }).x.kinds.sort(), ['reply', 'repost']);
	assert.deepEqual(loadOne().x.kinds, ['post']);
});

test('media lists each kind once, lowercased, in first-seen order, ignoring unknown types', () => {
	const media = ['GIF', 'PHOTO', 'PHOTO', 'VIDEO', 'GIF', 'HOLOGRAM', undefined].map((type, i) => ({ id: `m${i}`, type }));
	assert.deepEqual(loadOne({ media: [...media, null, 'text'] }).x.media, ['gif', 'photo', 'video']);
});

test('a post that only links to x.com has no links and no domain', () => {
	const item = loadOne({
		entities: { urls: ['https://x.com/bob/status/1', 'https://twitter.com/bob', 'https://mobile.twitter.com/bob/status/2', 'https://www.x.com/home'] },
	});
	assert.equal(item.x.hasLinks, false);
	assert.equal(item.x.domain, null);
});

test('domain is the first outside host, lowercased, without www, skipping invalid urls', () => {
	const item = loadOne({
		entities: {
			urls: ['not a url', '', 'javascript:alert(1)', 'https://x.com/a/status/1', 'https://WWW.Example.COM/Path?q=1', 'https://other.example/'],
		},
	});
	assert.equal(item.x.domain, 'example.com');
	assert.equal(item.x.hasLinks, true);
	assert.equal(loadOne({ entities: { urls: ['https://notx.com/a'] } }).x.domain, 'notx.com');
	assert.equal(loadOne({ entities: { urls: ['https://blog.x.com.evil.example/a'] } }).x.domain, 'blog.x.com.evil.example');
	assert.equal(loadOne({ entities: { urls: ['not a url', 'javascript:alert(1)'] } }).x.hasLinks, false);
});

test('month and ts come from createdAt in UTC', () => {
	const item = loadOne({ createdAt: '2024-03-05T12:00:00.000Z' });
	assert.equal(item.x.month, '2024-03');
	assert.equal(item.x.ts, Date.UTC(2024, 2, 5, 12));
	const edge = loadOne({ createdAt: '2024-03-31T23:30:00-05:00' });
	assert.equal(edge.x.month, '2024-04');
	assert.equal(loadOne({ createdAt: '2024-12-31T23:59:59.999Z' }).x.month, '2024-12');
});

test('a missing or invalid createdAt gives null ts and month', () => {
	for (const createdAt of [undefined, null, '', 'yesterday', 12, {}]) {
		const item = loadOne({ createdAt });
		assert.equal(item.x.ts, null, String(createdAt));
		assert.equal(item.x.month, null, String(createdAt));
	}
});

test('toTimestamp is the one rule for a date (a string from 1970 to the year 9999, else null) and gives an item its ts', () => {
	assert.equal(logic.toTimestamp('2024-03-05T12:00:00.000Z'), Date.UTC(2024, 2, 5, 12));
	assert.equal(logic.toTimestamp('1970-01-01T00:00:00.000Z'), 0);
	assert.equal(logic.toTimestamp('9999-12-31T23:59:59.999Z'), 253402300799999);
	for (const value of [undefined, null, '', 'yesterday', 12, {}, '1969-12-31T23:59:59.999Z', '+010000-01-01T00:00:00.000Z']) {
		assert.equal(logic.toTimestamp(value), null, String(value));
	}
	assert.equal(loadOne({ createdAt: '2023-11-30T23:59:59.000Z' }).x.ts, logic.toTimestamp('2023-11-30T23:59:59.000Z'));
});

test('the minimal bookmark loads with safe defaults', () => {
	const data = load([{ id: '1790000000000000001', fullText: 'bare', tweetBy: { userName: 'Bare' } }]);
	const { x } = data.items[0];
	assert.deepEqual(x.kinds, ['post']);
	assert.deepEqual(x.media, []);
	assert.equal(x.ts, null);
	assert.equal(x.month, null);
	assert.equal(x.domain, null);
	assert.equal(x.hasLinks, false);
	assert.equal(x.lang, null);
	assert.equal(x.handle, 'bare');
	assert.equal(x.authorName, 'Bare');
	assert.deepEqual(x.folderIds, []);
	assert.equal(x.text, 'bare');
});

test('even an almost empty entry loads without throwing', () => {
	const data = load([{ id: '1' }, { id: '2', tweetBy: null, entities: 'x', media: 5, retweetedTweet: 'x', quoted: 3, fullText: 9 }]);
	assert.equal(data.items.length, 2);
	for (const item of data.items) {
		assert.equal(item.x.text, '');
		assert.equal(item.x.handle, '');
		assert.equal(item.x.authorName, '');
		assert.deepEqual(item.x.kinds, ['post']);
		assert.deepEqual(item.x.media, []);
		assert.equal(item.x.ts, null);
	}
});

test('handle is lowercase and the author name falls back to the handle', () => {
	const item = loadOne({ tweetBy: { userName: 'MixedCase' } });
	assert.equal(item.x.handle, 'mixedcase');
	assert.equal(item.x.authorName, 'MixedCase');
	assert.equal(item.x.post.tweetBy.userName, 'MixedCase');
	assert.equal(loadOne({ tweetBy: undefined }).x.authorName, '');
});

test('a full name of only whitespace is no name: the author name falls back to the handle', () => {
	for (const fullName of ['   ', '\t\n', '\u00a0', '']) {
		const item = loadOne({ tweetBy: author('MixedCase', fullName) });
		assert.equal(item.x.authorName, 'MixedCase', JSON.stringify(fullName));
		assert.equal(item.x.handle, 'mixedcase');
		assert.ok(item.x.search.includes('mixedcase'));
	}
	assert.equal(loadOne({ tweetBy: author('', '   ') }).x.authorName, ''); // no handle to fall back to
	assert.equal(loadOne({ tweetBy: author('alice', '  Alice Ünder  ') }).x.authorName, 'Alice Ünder'); // a real name is trimmed too
});

test('search holds the normalized text, quoted text, author, handle, hashtags and links', () => {
	const item = loadOne({
		fullText: 'Café  Notes',
		quoted: bookmark({ id: '2', fullText: 'Quoted ÑANDÚ words' }),
		tweetBy: author('Alice_99', 'Alice Ünder'),
		entities: { hashtags: ['ReadLater'], urls: ['https://Example.com/Path'] },
	});
	const { search } = item.x;
	assert.equal(search, logic.normalize(search));
	for (const part of ['cafe notes', 'quoted nandu words', 'alice under', 'alice_99', 'readlater', 'https://example.com/path']) {
		assert.ok(search.includes(part), `${part} in ${search}`);
	}
});

test('search holds the handle with its @, so "@alice" finds posts by alice', () => {
	const { search } = loadOne({ tweetBy: author('Alice_99', 'Alice Ünder') }).x;
	assert.ok(search.includes('@alice_99'), search);
	assert.ok(search.includes(' alice_99 '), 'the handle without @ is still there');
	assert.ok(!loadOne({ tweetBy: author('', 'Nameless') }).x.search.includes('@'), 'no handle, no "@"');
	assert.ok(!loadOne({ tweetBy: undefined }).x.search.includes('@'));
});

test('search of a repost covers the original, not the reposter', () => {
	const item = loadOne({
		fullText: 'RT reposter text',
		tweetBy: author('reposter'),
		retweetedTweet: bookmark({ id: '2', fullText: 'original text', tweetBy: author('origin', 'The Origin') }),
	});
	assert.ok(item.x.search.includes('original text'));
	assert.ok(item.x.search.includes('the origin'));
	assert.ok(!item.x.search.includes('reposter'));
});

test('folderIds come from the bookmark', () => {
	assert.deepEqual(loadOne({ folderIds: ['1700000000000000000', '1700000000000000001'] }).x.folderIds, ['1700000000000000000', '1700000000000000001']);
	assert.deepEqual(loadOne({ folderIds: undefined }).x.folderIds, []);
	assert.deepEqual(loadOne({ folderIds: 'nope' }).x.folderIds, []);
});

test('markup and javascript links in post text stay plain text', () => {
	const text = 'hi <img src=x onerror=alert(1)> and javascript:alert(1)';
	const item = loadOne({ fullText: text });
	assert.equal(item.x.text, text);
	assert.equal(item.x.hasLinks, true);
	assert.equal(item.x.domain, 'example.com');
});

test('the synthetic export is deterministic and the seed changes it', () => {
	assert.deepEqual(makeExport({ count: 40 }), makeExport({ count: 40 }));
	assert.deepEqual(makeExport({ count: 40, seed: 7 }), makeExport({ count: 40, seed: 7 }));
	assert.notDeepEqual(makeExport({ count: 40, seed: 7 }), makeExport({ count: 40, seed: 8 }));
	assert.equal(makeExport({ count: 0 }).bookmarks.length, 0);
	assert.equal(makeExport({ count: 123 }).bookmarks.length, 123);
});

test('the synthetic export is a v1 export with the variety later tasks rely on', () => {
	const input = makeExport({ count: 400 });
	assert.equal(input.schemaVersion, 1);
	assert.equal(input.complete, true);
	assert.ok(input.folders.length >= 3);
	for (const folder of input.folders) {
		assert.equal(typeof folder.id, 'string');
		assert.equal(folder.bookmarkCount, input.bookmarks.filter((b) => b.folderIds && b.folderIds.includes(folder.id)).length);
	}
	const ids = input.bookmarks.map((b) => b.id);
	assert.equal(new Set(ids).size, ids.length);
	assert.ok(ids.every((id) => typeof id === 'string' && /^\d{19}$/.test(id)));

	const result = logic.loadExport(JSON.parse(JSON.stringify(input)));
	assert.equal(result.ok, true);
	assert.equal(result.data.items.length, 400);
	assert.deepEqual(result.data.meta.warnings, []);
	const items = result.data.items;
	const seen = (pick) => new Set(items.flatMap(pick));
	assert.deepEqual([...seen((i) => i.x.kinds)].sort(), ['post', 'quote', 'reply', 'repost']);
	assert.deepEqual([...seen((i) => i.x.media)].sort(), ['gif', 'photo', 'video']);
	assert.ok(seen((i) => (i.x.lang ? [i.x.lang] : [])).size >= 4, 'several languages');
	assert.ok(items.some((i) => i.x.lang === null), 'some without a language');
	assert.ok(items.some((i) => i.x.ts === null), 'some without a date');
	assert.ok(items.some((i) => i.x.folderIds.length > 1), 'some in several folders');
	assert.ok(items.some((i) => i.x.folderIds.length === 0), 'some in no folder');
	assert.ok(items.some((i) => i.x.domain), 'some with links');
	assert.ok(items.some((i) => !i.x.hasLinks), 'some without links');
	assert.ok(items.some((i) => i.x.text.length > 1500), 'some long posts');
	assert.ok(items.some((i) => i.x.text.includes('<img src=x onerror=alert(1)>')));
	assert.ok(items.some((i) => i.x.text.includes('javascript:alert(1)')));
	assert.ok(input.bookmarks.some((b) => !('createdAt' in b) && !('entities' in b) && !('lang' in b)), 'some bookmarks with optional fields missing');
	const dated = input.bookmarks.filter((b) => b.createdAt).map((b) => Date.parse(b.createdAt));
	assert.ok(dated.every((ts, n) => n === 0 || ts <= dated[n - 1]), 'newest first, like the real export');
});

test('even a small synthetic export has every kind of post and media', () => {
	const { data } = logic.loadExport(makeExport({ count: 30 }));
	const seen = (pick) => new Set(data.items.flatMap(pick));
	assert.deepEqual([...seen((i) => i.x.kinds)].sort(), ['post', 'quote', 'reply', 'repost']);
	assert.deepEqual([...seen((i) => i.x.media)].sort(), ['gif', 'photo', 'video']);
	assert.ok(data.items.some((i) => i.x.text.includes('<img src=x onerror=alert(1)>')));
	assert.ok(data.items.some((i) => i.x.text.includes('javascript:alert(1)')));
	assert.ok(data.items.some((i) => i.fullText && !i.url), 'a bookmark with almost no fields');
});
