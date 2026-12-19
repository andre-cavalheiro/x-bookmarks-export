import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLogic } from '../test-helpers/load-logic.js';
import { makeExport } from '../test-helpers/synthetic-export.js';

const logic = loadLogic();

// ---- helpers -----------------------------------------------------------------------------------------------------

const post = (id, overrides = {}) => ({
	id: String(id),
	fullText: `post ${id}`,
	tweetBy: { userName: 'alice', fullName: 'Alice' },
	...overrides,
});
const itemsOf = (bookmarks) => {
	const result = logic.loadExport({ bookmarks });
	assert.equal(result.ok, true, result.message);
	return result.data.items;
};
const ids = (items) => items.map((item) => item.id);
const filters = (overrides = {}) => ({ ...logic.emptyFilters(), ...overrides });
const matching = (items, overrides) => ids(logic.applyFilters(items, filters(overrides)));
const counts = (items, overrides) => logic.facetCounts(items, filters(overrides));
const deepFreeze = (value) => {
	if (value && typeof value === 'object' && !Object.isFrozen(value)) {
		Object.freeze(value);
		Object.values(value).forEach(deepFreeze);
	}
	return value;
};

// ---- emptyFilters and searchWords ----------------------------------------------------------------------------------

test('emptyFilters has every filter switched off and is a fresh object each time', () => {
	assert.deepEqual(logic.emptyFilters(), {
		search: '',
		folder: null,
		authors: [],
		kinds: [],
		media: [],
		hasLinks: false,
		languages: [],
		from: null,
		to: null,
	});
	const first = logic.emptyFilters();
	const second = logic.emptyFilters();
	assert.notEqual(first, second);
	first.authors.push('alice');
	assert.deepEqual(second.authors, []);
	assert.deepEqual(logic.emptyFilters().authors, []);
});

test('searchWords normalizes the query and splits it into words', () => {
	assert.deepEqual(logic.searchWords('  Café   NOÑO\tRust\n'), ['cafe', 'nono', 'rust']);
	assert.deepEqual(logic.searchWords('c++ (draft)'), ['c++', '(draft)']);
	assert.deepEqual(logic.searchWords(''), []);
	assert.deepEqual(logic.searchWords(' \t\n '), []);
	assert.deepEqual(logic.searchWords(undefined), []);
});

// ---- applyFilters: search ------------------------------------------------------------------------------------------

test('empty filters return every item in the incoming order, as a new array', () => {
	const items = itemsOf([post(3), post(1), post(2)]);
	const result = logic.applyFilters(items, logic.emptyFilters());
	assert.deepEqual(ids(result), ['3', '1', '2']);
	assert.notEqual(result, items);
	assert.equal(result[0], items[0]);
});

test('search needs every word, in any order', () => {
	const items = itemsOf([
		post(1, { fullText: 'Rust async runtimes compared' }),
		post(2, { fullText: 'Python async tips' }),
		post(3, { fullText: 'Why I stopped writing Rust' }),
	]);
	assert.deepEqual(matching(items, { search: 'rust' }), ['1', '3']);
	assert.deepEqual(matching(items, { search: 'async rust' }), ['1']);
	assert.deepEqual(matching(items, { search: 'rust python' }), []);
});

test('search ignores case and accents in both directions', () => {
	const items = itemsOf([post(1, { fullText: 'Un Café con leche' }), post(2, { fullText: 'plain cafe talk' }), post(3, { fullText: 'tea only' })]);
	assert.deepEqual(matching(items, { search: 'cafe' }), ['1', '2']);
	assert.deepEqual(matching(items, { search: 'CAFÉ' }), ['1', '2']);
});

