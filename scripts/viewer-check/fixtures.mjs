// The synthetic exports the checks load into the page, and the files they are written to.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLogic } from '../../test-helpers/load-logic.js';
import { makeExport } from '../../test-helpers/synthetic-export.js';
import { buildViewerHtml } from '../../src/viewer-html.js';
import { VIEWER_DIR } from './browser.mjs';

export const logic = loadLogic(); // the checks work out what the page should show with logic.js, in Node, not by reading the page back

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

// Posts for the eight-line clamp: a long post whose only "zebrafinch" is at its very end (and "aardvark" in its first line),
// a Japanese post that fills more than eight lines in a 320px window but fewer on a wide screen, and one that never does.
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

// 120 authors for the author list's limit of 50, with unequal numbers of posts (1 to 6), so the order "selected first, then
// by count" beyond the first 50 can be told from the alphabetical order. The last author, writer119, has the most posts.
export const AUTHOR_POSTS = Array.from({ length: 120 }, (_, i) => (i % 20 === 19 ? 6 : i % 10 === 7 ? 3 : i % 6 === 0 ? 2 : 1));
export const AUTHORS_TOTAL = AUTHOR_POSTS.reduce((sum, count) => sum + count, 0);
export const writerHandle = (i) => `writer${String(i).padStart(3, '0')}`;
function authorsExport() {
	let position = 0;
	const bookmarks = AUTHOR_POSTS.flatMap((count, i) =>
		Array.from({ length: count }, () => {
			position += 1;
			return { id: String(9000 + position), position, fullText: `Post ${position}`, tweetBy: { userName: writerHandle(i), fullName: `Writer ${String(i).padStart(3, '0')}` } };
		}),
	);
	return { schemaVersion: 1, complete: true, exportedAt: '2026-12-20T09:30:00.000Z', folders: [], bookmarks };
}

export const AUTHORS_DATA = logic.loadExport(authorsExport()).data;

// A bookmark whose folder id (404) is in no folder of the file, next to one in a listed folder, one in no folder, and one with
// no folder list at all: the row shows the id for the folder it cannot name.
function folderGapExport() {
	const by = { userName: 'gap', fullName: 'Gap Person' };
	const post = (id, position, fullText, more = {}) => ({ id, position, fullText, tweetBy: by, ...more });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [{ id: '601', name: 'Listed folder' }],
		bookmarks: [post('f1', 0, 'In a listed folder', { folderIds: ['601'] }), post('f2', 1, 'In a folder the file does not list', { folderIds: ['404'] }), post('f3', 2, 'In both', { folderIds: ['601', '404'] }), post('f4', 3, 'In none', { folderIds: [] }), post('f5', 4, 'No folder list')],
	};
}

