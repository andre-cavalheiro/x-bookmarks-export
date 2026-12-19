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
const by = (userName, fullName) => ({ tweetBy: fullName === undefined ? { userName } : { userName, fullName } });
// The two barest bookmarks the viewer accepts: no counts, no date, no position, no folders, no language.
const bare = (id) => ({ id: String(id), fullText: `bare ${id}`, tweetBy: { userName: 'bare' } });
const anon = (id) => ({ id: String(id), fullText: `anon ${id}` }); // not even an author
const itemsOf = (bookmarks) => {
	const result = logic.loadExport({ bookmarks });
	assert.equal(result.ok, true, result.message);
	return result.data.items;
};
const ids = (items) => items.map((item) => item.id);
const sorted = (items, key, reversed) => ids(logic.sortItems(items, key, reversed));
const summary = (groups) => groups.map((group) => ({ key: group.key, label: group.label, ids: ids(group.items) }));
const deepFreeze = (value) => {
	if (value && typeof value === 'object' && !Object.isFrozen(value)) {
		Object.freeze(value);
		Object.values(value).forEach(deepFreeze);
	}
	return value;
};

// ---- the key lists ---------------------------------------------------------------------------------------------------

test('SORT_KEYS and GROUP_KEYS list the options in order and cannot be changed', () => {
	assert.deepEqual([...logic.SORT_KEYS], ['bookmarked', 'date', 'likes', 'views', 'author']);
	assert.deepEqual([...logic.GROUP_KEYS], ['none', 'folder', 'author', 'month', 'language', 'domain']);
	assert.equal(Object.isFrozen(logic.SORT_KEYS), true);
	assert.equal(Object.isFrozen(logic.GROUP_KEYS), true);
});

// ---- sortItems -----------------------------------------------------------------------------------------------------

test('bookmarked: position ascending (newest bookmark first); reversed flips it; missing positions go last either way', () => {
	const items = itemsOf([
		bare('m1'),
		post('a', { position: 2 }),
		post('m2', { position: null }),
		post('b', { position: 0 }),
		post('m3', { position: '1' }), // a number written as text is not a position
		post('c', { position: 3 }),
		post('d', { position: 1 }),
	]);
	assert.deepEqual(sorted(items, 'bookmarked'), ['b', 'd', 'a', 'c', 'm1', 'm2', 'm3']);
	assert.deepEqual(sorted(items, 'bookmarked', true), ['c', 'a', 'd', 'b', 'm1', 'm2', 'm3']);
});

test('date: newest post first by the moment in time (not the text); reposts use the original post; undated go last', () => {
	const items = itemsOf([
		post('nodate1', { createdAt: 'garbage' }),
		post('a', { createdAt: '2024-01-10T08:00:00.000Z' }),
		post('nodate2'),
		post('b', { createdAt: '2025-06-01T00:00:00.000Z' }),
		post('c', { createdAt: '2023-03-05T00:00:00.000Z' }),
		// An hour-offset time that is later in UTC than 'y' although its text sorts earlier.
		post('x', { createdAt: '2024-03-31T23:30:00-05:00' }),
		post('y', { createdAt: '2024-04-01T00:10:00.000Z' }),
		// The repost's own date (2020) is ignored: the original post was written in December 2024.
		post('r', { createdAt: '2020-01-01T00:00:00.000Z', retweetedTweet: { id: 'r0', fullText: 'orig', createdAt: '2024-12-31T12:00:00.000Z', tweetBy: { userName: 'bob' } } }),
	]);
	assert.deepEqual(sorted(items, 'date'), ['b', 'r', 'x', 'y', 'a', 'c', 'nodate1', 'nodate2']);
	assert.deepEqual(sorted(items, 'date', true), ['c', 'a', 'y', 'x', 'r', 'b', 'nodate1', 'nodate2']);
});