test('search also looks in the quoted post, the author name, the handle, hashtags and links', () => {
	const items = itemsOf([
		post(1, { fullText: 'nothing here', quoted: { id: '90', fullText: 'a zebra crossing', tweetBy: { userName: 'zed' } } }),
		post(2, { fullText: 'nothing here', tweetBy: { userName: 'QuietHandle', fullName: 'Someone Else' } }),
		post(3, { fullText: 'nothing here', tweetBy: { userName: 'bob', fullName: 'Roberta Ünder' } }),
		post(4, { fullText: 'nothing here', entities: { hashtags: ['Reading'], urls: ['https://blog.example.com/path'] } }),
	]);
	assert.deepEqual(matching(items, { search: 'zebra' }), ['1']);
	assert.deepEqual(matching(items, { search: 'quiethandle' }), ['2']);
	assert.deepEqual(matching(items, { search: 'QUIETHANDLE' }), ['2']);
	assert.deepEqual(matching(items, { search: 'roberta under' }), ['3']);
	assert.deepEqual(matching(items, { search: 'reading' }), ['4']);
	assert.deepEqual(matching(items, { search: 'blog.example.com' }), ['4']);
});

test('searching "@handle" finds the posts by that author and the posts that mention them', () => {
	const items = itemsOf([
		post('1', { fullText: 'by alice', tweetBy: { userName: 'Alice', fullName: 'Alice Archer' } }),
		post('2', { fullText: 'thanks @alice for this', tweetBy: { userName: 'bob', fullName: 'Bob' } }),
		post('3', { fullText: 'alice is mentioned without an at sign', tweetBy: { userName: 'bob', fullName: 'Bob' } }),
		post('4', { fullText: 'by alicia', tweetBy: { userName: 'alicia', fullName: 'Alicia' } }),
	]);
	assert.deepEqual(matching(items, { search: '@alice' }), ['1', '2']); // by alice, and mentioning @alice; not "@alicia", not bare "alice"
	assert.deepEqual(matching(items, { search: '@ALICE' }), ['1', '2']);
	assert.deepEqual(matching(items, { search: '@bob' }), ['2', '3']);
	assert.deepEqual(matching(items, { search: 'alice' }), ['1', '2', '3']);
});

test('search treats regex characters literally', () => {
	const items = itemsOf([
		post(1, { fullText: 'I love c++ templates' }),
		post(2, { fullText: 'I love c templates' }),
		post(3, { fullText: 'call f(x) twice' }),
		post(4, { fullText: 'call fx twice' }),
		post(5, { fullText: 'abc' }),
		post(6, { fullText: 'a.c' }),
		post(7, { fullText: 'a[1] is first' }),
	]);
	assert.deepEqual(matching(items, { search: 'c++' }), ['1']);
	assert.deepEqual(matching(items, { search: '(' }), ['3']);
	assert.deepEqual(matching(items, { search: 'f(x)' }), ['3']);
	assert.deepEqual(matching(items, { search: 'a.c' }), ['6']);
	assert.deepEqual(matching(items, { search: '[' }), ['7']);
	assert.deepEqual(matching(items, { search: '*' }), []);
});

test('a search of only whitespace filters nothing', () => {
	const items = itemsOf([post(1), post(2), post(3)]);
	assert.deepEqual(matching(items, { search: '   ' }), ['1', '2', '3']);
	assert.deepEqual(matching(items, { search: '\t\n' }), ['1', '2', '3']);
});

// ---- applyFilters: the other filters -------------------------------------------------------------------------------

test('folder filter: null is off, "none" is bookmarks in no folder, an id matches every folder a bookmark is in', () => {
	const items = itemsOf([
		post(1, { folderIds: ['10'] }),
		post(2, { folderIds: ['10', '20'] }),
		post(3, { folderIds: ['20'] }),
		post(4, { folderIds: [] }),
		post(5), // no folderIds at all
	]);
	assert.deepEqual(matching(items, { folder: null }), ['1', '2', '3', '4', '5']);
	assert.deepEqual(matching(items, { folder: 'none' }), ['4', '5']);
	assert.deepEqual(matching(items, { folder: '10' }), ['1', '2']);
	assert.deepEqual(matching(items, { folder: '20' }), ['2', '3']);
	assert.deepEqual(matching(items, { folder: '999' }), []);
});