// Sixty posts with one long post far down the list (its row starts beyond four screens), so its eight-line clamp is measured only
// when the list is scrolled to it; and a file of two short posts, one of which is very wide letters, for text at a large size.
export const CLAMP_FAR_ID = 'far-long';
function clampFarExport() {
	const by = { userName: 'far', fullName: 'Far Person' };
	const filler = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long post that keeps going for a while.`).join('\n');
	const post = (id, position, fullText) => ({ id, position, fullText, tweetBy: by, createdAt: '2024-03-05T10:00:00.000Z', lang: 'en' });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: Array.from({ length: 60 }, (_, i) => post(i === 45 ? CLAMP_FAR_ID : `far-${i}`, i, i === 45 ? filler : `A short post, number ${i}.`)),
	};
}
export const CLAMP_WIDE_IDS = { wide: 'w1', plain: 'w2' };
function clampWideExport() {
	const by = { userName: 'wide', fullName: 'Wide Person' };
	const post = (id, position, fullText) => ({ id, position, fullText, tweetBy: by, createdAt: '2024-03-05T10:00:00.000Z', lang: 'en' });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: [post(CLAMP_WIDE_IDS.wide, 0, 'W'.repeat(30)), post(CLAMP_WIDE_IDS.plain, 1, 'A short post.')],
	};
}

// Folder "Hundred" holds exactly 100 bookmarks (one batch) and "Sixty" 60 (groups list the biggest first), so the first batch ends where the first group does.
export const EXACT = { first: 'Hundred', second: 'Sixty', firstCount: 100, secondCount: 60 };
export const EXACT_DATA = () => logic.loadExport(exactExport()).data;
function exactExport() {
	const by = { userName: 'exact', fullName: 'Exact Person' };
	const folders = [{ id: '701', name: EXACT.first }, { id: '702', name: EXACT.second }];
	const bookmarks = [
		...Array.from({ length: EXACT.firstCount }, (_, i) => ({ id: `e${i}`, position: i, fullText: `In the first folder ${i}`, tweetBy: by, folderIds: ['701'] })),
		...Array.from({ length: EXACT.secondCount }, (_, i) => ({ id: `m${i}`, position: EXACT.firstCount + i, fullText: `In the second folder ${i}`, tweetBy: by, folderIds: ['702'] })),
	];
	return { schemaVersion: 1, complete: true, exportedAt: '2026-12-20T09:30:00.000Z', folders, bookmarks };
}

// Cards (checks-cards.mjs): a full post (verified author with a handle X allows, counts of every kind including a zero and a
// missing one, a folder, photos and a link), the minimal bookmark (an id and nothing else), an author whose handle is not one X
// allows and whose text holds markup and data:/javascript: addresses, an older post by an unverified author, and texts of exactly
// eight and of nine lines (one fits the fold, the other does not). Dates: k1 in the current year (UTC), k4 in 2023.
// Then the quoted posts and the repost: a quote from a past year (its date a minute before the new year in UTC), one from the
// current year (a minute after it began), quoted texts of exactly four and of five lines, one that is three lines wide and
// seven on a phone, a quote whose name, handle and date link all fit on its first line, a quote of a quote, a hostile quote, a quote with no author and no date, an author with a blank handle (with
// and without a name, in the post and in the quote), a quote of very long words, and a repost of a post that has a quote.
export const CARD_IDS = {
	full: '1790000000000000201',
	minimal: 'k2',
	hostile: '1790000000000000203',
	older: '1790000000000000204',
	eight: 'k5',
	nine: 'k6',
	quote: '1790000000000000205',
	quoteNow: '1790000000000000206',
	quoteFour: 'k7',
	quoteFive: 'k8',
	quoteWrap: 'k9',
	quoteDeep: 'k10',
	quoteHostile: 'k11',
	quoteBare: 'k12',
	blank: 'k13',
	blankNoName: 'k14',
	quoteLong: 'k15',
	repost: '1790000000000000207',
	quoteTiny: 'k16',
};
export const CARD_YEAR = new Date().getUTCFullYear();
export const CARD_HOSTILE_TEXT = '<b>bold</b> <img src=x onerror=alert(1)> data:text/html,<script>alert(1)</script> javascript:alert(1) https://example.com/ok';
const lines = (count) => Array.from({ length: count }, (_, i) => `Line ${i + 1}`).join('\n');
export const CARD_FOLDER = { id: '901', name: 'Card folder' };
// What the quotes of the cards say, as it is in the file (post text arrives HTML-escaped) and as it must read on the page.
export const CARD_QUOTE = {
	text: 'Fish &amp; chips &lt;b&gt; at https://example.com/menu?a=1&amp;b=2 today',
	shown: 'Fish & chips <b> at https://example.com/menu?a=1&b=2 today',
	link: 'https://example.com/menu?a=1&b=2',
	url: 'https://x.com/Quinn_Q/status/1790000000000000301',
	inner: 'INNER-QUOTE-WORDS',
	innerName: 'Ines Inner',
	innerHandle: 'ines_inner',
	wrap: 'This quoted post is one paragraph with no line breaks, so how many lines it takes is only known once it is laid out: about three on a desktop, and seven or more on a phone.',
	longWord: `https://example.com/${'a'.repeat(300)} ${'W'.repeat(120)}`,
	longName: 'Supercalifragilisticexpialidocious_Quote_Author_Name_That_Never_Ends',
};
export function cardsExport() {
	const post = (id, position, fullText, tweetBy, more = {}) => ({ id, position, fullText, ...(tweetBy === undefined ? {} : { tweetBy }), ...more });
	const alice = { userName: 'Alice_B', fullName: 'Alice Archer', isVerified: true };
	const plain = { userName: 'plain_writer', fullName: 'Plain Writer', isVerified: false };
	const quinn = { userName: 'Quinn_Q', fullName: 'Quinn Quoted' };
	// A quoted post: the fields X gives it, the author always Quinn unless said.
	const quoted = (id, fullText, more = {}) => ({ id, fullText, tweetBy: quinn, createdAt: '2023-12-31T23:30:00.000Z', ...more });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [CARD_FOLDER],
		bookmarks: [
			post(CARD_IDS.full, 0, 'A full post with https://example.com/page in it.', alice, {
				url: `https://x.com/Alice_B/status/${CARD_IDS.full}`,
				createdAt: `${CARD_YEAR}-03-05T10:00:00.000Z`,
				replyCount: 87,
				retweetCount: 1234,
				likeCount: 0,
				viewCount: 48200,
				folderIds: [CARD_FOLDER.id],
				media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }, { type: 'photo', url: 'https://pbs.twimg.com/media/b.jpg' }],
				entities: { urls: ['https://example.com/page'] },
			}),
			{ id: CARD_IDS.minimal, position: 1 },
			post(CARD_IDS.hostile, 2, CARD_HOSTILE_TEXT, { userName: 'x/../evil', fullName: 'Evil Person' }, { createdAt: '2024-01-02T03:04:05.000Z' }),
			post(CARD_IDS.older, 3, 'An older post.', plain, { createdAt: '2023-12-14T23:30:00.000Z', likeCount: 3400000, bookmarkCount: 12 }),
			post(CARD_IDS.eight, 4, lines(8), plain, { createdAt: '2024-01-02T03:04:05.000Z' }),
			post(CARD_IDS.nine, 5, lines(9), plain, { createdAt: '2024-01-02T03:04:05.000Z' }),
			post(CARD_IDS.quote, 6, 'Quoting a post from a past year.', plain, {
				createdAt: '2024-01-02T03:04:05.000Z',
				quoted: quoted('1790000000000000301', CARD_QUOTE.text, { url: CARD_QUOTE.url }),
			}),
			post(CARD_IDS.quoteNow, 7, 'Quoting a post from this year.', plain, {
				createdAt: '2024-01-02T03:04:05.000Z',
				quoted: quoted('1790000000000000302', 'A short one.', { createdAt: `${CARD_YEAR}-01-01T00:30:00.000Z` }), // no address of its own: the id gives it
			}),
			post(CARD_IDS.quoteFour, 8, 'Four lines quoted.', plain, { createdAt: '2024-01-02T03:04:05.000Z', quoted: quoted('q4', lines(4)) }),
			post(CARD_IDS.quoteFive, 9, 'Five lines quoted.', plain, { createdAt: '2024-01-02T03:04:05.000Z', quoted: quoted('q5', lines(5)) }),
			post(CARD_IDS.quoteWrap, 10, 'A quote that wraps.', plain, { createdAt: '2024-01-02T03:04:05.000Z', quoted: quoted('q6', CARD_QUOTE.wrap) }),
			post(CARD_IDS.quoteDeep, 11, 'A quote of a quote.', plain, {
				createdAt: '2024-01-02T03:04:05.000Z',
				quoted: quoted('q7', 'Outer quoted words.', {
					tweetBy: { userName: 'olive_outer', fullName: 'Olive Outer' },
					quoted: quoted('q8', CARD_QUOTE.inner, { tweetBy: { userName: CARD_QUOTE.innerHandle, fullName: CARD_QUOTE.innerName } }),
				}),
			}),
			post(CARD_IDS.quoteHostile, 12, 'A hostile quote.', plain, {
				createdAt: '2024-01-02T03:04:05.000Z',
				quoted: { id: 'not-a-number', url: 'javascript:alert(1)', fullText: CARD_HOSTILE_TEXT, createdAt: '2024-02-03T04:05:06.000Z', tweetBy: { userName: 'x/../evil', fullName: '<b>Evil</b> Quoter' } },
			}),
			post(CARD_IDS.quoteBare, 13, 'A quote of nobody.', plain, { createdAt: '2024-01-02T03:04:05.000Z', quoted: { fullText: 'Only words.' } }),
			post(CARD_IDS.blank, 14, 'A blank handle.', { userName: '   ', fullName: 'Blank Handler' }, {
				createdAt: '2024-01-02T03:04:05.000Z',
				quoted: quoted('q9', 'Said by a blank handle.', { tweetBy: { userName: ' \t ', fullName: 'Blank Quoter' } }),
			}),
			post(CARD_IDS.blankNoName, 15, 'No name, a blank handle.', { userName: '  ' }, {
				createdAt: '2024-01-02T03:04:05.000Z',
				quoted: quoted('q10', 'Said by nobody.', { tweetBy: { userName: '\u00a0 ' } }),
			}),
			post(CARD_IDS.quoteLong, 16, 'A quote of long words.', plain, {
				createdAt: '2024-01-02T03:04:05.000Z',
				quoted: quoted('q11', CARD_QUOTE.longWord, { tweetBy: { userName: 'long_names', fullName: CARD_QUOTE.longName } }),
			}),
			post(CARD_IDS.quoteTiny, 18, 'A quote with a short header.', plain, {
				createdAt: '2024-01-02T03:04:05.000Z',
				quoted: quoted('1790000000000000309', 'Short.', { url: 'https://x.com/q/status/1790000000000000309', tweetBy: { userName: 'q', fullName: 'Q' } }),
			}),
			// A repost: the bookmark is Rita's repost of Orla's post, which quotes another.
			post(CARD_IDS.repost, 17, 'RT @orla_o: Original words &amp; more.', { userName: 'rita_r', fullName: 'Rita Reposter' }, {
				createdAt: '2024-01-02T03:04:05.000Z',
				retweetedTweet: post('1790000000000000208', 0, 'Original words &amp; more.', { userName: 'orla_o', fullName: 'Orla Original' }, {
					url: 'https://x.com/orla_o/status/1790000000000000208',
					createdAt: '2023-07-04T12:00:00.000Z',
					quoted: quoted('q12', 'Quoted by the original.'),
				}),
			}),
		],
	};
}