test('likes: highest first, zero counts as a value, missing or non-numeric counts go last in both directions, ties keep input order', () => {
	const items = itemsOf([
		bare('m1'),
		post('a', { likeCount: 10 }),
		post('zero', { likeCount: 0 }),
		post('m2', { likeCount: '99' }),
		post('c', { likeCount: 250 }),
		post('a2', { likeCount: 10 }), // ties with 'a'
		post('m3', { likeCount: null }),
		// The likes of a repost are the original post's likes.
		post('g', { likeCount: 1, retweetedTweet: { id: 'g0', fullText: 'orig', likeCount: 500, tweetBy: { userName: 'bob' } } }),
	]);
	assert.deepEqual(sorted(items, 'likes'), ['g', 'c', 'a', 'a2', 'zero', 'm1', 'm2', 'm3']);
	assert.deepEqual(sorted(items, 'likes', true), ['zero', 'a', 'a2', 'c', 'g', 'm1', 'm2', 'm3']);
});

test('views: highest first, reversed lowest first, missing last in both directions, independent of likes', () => {
	const items = itemsOf([
		post('a', { viewCount: 1000, likeCount: 1 }),
		bare('m1'),
		post('b', { viewCount: 5, likeCount: 900 }),
		post('c', { viewCount: 70000, likeCount: 50 }),
		post('m2', { likeCount: 3 }), // has likes, no views
		post('d', { viewCount: 1000, likeCount: 7 }), // ties with 'a'
	]);
	assert.deepEqual(sorted(items, 'views'), ['c', 'a', 'd', 'b', 'm1', 'm2']);
	assert.deepEqual(sorted(items, 'views', true), ['b', 'a', 'd', 'c', 'm1', 'm2']);
});

test('author: A to Z by normalized name (accents and case ignored), then handle; reversed flips both; no name goes last', () => {
	const items = itemsOf([
		anon('m1'), // no author at all
		post('e', by('zed', 'Zed')),
		post('b', by('zz_alice', 'alice')),
		post('a', by('emile', 'Émile Zola')),
		post('c', by('aa_alice', 'Alice')), // same normalized name as 'b'; the handle breaks the tie
		post('d', by('bob', 'Bob')),
		post('m2', by('', '')),
		post('c2', by('aa_alice', 'ALICE')), // same name and handle as 'c': input order decides
		post('m3', by('ws', '   ')), // a name of only spaces is no name, so the handle "ws" is the name (between "emile zola" and "zed")
		post('m4', by('', '   ')), // blank name and no handle: nothing to sort by
	]);
	assert.deepEqual(sorted(items, 'author'), ['c', 'c2', 'b', 'd', 'a', 'm3', 'e', 'm1', 'm2', 'm4']);
	assert.deepEqual(sorted(items, 'author', true), ['e', 'm3', 'a', 'd', 'b', 'c', 'c2', 'm1', 'm2', 'm4']);
});

test('author: a bookmark with a handle but no full name sorts by the handle', () => {
	const items = itemsOf([post('z', by('Zulu')), post('a', by('Alpha')), post('m', by('mike', 'Mike'))]);
	assert.deepEqual(sorted(items, 'author'), ['a', 'm', 'z']);
});

test('author: names are compared by code unit, not by the machine locale', () => {
	// By code unit: "a-b" (U+002D) < "a_b" (U+005F) < "abc" < "~z" (U+007E). A locale-aware comparison would put "~z"
	// first and "a_b" before "a-b".
	const items = itemsOf([post('3', by('u3', '~z')), post('2', by('u2', 'abc')), post('1', by('u1', 'a_b')), post('0', by('u0', 'a-b'))]);
	assert.deepEqual(sorted(items, 'author'), ['0', '1', '2', '3']);
});

test('ties keep the incoming order in both directions, for every key', () => {
	// Every item has the same value for every sort key, so nothing may move, whichever way the sort runs.
	const items = itemsOf(
		['t3', 't1', 't2'].map((id) => post(id, { position: 4, createdAt: '2024-05-05T05:05:05.000Z', likeCount: 8, viewCount: 80 })),
	);
	for (const key of logic.SORT_KEYS) {
		assert.deepEqual(sorted(items, key), ['t3', 't1', 't2'], key);
		assert.deepEqual(sorted(items, key, true), ['t3', 't1', 't2'], key);
	}
});