test('authors compare against the lowercase handle, whatever case the file used', () => {
	const items = itemsOf([
		post(1, { tweetBy: { userName: 'Alice' } }),
		post(2, { tweetBy: { userName: 'BobBuilder' } }),
		post(3, { tweetBy: { userName: 'carla' } }),
	]);
	assert.deepEqual(matching(items, { authors: ['alice'] }), ['1']);
	assert.deepEqual(matching(items, { authors: ['bobbuilder'] }), ['2']);
	assert.deepEqual(matching(items, { authors: ['BobBuilder'] }), []);
});

test('kinds, media and languages each match when any selected value is present', () => {
	const items = itemsOf([
		post(1, { lang: 'en' }),
		post(2, { lang: 'es', replyTo: '1', media: [{ id: 'm', type: 'PHOTO' }] }),
		post(3, { lang: 'pt', quoted: { id: '90', fullText: 'q', tweetBy: { userName: 'z' } }, media: [{ id: 'm', type: 'VIDEO' }, { id: 'n', type: 'GIF' }] }),
		post(4, { lang: 'en', retweetedTweet: { id: '91', fullText: 'orig', lang: 'en', tweetBy: { userName: 'o' } } }),
		post(5), // no language
	]);
	assert.deepEqual(matching(items, { kinds: ['reply'] }), ['2']);
	assert.deepEqual(matching(items, { kinds: ['reply', 'quote'] }), ['2', '3']);
	assert.deepEqual(matching(items, { kinds: ['repost'] }), ['4']);
	assert.deepEqual(matching(items, { kinds: ['post'] }), ['1', '5']);
	assert.deepEqual(matching(items, { media: ['photo'] }), ['2']);
	assert.deepEqual(matching(items, { media: ['gif', 'photo'] }), ['2', '3']);
	assert.deepEqual(matching(items, { languages: ['en'] }), ['1', '4']);
	assert.deepEqual(matching(items, { languages: ['es', 'pt'] }), ['2', '3']);
});

test('an item with no language never matches an active languages filter', () => {
	const items = itemsOf([post(1), post(2, { lang: 'en' }), post(3, { lang: '' })]);
	assert.deepEqual(matching(items, { languages: ['en'] }), ['2']);
	assert.deepEqual(matching(items, { languages: ['en', 'es', 'null', 'undefined', '', null, undefined] }), ['2']);
	assert.deepEqual(matching(items, { languages: [] }), ['1', '2', '3']);
});

test('values inside one filter combine with OR, different filters with AND', () => {
	const items = itemsOf([
		post(1, { tweetBy: { userName: 'alice' }, lang: 'en', replyTo: '5' }),
		post(2, { tweetBy: { userName: 'bob' }, lang: 'en' }),
		post(3, { tweetBy: { userName: 'carla' }, lang: 'es', replyTo: '5' }),
		post(4, { tweetBy: { userName: 'alice' }, lang: 'es' }),
	]);
	assert.deepEqual(matching(items, { authors: ['alice', 'bob'] }), ['1', '2', '4']);
	assert.deepEqual(matching(items, { authors: ['alice', 'bob'], kinds: ['reply'] }), ['1']);
	assert.deepEqual(matching(items, { authors: ['alice', 'bob'], languages: ['es'] }), ['4']);
	assert.deepEqual(matching(items, { authors: ['alice'], kinds: ['reply'], languages: ['es'] }), []);
	assert.deepEqual(matching(items, { kinds: ['reply'], search: 'post' }), ['1', '3']);
	assert.deepEqual(matching(items, { kinds: ['reply'], search: 'post 3' }), ['3']);
});

test('hasLinks keeps only bookmarks with a link that is not an x.com or twitter.com one', () => {
	const items = itemsOf([
		post(1, { entities: { urls: ['https://example.com/a'] } }),
		post(2, { entities: { urls: ['https://x.com/someone/status/1', 'https://twitter.com/someone'] } }),
		post(3, { entities: { urls: ['https://x.com/someone/status/1', 'https://news.example.org'] } }),
		post(4),
		post(5, { entities: { urls: [] } }),
	]);
	assert.deepEqual(matching(items, { hasLinks: true }), ['1', '3']);
	assert.deepEqual(matching(items, { hasLinks: false }), ['1', '2', '3', '4', '5']);
});

// ---- applyFilters: dates -------------------------------------------------------------------------------------------