// ---- media (checks-media.mjs) -------------------------------------------------------------------------------------
// Posts with 1 to 5 photos, a grid of four with one photo that will not load, a quote with a photo and an avatar, a link and no
// media, media on hostile addresses, a video and a GIF beside a photo, and the minimal bookmark. The fake media server reads a
// photo's size from its path ("w1200h675" is 1200 by 675), so every photo here names one. Authors have avatars in X's form
// ("_normal" before the extension) unless said; the hostile ones are on addresses the page must never ask.
export const MEDIA_IDS = {
	one: 'md1',
	tall: 'md1t',
	two: 'md2',
	three: 'md3',
	four: 'md4',
	five: 'md5',
	brokenFour: 'md4x',
	quote: 'mdq',
	link: 'mdl',
	hostile: 'mdh',
	mixed: 'mdv',
	minimal: 'mdm',
	avatarHostile: 'mda',
};
export const MEDIA_AVATAR = 'https://pbs.twimg.com/profile_images/1/media_author_normal.jpg';
export const MEDIA_QUOTE_AVATAR = 'https://pbs.twimg.com/profile_images/2/quoted_author_normal.png';
export const MEDIA_BROKEN = 'https://pbs.twimg.com/media/w800h450-broken.jpg'; // the checks make the fake server refuse this one
export const MEDIA_HOSTILE_AVATARS = ['http://pbs.twimg.com/profile_images/3/plain_http_normal.jpg', 'https://twimg.com.evil.example/profile_images/4/lookalike_normal.jpg', 'javascript:alert(1)', 'https://evil.example/profile_images/5/other_normal.jpg'];
const photo = (name, width = 1200, height = 675) => ({ id: `${name}-id`, type: 'photo', url: `https://pbs.twimg.com/media/w${width}h${height}-${name}.jpg` });
export function mediaExport() {
	const author = { userName: 'media_author', fullName: 'Media Author', profileImage: MEDIA_AVATAR };
	const post = (id, position, fullText, more = {}) => ({ id, position, fullText, tweetBy: author, createdAt: '2024-03-05T10:00:00.000Z', url: `https://x.com/media_author/status/17900000000000${String(position).padStart(5, '0')}`, ...more });
	const photos = (prefix, count) => Array.from({ length: count }, (_, i) => photo(`${prefix}-${i + 1}`, 1200 - 100 * i, 675 + 50 * i));
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: [
			post(MEDIA_IDS.one, 0, 'One photo, wide.', { media: [photo('single', 1200, 600)] }),
			post(MEDIA_IDS.tall, 1, 'One photo, very tall.', { media: [photo('tall', 600, 1800)] }),
			post(MEDIA_IDS.two, 2, 'Two photos.', { media: photos('two', 2) }),
			post(MEDIA_IDS.three, 3, 'Three photos.', { media: photos('three', 3) }),
			post(MEDIA_IDS.four, 4, 'Four photos.', { media: photos('four', 4) }),
			post(MEDIA_IDS.five, 5, 'Five photos.', { media: photos('five', 5) }),
			post(MEDIA_IDS.brokenFour, 6, 'Four photos, one of them broken.', { media: [...photos('brk', 3).slice(0, 2), { id: 'broken-id', type: 'photo', url: MEDIA_BROKEN }, photo('brk-4')] }),
			post(MEDIA_IDS.quote, 7, 'Quoting a post with a photo.', {
				quoted: { id: '1790000000000099001', fullText: 'The quoted post with its photo.', createdAt: '2024-02-01T10:00:00.000Z', tweetBy: { userName: 'quoted_author', fullName: 'Quoted Author', profileImage: MEDIA_QUOTE_AVATAR }, media: [photo('quoted', 1000, 500)] },
			}),
			post(MEDIA_IDS.link, 8, 'A link and no media: https://example.org/read', { entities: { urls: ['https://example.org/read'] } }),
			post(MEDIA_IDS.hostile, 9, 'Media on hostile addresses.', {
				media: [
					{ type: 'photo', url: 'https://evil.example/media/w800h450-evil.jpg' },
					{ type: 'photo', url: 'http://pbs.twimg.com/media/w800h450-plain.jpg' },
					{ type: 'video', url: 'https://twimg.com.evil.example/v.mp4', thumbnailUrl: 'https://evil.example/thumb.jpg' },
				],
			}),
			post(MEDIA_IDS.mixed, 10, 'A photo, a video and a GIF.', {
				media: [photo('mixed'), { id: 'v1', type: 'video', url: 'https://video.twimg.com/ext_tw_video/1/v.mp4', thumbnailUrl: 'https://pbs.twimg.com/media/w1280h720-poster.jpg' }, { id: 'g1', type: 'gif', url: 'https://video.twimg.com/tweet_video/g.mp4' }],
			}),
			{ id: MEDIA_IDS.minimal, position: 11 },
			post(MEDIA_IDS.avatarHostile, 12, 'Authors on hostile picture addresses are in the quote too.', {
				tweetBy: { userName: 'hostile_one', fullName: 'Hostile One', profileImage: MEDIA_HOSTILE_AVATARS[0] },
				quoted: { id: '1790000000000099002', fullText: 'Quoted.', tweetBy: { userName: 'hostile_two', fullName: 'Hostile Two', profileImage: MEDIA_HOSTILE_AVATARS[1] } },
			}),
			post('mda2', 13, 'A javascript: avatar.', { tweetBy: { userName: 'hostile_three', fullName: 'Hostile Three', profileImage: MEDIA_HOSTILE_AVATARS[2] } }),
			post('mda3', 14, 'An avatar on another host.', { tweetBy: { userName: 'hostile_four', fullName: 'Hostile Four', profileImage: MEDIA_HOSTILE_AVATARS[3] } }),
		],
	};
}