test('an almost empty bookmark sorts last, in both directions, for every key, without throwing', () => {
	const full = (n) =>
		post(`f${n}`, { position: n, createdAt: `2024-0${n}-01T00:00:00.000Z`, likeCount: n * 10, viewCount: n * 100, ...by(`h${n}`, `Name ${n}`) });
	// The bare ones come first in the input, so only a real "missing goes last" rule can move them. 'bare' has an author
	// handle (so it has a name to sort by, "bare", which comes before "name 1"); 'anon' has no author and is last everywhere.
	const items = itemsOf([bare('bare'), anon('anon'), full(3), full(1), full(2)]);
	const expected = {
		bookmarked: [['f1', 'f2', 'f3', 'bare', 'anon'], ['f3', 'f2', 'f1', 'bare', 'anon']],
		date: [['f3', 'f2', 'f1', 'bare', 'anon'], ['f1', 'f2', 'f3', 'bare', 'anon']],
		likes: [['f3', 'f2', 'f1', 'bare', 'anon'], ['f1', 'f2', 'f3', 'bare', 'anon']],
		views: [['f3', 'f2', 'f1', 'bare', 'anon'], ['f1', 'f2', 'f3', 'bare', 'anon']],
		author: [['bare', 'f1', 'f2', 'f3', 'anon'], ['f3', 'f2', 'f1', 'bare', 'anon']],
	};
	assert.deepEqual(Object.keys(expected), [...logic.SORT_KEYS]);
	for (const key of logic.SORT_KEYS) {
		assert.deepEqual(sorted(items, key, false), expected[key][0], `${key} forward`);
		assert.deepEqual(sorted(items, key, true), expected[key][1], `${key} reversed`);
	}
});

test('sortItems returns a new array, never changes its input, and falls back to bookmarked order for an unknown key', () => {
	const items = deepFreeze(itemsOf([post('b', { position: 1 }), post('a', { position: 0 }), post('c', { position: 2 })]));
	const result = logic.sortItems(items, 'likes');
	assert.notEqual(result, items);
	assert.deepEqual(ids(items), ['b', 'a', 'c']);
	assert.equal(result[0], items[0], 'the very same item objects, not copies');
	assert.deepEqual(sorted(items, 'nonsense'), ['a', 'b', 'c']);
	assert.deepEqual(sorted(items, undefined), ['a', 'b', 'c']);
	assert.deepEqual(sorted(items, 'nonsense', true), ['c', 'b', 'a']);
	assert.deepEqual(logic.sortItems([], 'date'), []);
	assert.deepEqual(logic.sortItems(undefined, 'date'), []);
});

test('sortItems copes with a 5,000-bookmark export for every key and direction', () => {
	const result = logic.loadExport(makeExport({ count: 5000 }));
	assert.equal(result.ok, true);
	const items = result.data.items;
	for (const key of logic.SORT_KEYS) {
		for (const reversed of [false, true]) {
			const out = logic.sortItems(items, key, reversed);
			assert.equal(out.length, items.length);
			assert.equal(new Set(out).size, items.length);
		}
	}
	const byLikes = logic.sortItems(items, 'likes').map((item) => item.x.post.likeCount);
	const firstMissing = byLikes.findIndex((value) => typeof value !== 'number');
	assert.ok(firstMissing > 0 && byLikes.slice(firstMissing).every((value) => typeof value !== 'number'));
	for (let i = 1; i < firstMissing; i += 1) assert.ok(byLikes[i - 1] >= byLikes[i]);
});

// ---- groupItems: none ----------------------------------------------------------------------------------------------------

test('none: one group with key "" holding every item in the incoming order; nothing at all gives no groups for any key', () => {
	const items = itemsOf([post('3'), post('1'), post('2')]);
	const groups = logic.groupItems(items, 'none', []);
	assert.deepEqual(summary(groups), [{ key: '', label: 'All bookmarks', ids: ['3', '1', '2'] }]);
	assert.notEqual(groups[0].items, items);
	assert.equal(groups[0].items[0], items[0]);
	for (const key of logic.GROUP_KEYS) assert.deepEqual(logic.groupItems([], key, []), [], key);
});

test('an unknown group key groups like none', () => {
	const items = itemsOf([post('1'), post('2')]);
	assert.deepEqual(summary(logic.groupItems(items, 'nonsense', [])), [{ key: '', label: 'All bookmarks', ids: ['1', '2'] }]);
});

// ---- groupItems: folder ------------------------------------------------------------------------------------------------------

const FOLDERS = [
	{ id: '10', name: 'Recipes' },
	{ id: '20', name: 'Dev tools' },
	{ id: '30', name: 'Ärzte' },
];