const dated = () =>
	itemsOf([
		post('before', { createdAt: '2024-02-29T23:59:59.999Z' }),
		post('first', { createdAt: '2024-03-01T00:00:00.000Z' }),
		post('middle', { createdAt: '2024-03-15T12:00:00.000Z' }),
		post('last', { createdAt: '2024-03-31T23:59:59.999Z' }),
		post('after', { createdAt: '2024-04-01T00:00:00.000Z' }),
		post('undated'),
	]);

test('a date range includes both edge days completely', () => {
	assert.deepEqual(matching(dated(), { from: '2024-03-01', to: '2024-03-31' }), ['first', 'middle', 'last']);
	assert.deepEqual(matching(dated(), { from: '2024-03-15', to: '2024-03-15' }), ['middle']);
});

test('a range can have only a start or only an end', () => {
	assert.deepEqual(matching(dated(), { from: '2024-03-15' }), ['middle', 'last', 'after']);
	assert.deepEqual(matching(dated(), { to: '2024-03-15' }), ['before', 'first', 'middle']);
});

test('once a range is set, bookmarks with no date are excluded; without one they stay', () => {
	assert.ok(matching(dated(), {}).includes('undated'));
	assert.equal(matching(dated(), { from: '2000-01-01' }).includes('undated'), false);
	assert.equal(matching(dated(), { to: '2100-01-01' }).includes('undated'), false);
});

test('dates are UTC days', () => {
	// 'a' is 23:30 on 29 Feb in UTC but already 1 March where it was written (+02:00); 'b' is the other way round (-05:00).
	const items = itemsOf([post('a', { createdAt: '2024-03-01T01:30:00+02:00' }), post('b', { createdAt: '2024-02-29T22:00:00-05:00' })]);
	assert.deepEqual(matching(items, { from: '2024-03-01' }), ['b']);
	assert.deepEqual(matching(items, { to: '2024-02-29' }), ['a']);
});

test('a bound that is not a real YYYY-MM-DD date is ignored', () => {
	const everything = ['before', 'first', 'middle', 'last', 'after', 'undated'];
	for (const bad of ['', 'garbage', '2024-13-01', '2024-02-30', '2024-3-1', '2024-03-01T00:00:00Z', ' 2024-03-01', 20240301, true, {}, []]) {
		assert.deepEqual(matching(dated(), { from: bad }), everything, `from ${JSON.stringify(bad)}`);
		assert.deepEqual(matching(dated(), { to: bad }), everything, `to ${JSON.stringify(bad)}`);
	}
	// A bad bound does not disturb a good one on the other side.
	assert.deepEqual(matching(dated(), { from: 'garbage', to: '2024-03-01' }), ['before', 'first']);
	assert.deepEqual(matching(dated(), { from: '2024-03-31', to: '2024-02-30' }), ['last', 'after']);
});

test('dayStart is the one check of a day: a real YYYY-MM-DD date gives its UTC start, anything else gives null', () => {
	assert.equal(logic.dayStart('2024-03-01'), Date.UTC(2024, 2, 1));
	assert.equal(logic.dayStart('2024-02-29'), Date.UTC(2024, 1, 29));
	assert.equal(logic.dayStart('0001-01-01'), Date.parse('0001-01-01T00:00:00.000Z'));
	for (const bad of ['2024-02-30', '2023-02-29', '2024-04-31', '2024-13-01', '2024-00-10', '2024-01-00', '2024-3-1', '', 'garbage', ' 2024-03-01', '2024-03-01 ', '2024-03-01T00:00:00Z', 20240301, null, undefined, true, {}, []]) {
		assert.equal(logic.dayStart(bad), null, JSON.stringify(bad));
	}
});

test('a day that dayStart rejects does not filter, whichever side it is on', () => {
	const items = dated();
	const everything = ids(items);
	assert.equal(logic.dayStart('2024-02-30'), null);
	assert.deepEqual(matching(items, { from: '2024-02-30' }), everything);
	assert.deepEqual(matching(items, { to: '2024-02-30' }), everything);
});