// A long list of one-photo posts with no avatars, for lazy loading and layout shift: row i's photo has "-lazy-<i>." in its address.
export const MEDIA_MANY_COUNT = 90;
export const lazyPhotoMark = (i) => `-lazy-${i}.`;
function mediaManyExport() {
	const by = { userName: 'many', fullName: 'Many Photos' };
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: Array.from({ length: MEDIA_MANY_COUNT }, (_, i) => ({
			id: `mm${i}`,
			position: i,
			fullText: `Photo post ${i}.`,
			tweetBy: by,
			media: [{ id: `p${i}`, type: 'photo', url: `https://pbs.twimg.com/media/w${i % 2 ? 900 : 1200}h${i % 3 ? 900 : 600}${lazyPhotoMark(i).slice(0, -1)}.jpg` }],
		})),
	};
}

// Posts of one photo each, found one at a time by searching their word: "failword1" to "failword9" are refused by the checks'
// fake server, "okayword1" to "okayword3" load. No avatars, so only these photos feed the failure count. Forty posts of text come
// first, so the photos are far below the first screen and none is asked for before the search shows it.
export const MEDIA_STREAK_WORDS = { fail: Array.from({ length: 9 }, (_, i) => `failword${i + 1}`), okay: Array.from({ length: 3 }, (_, i) => `okayword${i + 1}`) };
const STREAK_FILLER = 40;
export const MEDIA_STREAK_TOTAL = STREAK_FILLER + 12;
function mediaStreakExport() {
	const by = { userName: 'streak', fullName: 'Streak Person' };
	const words = [...MEDIA_STREAK_WORDS.fail, ...MEDIA_STREAK_WORDS.okay];
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: [
			...Array.from({ length: STREAK_FILLER }, (_, i) => ({ id: `mf${i}`, position: i, fullText: `Text only, number ${i}.`, tweetBy: by })),
			...words.map((word, i) => ({ id: `ms${i}`, position: STREAK_FILLER + i, fullText: `Post ${word}`, tweetBy: by, media: [{ id: `s${i}`, type: 'photo', url: `https://pbs.twimg.com/media/w640h360-${word}.jpg` }] })),
		],
	};
}

