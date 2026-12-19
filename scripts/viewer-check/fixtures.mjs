// The synthetic exports the checks load into the page, and the files they are written to.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLogic } from '../../test-helpers/load-logic.js';
import { makeExport } from '../../test-helpers/synthetic-export.js';

const logic = loadLogic();

export const BIG = makeExport({ count: 1000, seed: 1 });
export const BIG_DATA = logic.loadExport(BIG).data;
const SMALL = makeExport({ count: 30, seed: 2 });
export const SMALL_DATA = logic.loadExport(SMALL).data;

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
export function groupsExport() {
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

// Seven bookmarks for sorting by author: names, authors with no full name (the handle stands in), a blank full name, and
// two bookmarks with no author at all (s1 has no tweetBy, s5 an empty one). Those two have no name to sort by.
export function authorSortExport() {
	const post = (id, position, fullText, tweetBy) => ({ id, position, fullText, ...(tweetBy === undefined ? {} : { tweetBy }) });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: [
			post('s1', 0, 'No author at all'),
			post('s2', 1, 'No full name, handle zed', { userName: 'zed' }),
			post('s3', 2, 'A full name', { userName: 'alice', fullName: 'Alice Archer' }),
			post('s4', 3, 'A blank full name', { userName: 'bob', fullName: '   ' }),
			post('s5', 4, 'An empty author', { userName: '', fullName: '' }),
			post('s6', 5, 'No full name, handle dave', { userName: 'dave' }),
			post('s7', 6, 'A full name far down the alphabet', { userName: 'amy', fullName: 'Zoe Zhang' }),
		],
	};
}

// 120 authors with one post each, for the author list's limit of 50.
// Posts for the six-line clamp: a long post whose only "zebrafinch" is at its very end (and "aardvark" in its first line),
// a Japanese post that fills more than six lines in a 320px column but fewer on a wide screen, and one that never does.
export const CLAMP_IDS = { long: 'c1', tallJapanese: 'c2', shortJapanese: 'c3' };
function clampExport() {
	const by = { userName: 'clampy', fullName: 'Clamp Person' };
	const filler = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long post that keeps going for a while.`).join('\n');
	const post = (id, position, fullText) => ({ id, position, fullText, tweetBy: by, createdAt: '2024-03-05T10:00:00.000Z', lang: 'en' });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: [
			post(CLAMP_IDS.long, 0, `Aardvark first.\n${filler}\nThe last word is zebrafinch.`),
			post(CLAMP_IDS.tallJapanese, 1, '今日は新しいツールについてメモを書きました。とても役に立つ記事なので後で読みます。'.repeat(3)),
			post(CLAMP_IDS.shortJapanese, 2, 'プログラミングの基本をもう一度学び直す。とても役に立つ記事なので後で読みます。今日は新しいツールについてメモを書きました。'),
			post('c4', 3, 'A short post.'),
		],
	};
}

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

export function writeFiles(dir) {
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
		clamp: write('clamp.json', clampExport()),
		authorSort: write('author-sort.json', authorSortExport()),
		partial: write('partial.json', partial),
		newer: write('newer.json', { ...makeExport({ count: 30, seed: 4 }), schemaVersion: 2 }),
		invalidJson: write('broken.json', '{"bookmarks": [ {"id": "1", '),
		notExport: write('not-export.json', { hello: 'world', items: [1, 2, 3] }),
		allInvalid: write('all-invalid.json', { schemaVersion: 1, complete: true, bookmarks: [1, 'two', { fullText: 'no id' }] }),
		empty: write('empty.json', { schemaVersion: 1, complete: true, exportedAt: '2026-12-20T09:30:00.000Z', folders: [], bookmarks: [] }),
	};
}