test('leap days are real dates', () => {
	assert.deepEqual(matching(dated(), { from: '2024-02-29', to: '2024-02-29' }), ['before']);
});

// ---- applyFilters: purity ------------------------------------------------------------------------------------------

test('applyFilters and facetCounts change neither the items nor the filters', () => {
	const items = deepFreeze(itemsOf(makeExport({ count: 60 }).bookmarks));
	const active = deepFreeze(
		filters({ search: 'Café the', folder: 'none', authors: ['alice'], kinds: ['post'], media: ['photo'], hasLinks: true, languages: ['en'], from: '2020-01-01', to: '2030-01-01' }),
	);
	assert.doesNotThrow(() => logic.applyFilters(items, active));
	assert.doesNotThrow(() => logic.facetCounts(items, active));
	assert.doesNotThrow(() => logic.applyFilters(items, deepFreeze(logic.emptyFilters())));
});

test('filters missing some fields behave as if those filters were off', () => {
	const items = itemsOf([post(1, { fullText: 'rust' }), post(2, { fullText: 'python' })]);
	assert.deepEqual(ids(logic.applyFilters(items, { search: 'rust' })), ['1']);
	assert.deepEqual(ids(logic.applyFilters(items, {})), ['1', '2']);
	assert.deepEqual(logic.facetCounts(items, {}).kinds, { post: 2 });
});

// ---- facetCounts ---------------------------------------------------------------------------------------------------

const kindItems = () =>
	itemsOf([
		post(1, { fullText: 'rust tips' }),
		post(2, { fullText: 'rust reply', replyTo: '5' }),
		post(3, { fullText: 'rust quote', quoted: { id: '90', fullText: 'x', tweetBy: { userName: 'z' } } }),
		post(4, { fullText: 'python tips' }),
		post(5, { fullText: 'RT @cat: cats', retweetedTweet: { id: '91', fullText: 'cats', tweetBy: { userName: 'cat' } } }),
	]);

test('kind counts ignore the kinds filter but respect search, and keep zero-count options', () => {
	const items = kindItems();
	// Reply is the selected kind, yet "post" still shows what selecting it would give: only post 1 matches "rust".
	// Were the search ignored, post would be 2; were the kinds filter applied, post would be 0.
	assert.deepEqual(counts(items, { search: 'rust', kinds: ['reply'] }).kinds, { post: 1, reply: 1, quote: 1, repost: 0 });
	assert.deepEqual(counts(items, {}).kinds, { post: 2, reply: 1, quote: 1, repost: 1 });
});

test('a bookmark that is both a quote and a reply counts under each kind', () => {
	const items = itemsOf([post(1, { replyTo: '5', quoted: { id: '90', fullText: 'x', tweetBy: { userName: 'z' } } })]);
	assert.deepEqual(counts(items, {}).kinds, { reply: 1, quote: 1 });
});

test('each facet is counted with every filter except its own', () => {
	const items = itemsOf([
		post(1, { tweetBy: { userName: 'alice', fullName: 'Alice' }, lang: 'en', replyTo: '9', folderIds: ['10'], media: [{ id: 'm', type: 'PHOTO' }] }),
		post(2, { tweetBy: { userName: 'bob', fullName: 'Bob' }, lang: 'en', folderIds: ['10', '20'] }),
		post(3, { tweetBy: { userName: 'bob', fullName: 'Bob' }, lang: 'es', replyTo: '9', media: [{ id: 'm', type: 'VIDEO' }] }),
		post(4, { tweetBy: { userName: 'carla', fullName: 'Carla' }, lang: 'pt', folderIds: ['20'] }),
	]);
	const everything = counts(items, {});
	assert.deepEqual(everything.folders, { 10: 2, 20: 2, none: 1 });
	assert.deepEqual(everything.authors, [
		{ handle: 'bob', name: 'Bob', count: 2 },
		{ handle: 'alice', name: 'Alice', count: 1 },
		{ handle: 'carla', name: 'Carla', count: 1 },
	]);
	assert.deepEqual(everything.kinds, { reply: 2, post: 2 });
	assert.deepEqual(everything.media, { photo: 1, video: 1 });
	assert.deepEqual(everything.languages, { en: 2, es: 1, pt: 1 });

	// With every filter on, each facet shows what the others leave, ignoring only itself.
	const active = { folder: '10', authors: ['bob'], kinds: ['reply'], languages: ['en'] };
	const narrowed = counts(items, active);
	// Items passing all but the folder filter: bob + reply + en = none. Zero counts stay listed.
	assert.deepEqual(narrowed.folders, { 10: 0, 20: 0, none: 0 });
	// All but authors: folder 10 + reply + en = item 1.
	assert.deepEqual(narrowed.authors, [
		{ handle: 'alice', name: 'Alice', count: 1 },
		{ handle: 'bob', name: 'Bob', count: 0 },
		{ handle: 'carla', name: 'Carla', count: 0 },
	]);
	// All but kinds: folder 10 + bob + en = item 2 (a post).
	assert.deepEqual(narrowed.kinds, { reply: 0, post: 1 });
	// Media has no filter of its own here, so it sees all four filters: nothing passes.
	assert.deepEqual(narrowed.media, { photo: 0, video: 0 });
	// All but languages: folder 10 + bob + reply = nothing.
	assert.deepEqual(narrowed.languages, { en: 0, es: 0, pt: 0 });
});