// ---- the scale files ----------------------------------------------------------------------------------------------

export const SCALE_COUNT = 5000;
const SCALE_AUTHORS = 6000;

// 5,000 bookmarks: makeExport's own variety (long posts up to 20,000 characters, hostile strings, quotes, reposts, missing
// fields), with the authors spread over thousands of names in an uneven way (some write many posts, most one or two), so
// grouping by author gives thousands of groups of different sizes.
function scaleExport() {
	const exported = makeExport({ count: SCALE_COUNT, seed: 7 });
	const authorAt = (n) => {
		const scrambled = (Math.imul(n + 1, 2654435761) >>> 0) / 4294967296; // 0 to 1, the same for the same n
		return Math.floor(SCALE_AUTHORS * scrambled ** 2); // squared: low numbers come up far more often
	};
	const rename = (post, n) => {
		const author = authorAt(n);
		post.tweetBy = { ...post.tweetBy, id: String(50000 + author), userName: `scale${author}`, fullName: `Scale Author ${author}` };
	};
	exported.bookmarks.forEach((bookmark, i) => {
		rename(bookmark, 2 * i);
		if (bookmark.retweetedTweet) rename(bookmark.retweetedTweet, 2 * i + 1);
	});
	return exported;
}

export const SCALE = scaleExport();
export const SCALE_DATA = logic.loadExport(SCALE).data;