test('folder: a bookmark in two folders is listed in both, in incoming order, and "No folder" comes last', () => {
	const items = itemsOf([
		post('1', { folderIds: [] }),
		post('2', { folderIds: ['10', '20'] }),
		post('3', { folderIds: ['20'] }),
		post('4'), // no folderIds at all
		post('5', { folderIds: ['20', '10'] }),
		post('6', { folderIds: [] }),
	]);
	assert.deepEqual(summary(logic.groupItems(items, 'folder', FOLDERS)), [
		{ key: '20', label: 'Dev tools', ids: ['2', '3', '5'] },
		{ key: '10', label: 'Recipes', ids: ['2', '5'] },
		{ key: 'none', label: 'No folder', ids: ['1', '4', '6'] },
	]);
});

test('folder: "No folder" stays last even when it is the biggest group', () => {
	const items = itemsOf([post('1'), post('2'), post('3'), post('4', { folderIds: ['10'] })]);
	assert.deepEqual(
		summary(logic.groupItems(items, 'folder', FOLDERS)).map((group) => group.key),
		['10', 'none'],
	);
});

test('folder: groups of equal size are ordered by normalized name; unknown or nameless folders are labelled by their id', () => {
	const items = itemsOf([
		post('1', { folderIds: ['30'] }),
		post('2', { folderIds: ['10'] }),
		post('3', { folderIds: ['20'] }),
		post('4', { folderIds: ['99'] }), // not in the folder list
		post('5', { folderIds: ['77'] }), // listed, but with no name
		post('6', { folderIds: ['88'] }), // listed, but with a blank name
	]);
	const folders = [...FOLDERS, { id: '77' }, { id: '88', name: '  ' }, { name: 'No id at all' }, null];
	assert.deepEqual(
		summary(logic.groupItems(items, 'folder', folders)).map((group) => [group.key, group.label]),
		[
			['77', '77'], // digits sort before letters
			['88', '88'],
			['99', '99'],
			['30', 'Ärzte'], // normalized "arzte" sorts before "dev tools" and "recipes"
			['20', 'Dev tools'],
			['10', 'Recipes'],
		],
	);
});

test('folder: ids may be numbers, junk entries are ignored, and a missing folder list is fine', () => {
	const items = itemsOf([
		post('1', { folderIds: [10, 10, '10'] }), // the same folder three ways: listed once
		post('2', { folderIds: [null, {}, 7] }), // junk is skipped, 7 is a folder
		post('3', { folderIds: [null] }), // only junk: no folder
	]);
	assert.deepEqual(summary(logic.groupItems(items, 'folder', [{ id: '10', name: 'Ten' }])), [
		{ key: '7', label: '7', ids: ['2'] }, // same size as "Ten"; the label "7" sorts before "ten"
		{ key: '10', label: 'Ten', ids: ['1'] },
		{ key: 'none', label: 'No folder', ids: ['3'] },
	]);
	assert.deepEqual(summary(logic.groupItems(items, 'folder', undefined)).map((group) => group.label), ['10', '7', 'No folder']);
});

// ---- groupItems: author ------------------------------------------------------------------------------------------------------

test('author: by handle (any case), labelled "Name (@handle)" with the handle as written; biggest first, then name; "Unknown" last', () => {
	const items = itemsOf([
		anon('u1'),
		post('1', by('Zoe', 'Zoe Z')),
		post('2', by('BobBuilder', 'Bob the Builder')),
		post('3', by('bobbuilder', 'Bob the Builder')), // the same handle in another case: one author
		post('4', by('amy', 'Ámy A')),
		anon('u2'),
		anon('u3'),
		post('5', by('nofull', '   ')),
	]);
	assert.deepEqual(summary(logic.groupItems(items, 'author', [])), [
		{ key: 'bobbuilder', label: 'Bob the Builder (@BobBuilder)', ids: ['2', '3'] },
		{ key: 'nofull', label: '@nofull', ids: ['5'] }, // a blank name leaves only the handle; "@" sorts before letters
		{ key: 'amy', label: 'Ámy A (@amy)', ids: ['4'] }, // normalized "amy a (@amy)" sorts before "zoe z (@zoe)"
		{ key: 'zoe', label: 'Zoe Z (@Zoe)', ids: ['1'] },
		{ key: '', label: 'Unknown', ids: ['u1', 'u2', 'u3'] }, // bigger than every other group, still last
	]);
});