test('search, hasLinks and the date range apply to every facet', () => {
	const items = itemsOf([
		post(1, { fullText: 'rust', lang: 'en', createdAt: '2024-01-10T00:00:00Z', entities: { urls: ['https://example.com'] }, folderIds: ['10'], tweetBy: { userName: 'alice' } }),
		post(2, { fullText: 'rust', lang: 'es', createdAt: '2023-01-10T00:00:00Z', entities: { urls: ['https://example.com'] }, folderIds: ['10'], tweetBy: { userName: 'bob' } }),
		post(3, { fullText: 'rust', lang: 'pt', createdAt: '2024-01-11T00:00:00Z', folderIds: ['10'], tweetBy: { userName: 'carla' } }),
		post(4, { fullText: 'python', lang: 'fr', createdAt: '2024-01-12T00:00:00Z', entities: { urls: ['https://example.com'] }, folderIds: ['10'], tweetBy: { userName: 'dan' } }),
	]);
	const result = counts(items, { search: 'rust', hasLinks: true, from: '2024-01-01', to: '2024-12-31' });
	// Only item 1 passes all three; the other options stay listed with 0.
	assert.deepEqual(result.languages, { en: 1, es: 0, pt: 0, fr: 0 });
	assert.deepEqual(result.folders, { 10: 1 });
	assert.deepEqual(result.kinds, { post: 1 });
	assert.deepEqual(
		result.authors.map(({ handle, count }) => [handle, count]),
		[
			['alice', 1],
			['bob', 0],
			['carla', 0],
			['dan', 0],
		],
	);
});

test('folder counts include "none" only when some bookmark has no folder, and count a bookmark once per folder', () => {
	assert.deepEqual(counts(itemsOf([post(1, { folderIds: ['10'] }), post(2, { folderIds: ['10', '20'] })]), {}).folders, { 10: 2, 20: 1 });
	assert.deepEqual(counts(itemsOf([post(1, { folderIds: ['10', '10'] })]), {}).folders, { 10: 1 });
	assert.deepEqual(counts(itemsOf([post(1), post(2, { folderIds: [] })]), {}).folders, { none: 2 });
});

test('bookmarks with no language add no language option', () => {
	const items = itemsOf([post(1), post(2, { lang: 'en' }), post(3, { lang: '' })]);
	assert.deepEqual(counts(items, {}).languages, { en: 1 });
});