// The text of a post that makes a naive link finder slow: thousands of "https://[" that never make an address.
export const PATHOLOGICAL_TEXT = 'https://['.repeat(5000) + ')';
export const PATHOLOGICAL_ID = 'p1';
function pathologicalExport() {
	const by = { userName: 'slow', fullName: 'Slow Person' };
	const post = (id, position, fullText) => ({ id, position, fullText, tweetBy: by, createdAt: '2024-03-05T10:00:00.000Z', lang: 'en' });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: [post(PATHOLOGICAL_ID, 0, PATHOLOGICAL_TEXT), post('p2', 1, 'Next to it: https://example.com/fine and more.')],
	};
}

// A hand-edited file, as one received from someone else could be: addresses that lead somewhere other than X in the two places
// the page turns an address from the file into a link or a picture ("Open on X" and the profile picture), and post text as X
// writes it (HTML-escaped: &amp; &lt; &gt;), also in a quoted post and in a link, with one of X's pseudo-language codes.
// Positions give a fixed order. Mallory writes the first three; the fourth and fifth are ordinary, on x.com and on
// mobile.twitter.com; pbs.twimg.com, in the fourth, is the one picture host the page may ask.
export const UNTRUSTED_COUNT = 8;
export const UNTRUSTED_IDS = {
	phish: '1790000000000000101',
	lookalike: '1790000000000000102',
	noId: 'not-a-number',
	good: '1790000000000000104',
	mobile: '1790000000000000105',
	entities: '1790000000000000106',
	link: '1790000000000000107',
	double: '1790000000000000108',
};
export const UNTRUSTED_TEXT = 'Fish &amp; chips &lt;b&gt;bold&lt;/b&gt;'; // as it is in the file
export const UNTRUSTED_SHOWN = 'Fish & chips <b>bold</b>'; // as it must read on the page
export const UNTRUSTED_QUOTED_SHOWN = 'Tea & cake <i>';
export const UNTRUSTED_LINK = 'https://example.com/?a=1&b=2'; // written "&amp;" in the file
export const UNTRUSTED_AVATAR_HOST = 'pbs.twimg.com';
export const UNTRUSTED_URLS = {
	[UNTRUSTED_IDS.good]: `https://x.com/alice/status/${UNTRUSTED_IDS.good}`,
	[UNTRUSTED_IDS.mobile]: `https://mobile.twitter.com/alice/status/${UNTRUSTED_IDS.mobile}`,
	[UNTRUSTED_IDS.entities]: `https://x.com/bob/status/${UNTRUSTED_IDS.entities}`,
	[UNTRUSTED_IDS.link]: `https://x.com/bob/status/${UNTRUSTED_IDS.link}`,
	[UNTRUSTED_IDS.double]: `https://x.com/bob/status/${UNTRUSTED_IDS.double}`,
};
function untrustedExport() {
	const mallory = (profileImage) => ({ userName: 'mallory', fullName: 'Mallory Mallet', profileImage });
	const alice = { userName: 'alice', fullName: 'Alice Archer', profileImage: `https://${UNTRUSTED_AVATAR_HOST}/profile_images/1/alice.jpg` };
	const bob = { userName: 'bob', fullName: 'Bob Baker' };
	const post = (position, id, fullText, tweetBy, more = {}) => ({ id, position, fullText, tweetBy, createdAt: '2024-03-05T10:00:00.000Z', lang: 'en', ...more });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [],
		bookmarks: [
			post(0, UNTRUSTED_IDS.phish, 'Its address points at a page that is not X.', mallory('https://evil.example/pixel.png'), { url: 'https://evil.example/phish' }),
			post(1, UNTRUSTED_IDS.lookalike, 'Its address only starts like X.', mallory('https://nottwimg.com/a.png'), { url: `https://x.com.evil.example/mallory/status/${UNTRUSTED_IDS.lookalike}` }),
			post(2, UNTRUSTED_IDS.noId, 'Plain http, and an id that is not a number.', mallory('javascript:alert(1)'), { url: 'http://x.com/mallory/status/1' }),
			post(3, UNTRUSTED_IDS.good, 'An ordinary post.', alice, { url: UNTRUSTED_URLS[UNTRUSTED_IDS.good] }),
			post(4, UNTRUSTED_IDS.mobile, 'An ordinary post from the mobile site.', alice, { url: UNTRUSTED_URLS[UNTRUSTED_IDS.mobile] }),
			post(5, UNTRUSTED_IDS.entities, UNTRUSTED_TEXT, bob, {
				url: UNTRUSTED_URLS[UNTRUSTED_IDS.entities],
				lang: 'qme',
				quoted: post(0, '1790000000000000199', 'Tea &amp; cake &lt;i&gt;', { userName: 'quoted', fullName: 'Quoted Person' }),
			}),
			post(6, UNTRUSTED_IDS.link, 'Read https://example.com/?a=1&amp;b=2 here', bob, { url: UNTRUSTED_URLS[UNTRUSTED_IDS.link], lang: 'und' }),
			post(7, UNTRUSTED_IDS.double, 'Double &amp;lt;b&amp;gt; stays text', bob, { url: UNTRUSTED_URLS[UNTRUSTED_IDS.double] }),
		],
	};
}