test('author: the label is just "@handle" when the name is the handle (case and accents ignored), otherwise "Name (@handle)"', () => {
	const items = itemsOf([
		post('1', by('Zed', 'Zed')), // the same
		post('2', by('Amy', 'AMY')), // differs by case only
		post('3', by('emile', 'Émile')), // differs by accents only
		post('4', by('bob', 'Bob Builder')), // really a different name
		post('5', by('Cy', '  Cy  ')), // padded
		post('6', by('dee')), // no full name
		post('7', by('Eve', '   ')), // blank full name
		post('8', by('Fay_', 'Fay')), // close, but not the same
	]);
	const labels = Object.fromEntries(logic.groupItems(items, 'author', []).map((group) => [group.key, group.label]));
	assert.deepEqual(labels, {
		zed: '@Zed',
		amy: '@Amy',
		emile: '@emile',
		bob: 'Bob Builder (@bob)',
		cy: '@Cy',
		dee: '@dee',
		eve: '@Eve',
		fay_: 'Fay (@Fay_)',
	});
});

// ---- groupItems: month -------------------------------------------------------------------------------------------------------

test('month: newest first whatever the sizes, labelled like "March 2024" in UTC; undated posts go last as "Unknown"', () => {
	const items = itemsOf([
		post('u1'),
		post('1', { createdAt: '2024-03-05T10:00:00.000Z' }),
		post('2', { createdAt: '2023-12-31T23:59:59.000Z' }),
		post('3', { createdAt: '2023-12-01T00:00:00.000Z' }),
		post('4', { createdAt: '2025-01-15T00:00:00.000Z' }),
		post('5', { createdAt: '2024-03-31T23:30:00-05:00' }), // April in UTC
		post('6', { createdAt: '2023-12-20T00:00:00.000Z' }),
		post('7', { createdAt: '1970-01-01T00:00:00.000Z' }),
		post('u2', { createdAt: 'not a date' }),
	]);
	assert.deepEqual(summary(logic.groupItems(items, 'month', [])), [
		{ key: '2025-01', label: 'January 2025', ids: ['4'] },
		{ key: '2024-04', label: 'April 2024', ids: ['5'] },
		{ key: '2024-03', label: 'March 2024', ids: ['1'] },
		{ key: '2023-12', label: 'December 2023', ids: ['2', '3', '6'] },
		{ key: '1970-01', label: 'January 1970', ids: ['7'] },
		{ key: '', label: 'Unknown', ids: ['u1', 'u2'] },
	]);
});

test('month: all twelve months get their English name', () => {
	const items = itemsOf(Array.from({ length: 12 }, (_, i) => post(i + 1, { createdAt: new Date(Date.UTC(2022, i, 15)).toISOString() })));
	assert.deepEqual(
		logic.groupItems(items, 'month', []).map((group) => group.label),
		['December', 'November', 'October', 'September', 'August', 'July', 'June', 'May', 'April', 'March', 'February', 'January'].map((name) => `${name} 2022`),
	);
});

// ---- groupItems: language ----------------------------------------------------------------------------------------------------

test('language: labelled with the English language name, biggest first then name; no language goes last as "Unknown"', () => {
	const items = itemsOf([
		post('u1'),
		post('1', { lang: 'pt' }),
		post('2', { lang: 'en' }),
		post('3', { lang: 'ar' }),
		post('4', { lang: 'en' }),
		post('5', { lang: 'en_US' }), // not a language code Intl accepts: shown as written
		post('u2', { lang: '' }),
		post('6', { lang: 'en' }),
	]);
	assert.deepEqual(summary(logic.groupItems(items, 'language', [])), [
		{ key: 'en', label: 'English', ids: ['2', '4', '6'] },
		{ key: 'ar', label: 'Arabic', ids: ['3'] },
		{ key: 'en_US', label: 'en_US', ids: ['5'] },
		{ key: 'pt', label: 'Portuguese', ids: ['1'] },
		{ key: '', label: 'Unknown', ids: ['u1', 'u2'] },
	]);
});