test('author options carry the lowercase handle and the display name, most bookmarks first, then by name ignoring case and accents', () => {
	const items = itemsOf([
		post(1, { tweetBy: { userName: 'zedd', fullName: 'Zed' } }),
		post(2, { tweetBy: { userName: 'Emile99', fullName: 'Émile' } }),
		post(3, { tweetBy: { userName: 'adam', fullName: 'adam' } }),
		post(4, { tweetBy: { userName: 'BobBuilder', fullName: 'Bob the Builder' } }),
		post(5, { tweetBy: { userName: 'BobBuilder', fullName: 'Bob the Builder' } }),
		post(6, { tweetBy: { userName: 'NoName' } }),
	]);
	assert.deepEqual(counts(items, {}).authors, [
		{ handle: 'bobbuilder', name: 'Bob the Builder', count: 2 },
		{ handle: 'adam', name: 'adam', count: 1 },
		{ handle: 'emile99', name: 'Émile', count: 1 },
		{ handle: 'noname', name: 'NoName', count: 1 },
		{ handle: 'zedd', name: 'Zed', count: 1 },
	]);
});

test('a bookmark with no author handle adds no author option but still counts toward the other facets', () => {
	const items = itemsOf([{ id: '1', fullText: 'orphan', lang: 'en' }, post(2, { lang: 'en' })]);
	const result = counts(items, {});
	assert.deepEqual(result.authors, [{ handle: 'alice', name: 'Alice', count: 1 }]);
	assert.deepEqual(result.languages, { en: 2 });
	assert.deepEqual(result.kinds, { post: 2 });
});

test('facet counts of no items are all empty', () => {
	assert.deepEqual(logic.facetCounts([], logic.emptyFilters()), { folders: {}, authors: [], kinds: {}, media: {}, languages: {} });
});

test('every facet count equals the number of results of selecting that option', () => {
	const items = itemsOf(makeExport({ count: 400, seed: 7 }).bookmarks);
	const folderId = items.flatMap((item) => item.x.folderIds)[0];
	const scenarios = [
		{},
		{ search: 'cafe' },
		{ search: 'notes reading' },
		{ hasLinks: true },
		{ from: '2023-01-01', to: '2024-12-31' },
		{ authors: ['alice', 'grace'], kinds: ['post'], search: 'a' },
		{ folder: folderId, languages: ['en'], media: ['photo', 'video'] },
		{ folder: 'none', kinds: ['reply', 'quote'], hasLinks: true },
		{ search: 'nothing matches this at all' },
	];
	for (const scenario of scenarios) {
		const base = filters(scenario);
		const result = logic.facetCounts(items, base);
		const label = JSON.stringify(scenario);
		const selected = (override) => logic.applyFilters(items, { ...base, ...override }).length;

		assert.ok(Object.keys(result.folders).length > 1, label);
		for (const [key, count] of Object.entries(result.folders)) assert.equal(count, selected({ folder: key }), `${label} folder ${key}`);
		assert.ok(result.authors.length > 5, label);
		for (const { handle, count } of result.authors) assert.equal(count, selected({ authors: [handle] }), `${label} author ${handle}`);
		assert.ok(Object.keys(result.kinds).length > 1, label);
		for (const [kind, count] of Object.entries(result.kinds)) assert.equal(count, selected({ kinds: [kind] }), `${label} kind ${kind}`);
		assert.ok(Object.keys(result.media).length > 1, label);
		for (const [type, count] of Object.entries(result.media)) assert.equal(count, selected({ media: [type] }), `${label} media ${type}`);
		assert.ok(Object.keys(result.languages).length > 1, label);
		for (const [lang, count] of Object.entries(result.languages)) assert.equal(count, selected({ languages: [lang] }), `${label} language ${lang}`);
	}
});

test('facet options are listed from the items, whatever the filters are', () => {
	const items = itemsOf(makeExport({ count: 200, seed: 3 }).bookmarks);
	const keysOf = (result) => ({
		folders: Object.keys(result.folders).sort(),
		authors: result.authors.map((a) => a.handle).sort(),
		kinds: Object.keys(result.kinds).sort(),
		media: Object.keys(result.media).sort(),
		languages: Object.keys(result.languages).sort(),
	});
	const open = keysOf(logic.facetCounts(items, logic.emptyFilters()));
	const closed = keysOf(logic.facetCounts(items, filters({ search: 'zzzz nothing', hasLinks: true, from: '2030-01-01' })));
	assert.deepEqual(closed, open);
	assert.ok(open.authors.length > 5 && open.languages.length > 2);
});