// ---- the embedded pages -------------------------------------------------------------------------------------------

// Text that would break a page if it were put into it as markup, or into the data script unescaped: it closes the script,
// tries to run code from an image, opens a comment, holds a real U+2028 (a line break in older JavaScript) and a data: address.
export const HOSTILE_TEXT = '</script><img src=x onerror=alert(1)><!-- \u2028 data:text/html,x';
export const HOSTILE_SECOND_TEXT = '<script>alert(2)</script> <!-- never closed \u2029 ]]> javascript:alert(3)';
export const HOSTILE_FOLDER = '</script><b>Folder</b>';
export const NOT_AN_EXPORT = { hello: 'world', items: [1, 2, 3] }; // valid JSON that is no export: as a chosen file and as embedded data
export const PARTIAL_MESSAGE = 'Rate limited by X after 40 bookmarks.';
function hostileEmbeddedExport() {
	const by = { userName: 'hostile', fullName: 'Hostile Person' };
	const post = (id, position, fullText, more = {}) => ({ id, position, fullText, tweetBy: by, createdAt: '2024-03-05T10:00:00.000Z', lang: 'en', ...more });
	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		folders: [{ id: '801', name: HOSTILE_FOLDER }],
		bookmarks: [post('h1', 0, HOSTILE_TEXT, { folderIds: ['801'] }), post('h2', 1, HOSTILE_SECOND_TEXT), post('h3', 2, 'An ordinary post after the hostile ones.')],
	};
}