test('language: "und" (undetermined) is labelled "Undetermined" and ordered by that name', () => {
	const items = itemsOf([post('1', { lang: 'en' }), post('2', { lang: 'und' }), post('3', { lang: 'und' }), post('4', { lang: 'ar' })]);
	assert.deepEqual(summary(logic.groupItems(items, 'language', [])), [
		{ key: 'und', label: 'Undetermined', ids: ['2', '3'] },
		{ key: 'ar', label: 'Arabic', ids: ['4'] },
		{ key: 'en', label: 'English', ids: ['1'] },
	]);
});

// ---- groupItems: domain ------------------------------------------------------------------------------------------------------

test('domain: by the first link outside x.com and twitter.com; "No link" goes last even when biggest; size then name otherwise', () => {
	const links = (...urls) => ({ entities: { urls } });
	const items = itemsOf([
		post('n1'),
		post('1', links('https://www.zeta.example/a')),
		post('2', links('https://x.com/someone/status/1', 'https://alpha.example/b')), // skips the x.com link
		post('3', links('https://x.com/someone/status/2')), // only an x.com link: no link
		post('4', links('https://zeta.example/c')), // "www." is not part of the domain
		post('5', links('https://alpha.example/d')),
		post('6', links('https://beta.example/e')),
		post('n2', links()),
	]);
	assert.deepEqual(summary(logic.groupItems(items, 'domain', [])), [
		{ key: 'alpha.example', label: 'alpha.example', ids: ['2', '5'] },
		{ key: 'zeta.example', label: 'zeta.example', ids: ['1', '4'] },
		{ key: 'beta.example', label: 'beta.example', ids: ['6'] },
		{ key: '', label: 'No link', ids: ['n1', '3', 'n2'] },
	]);
});

// ---- groupItems: robustness --------------------------------------------------------------------------------------------------

test('an almost empty bookmark lands in the right "missing" group for every key without throwing', () => {
	const items = itemsOf([bare('bare'), anon('anon')]);
	assert.deepEqual(summary(logic.groupItems(items, 'folder', FOLDERS)), [{ key: 'none', label: 'No folder', ids: ['bare', 'anon'] }]);
	assert.deepEqual(summary(logic.groupItems(items, 'month', FOLDERS)), [{ key: '', label: 'Unknown', ids: ['bare', 'anon'] }]);
	assert.deepEqual(summary(logic.groupItems(items, 'language', FOLDERS)), [{ key: '', label: 'Unknown', ids: ['bare', 'anon'] }]);
	assert.deepEqual(summary(logic.groupItems(items, 'domain', FOLDERS)), [{ key: '', label: 'No link', ids: ['bare', 'anon'] }]);
	assert.deepEqual(summary(logic.groupItems(items, 'author', FOLDERS)), [
		{ key: 'bare', label: '@bare', ids: ['bare'] }, // its name is its handle
		{ key: '', label: 'Unknown', ids: ['anon'] },
	]);
});

test('groupItems never changes its inputs and returns new arrays; every item appears (folders aside) exactly once', () => {
	const items = deepFreeze(itemsOf(makeExport({ count: 60 }).bookmarks));
	const folders = deepFreeze(makeExport({ count: 60 }).folders);
	for (const key of logic.GROUP_KEYS) {
		const groups = logic.groupItems(items, key, folders);
		assert.ok(groups.length > 0, key);
		assert.ok(groups.every((group) => group.items.length > 0), `${key}: no empty groups`);
		assert.ok(groups.every((group) => group.items !== items && Array.isArray(group.items)), key);
		if (key !== 'folder') {
			const all = groups.flatMap((group) => ids(group.items));
			assert.deepEqual([...all].sort(), ids(items).sort(), key);
		}
		// Inside each group the incoming order is kept.
		const position = new Map(items.map((item, i) => [item, i]));
		for (const group of groups) {
			const order = group.items.map((item) => position.get(item));
			assert.deepEqual(order, [...order].sort((a, b) => a - b), `${key} / ${group.label}`);
		}
	}
	assert.equal(items.length, 60);
});

test('groupItems copes with a 5,000-bookmark export for every key', () => {
	const exported = makeExport({ count: 5000 });
	const result = logic.loadExport(exported);
	assert.equal(result.ok, true);
	for (const key of logic.GROUP_KEYS) {
		const groups = logic.groupItems(result.data.items, key, result.data.folders);
		const total = groups.reduce((sum, group) => sum + group.items.length, 0);
		assert.ok(total >= result.data.items.length, key); // folder groups may count a bookmark more than once
	}
});