// The one-file page for an export, built the way the tool builds bookmarks.html.
const viewerPage = (exported) => buildViewerHtml({ viewerDir: VIEWER_DIR, exportText: JSON.stringify(exported) });

// The same page with the data script's content replaced by text that is not JSON (the builder itself refuses to write such a page).
const DATA_SCRIPT = /(<script type="application\/json" id="embedded-export">)[\s\S]*?(<\/script>)/;
const withBrokenData = (page) => page.replace(DATA_SCRIPT, (_, open, close) => `${open}{"bookmarks": [ {"id": "1", ${close}`);

export function writeFiles(dir) {
	const write = (name, content) => {
		const path = join(dir, name);
		writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
		return path;
	};
	const partial = makeExport({ count: 40, seed: 3 });
	partial.complete = false;
	partial.errors = [{ phase: 'bookmarks', message: PARTIAL_MESSAGE }];
	return {
		big: write('big.json', BIG),
		small: write('small.json', SMALL),
		links: write('links.json', linksExport()),
		groups: write('groups.json', groupsExport()),
		authors: write('authors.json', authorsExport()),
		clamp: write('clamp.json', clampExport()),
		authorSort: write('author-sort.json', authorSortExport()),
		folderGap: write('folder-gap.json', folderGapExport()),
		clampFar: write('clamp-far.json', clampFarExport()),
		clampWide: write('clamp-wide.json', clampWideExport()),
		exact: write('exact.json', exactExport()),
		cards: write('cards.json', cardsExport()),
		media: write('media.json', mediaExport()),
		mediaMany: write('media-many.json', mediaManyExport()),
		mediaStreak: write('media-streak.json', mediaStreakExport()),
		scale: write('scale.json', SCALE),
		pathological: write('pathological.json', pathologicalExport()),
		untrusted: write('untrusted.json', untrustedExport()),
		partial: write('partial.json', partial),
		newer: write('newer.json', { ...makeExport({ count: 30, seed: 4 }), schemaVersion: 2 }),
		invalidJson: write('broken.json', '{"bookmarks": [ {"id": "1", '),
		notExport: write('not-export.json', NOT_AN_EXPORT),
		allInvalid: write('all-invalid.json', { schemaVersion: 1, complete: true, bookmarks: [1, 'two', { fullText: 'no id' }] }),
		empty: write('empty.json', { schemaVersion: 1, complete: true, exportedAt: '2026-12-20T09:30:00.000Z', folders: [], bookmarks: [] }),
		// whole pages, each opened by a check with { open: <name> }
		embedded: write('embedded.html', viewerPage(SMALL)),
		embeddedPartial: write('embedded-partial.html', viewerPage(partial)),
		embeddedHostile: write('embedded-hostile.html', viewerPage(hostileEmbeddedExport())),
		embeddedNotExport: write('embedded-not-export.html', viewerPage(NOT_AN_EXPORT)),
		embeddedBroken: write('embedded-broken.html', withBrokenData(viewerPage(SMALL))),
	};
}
