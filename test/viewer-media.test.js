import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLogic } from '../test-helpers/load-logic.js';

const logic = loadLogic();

const PHOTO = 'https://pbs.twimg.com/media/A.jpg';
const VIDEO = 'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/1280x720/v.mp4';
const POSTER = 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/p.jpg';

// ---- mediaItems ----------------------------------------------------------------------------------------------------

test('mediaItems keeps a photo, with no poster', () => {
	assert.deepEqual(logic.mediaItems({ media: [{ id: '1', type: 'PHOTO', url: PHOTO }] }), [{ id: '1', kind: 'photo', url: PHOTO, poster: null }]);
});

test('mediaItems gives a video its poster, and a gif none', () => {
	assert.deepEqual(logic.mediaItems({ media: [{ id: '2', type: 'VIDEO', url: VIDEO, thumbnailUrl: POSTER }] }), [{ id: '2', kind: 'video', url: VIDEO, poster: POSTER }]);
	const gif = 'https://video.twimg.com/tweet_video/G.mp4';
	assert.deepEqual(logic.mediaItems({ media: [{ id: '3', type: 'GIF', url: gif }] }), [{ id: '3', kind: 'gif', url: gif, poster: null }]);
});

test('mediaItems uses a thumbnail as a poster for a video only', () => {
	const [photo] = logic.mediaItems({ media: [{ id: '1', type: 'PHOTO', url: PHOTO, thumbnailUrl: POSTER }] });
	assert.equal(photo.poster, null);
	const [gif] = logic.mediaItems({ media: [{ id: '3', type: 'GIF', url: VIDEO, thumbnailUrl: POSTER }] });
	assert.equal(gif.poster, null);
});

test('mediaItems gives a video no poster when its thumbnail is missing or not an https address on twimg.com', () => {
	for (const thumbnailUrl of [
		undefined,
		null,
		'',
		5,
		{},
		'http://pbs.twimg.com/p.jpg',
		'https://evil.example/p.jpg',
		'https://twimg.com.evil.example/p.jpg',
		'javascript:alert(1)',
		'data:image/png;base64,AAAA',
	]) {
		const items = logic.mediaItems({ media: [{ id: '2', type: 'VIDEO', url: VIDEO, thumbnailUrl }] });
		assert.equal(items.length, 1, JSON.stringify(thumbnailUrl));
		assert.equal(items[0].poster, null, JSON.stringify(thumbnailUrl));
	}
});

test('mediaItems drops an item whose address is not an https address on twimg.com', () => {
	for (const url of [
		'http://pbs.twimg.com/a.jpg',
		'https://evil.example/a.jpg',
		'https://twimg.com.evil.example/a.jpg',
		'https://evil.example/pbs.twimg.com/a.jpg',
		'https://pbs.twimg.com@evil.example/a.jpg',
		'javascript:alert(1)',
		'data:image/png;base64,AAAA',
		'//pbs.twimg.com/a.jpg',
		'',
		undefined,
		null,
		5,
		{},
		[PHOTO],
	]) {
		assert.deepEqual(logic.mediaItems({ media: [{ id: '1', type: 'PHOTO', url }] }), [], JSON.stringify(url));
		assert.deepEqual(logic.mediaItems({ media: [{ id: '1', type: 'VIDEO', url, thumbnailUrl: POSTER }] }), [], JSON.stringify(url));
	}
});

test('mediaItems accepts any twimg.com host: photos, videos and the bare domain', () => {
	for (const url of ['https://pbs.twimg.com/a.jpg', 'https://video.twimg.com/a.mp4', 'https://abs.twimg.com/a.png', 'https://twimg.com/a.jpg', 'https://PBS.TWIMG.COM/a.jpg']) {
		assert.equal(logic.mediaItems({ media: [{ id: '1', type: 'PHOTO', url }] }).length, 1, url);
	}
});

test('mediaItems keeps the order and drops only the bad items', () => {
	const post = {
		media: [
			{ id: '1', type: 'PHOTO', url: 'https://pbs.twimg.com/1.jpg' },
			{ id: '2', type: 'PHOTO', url: 'https://evil.example/2.jpg' },
			{ id: '3', type: 'VIDEO', url: VIDEO, thumbnailUrl: POSTER },
			{ id: '4', type: 'PHOTO', url: 'http://pbs.twimg.com/4.jpg' },
			{ id: '5', type: 'GIF', url: 'https://video.twimg.com/5.mp4' },
			{ id: '6', type: 'PHOTO', url: 'https://pbs.twimg.com/6.jpg' },
		],
	};
	assert.deepEqual(
		logic.mediaItems(post).map((item) => [item.id, item.kind]),
		[['1', 'photo'], ['3', 'video'], ['5', 'gif'], ['6', 'photo']],
	);
});

test('mediaItems reads the type in any letter case and drops other types and entries that are not objects', () => {
	const post = {
		media: [
			{ id: '1', type: 'photo', url: 'https://pbs.twimg.com/1.jpg' },
			{ id: '2', type: 'Video', url: VIDEO },
			{ id: '3', type: 'AUDIO', url: 'https://pbs.twimg.com/3.mp3' },
			{ id: '4', url: 'https://pbs.twimg.com/4.jpg' },
			{ id: '5', type: 5, url: 'https://pbs.twimg.com/5.jpg' },
			null,
			'https://pbs.twimg.com/6.jpg',
			7,
			[],
		],
	};
	assert.deepEqual(
		logic.mediaItems(post).map((item) => [item.id, item.kind]),
		[['1', 'photo'], ['2', 'video']],
	);
});

test('mediaItems gives the id as a string, also when the export carries a number', () => {
	const items = logic.mediaItems({ media: [{ id: 1790000000000001, type: 'PHOTO', url: PHOTO }, { id: '77', type: 'PHOTO', url: PHOTO }] });
	assert.deepEqual(items.map((item) => item.id), ['1790000000000001', '77']);
	for (const item of items) assert.equal(typeof item.id, 'string');
});

test('mediaItems never gives an id of "undefined" or "null" when the item has no usable id', () => {
	const items = logic.mediaItems({ media: [{ type: 'PHOTO', url: PHOTO }, { id: null, type: 'PHOTO', url: PHOTO }, { id: {}, type: 'PHOTO', url: PHOTO }] });
	assert.equal(items.length, 3);
	for (const item of items) {
		assert.equal(typeof item.id, 'string');
		assert.notEqual(item.id, '');
		assert.notEqual(item.id, 'undefined');
		assert.notEqual(item.id, 'null');
		assert.notEqual(item.id, '[object Object]');
	}
	assert.equal(new Set(items.map((item) => item.id)).size, 3);
});

test('mediaItems gives [] when the post has no media array', () => {
	for (const post of [undefined, null, 'x', 5, true, [], {}, { media: undefined }, { media: null }, { media: 'x' }, { media: {} }, { media: 5 }, { media: [] }]) {
		assert.deepEqual(logic.mediaItems(post), [], JSON.stringify(post));
	}
});

test('mediaItems does not change the post', () => {
	const post = { media: [{ id: 1, type: 'VIDEO', url: VIDEO, thumbnailUrl: POSTER }, { id: 2, type: 'PHOTO', url: 'https://evil.example/a.jpg' }] };
	const before = JSON.stringify(post);
	logic.mediaItems(post);
	assert.equal(JSON.stringify(post), before);
});

// ---- mediaLayout ---------------------------------------------------------------------------------------------------

test('mediaLayout names the layout for 0 to 6 items', () => {
	assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(logic.mediaLayout), ['none', 'one', 'two', 'three', 'four', 'rows', 'rows']);
});

test('mediaLayout gives rows for any larger count and none for a count that is not a finite number of at least 1', () => {
	assert.equal(logic.mediaLayout(7), 'rows');
	assert.equal(logic.mediaLayout(100), 'rows');
	for (const count of [-1, NaN, Infinity, undefined, null, '2', {}, []]) assert.equal(logic.mediaLayout(count), 'none', String(count));
});

// ---- sizedPhotoUrl -------------------------------------------------------------------------------------------------

test('sizedPhotoUrl adds the size as the name query part', () => {
	assert.equal(logic.sizedPhotoUrl('https://pbs.twimg.com/media/A.jpg', 'small'), 'https://pbs.twimg.com/media/A.jpg?name=small');
	assert.equal(logic.sizedPhotoUrl('https://pbs.twimg.com/media/A.jpg', 'medium'), 'https://pbs.twimg.com/media/A.jpg?name=medium');
});

test('sizedPhotoUrl keeps the other query parts', () => {
	assert.equal(logic.sizedPhotoUrl('https://pbs.twimg.com/media/A.jpg?format=jpg', 'small'), 'https://pbs.twimg.com/media/A.jpg?format=jpg&name=small');
	assert.equal(logic.sizedPhotoUrl('https://pbs.twimg.com/media/A.jpg?format=jpg&v=2', 'medium'), 'https://pbs.twimg.com/media/A.jpg?format=jpg&v=2&name=medium');
});

test('sizedPhotoUrl replaces a name that is already there, so the address has one', () => {
	assert.equal(logic.sizedPhotoUrl('https://pbs.twimg.com/media/A.jpg?format=jpg&name=large', 'small'), 'https://pbs.twimg.com/media/A.jpg?format=jpg&name=small');
	assert.equal(logic.sizedPhotoUrl('https://pbs.twimg.com/media/A.jpg?name=orig&format=jpg', 'medium'), 'https://pbs.twimg.com/media/A.jpg?name=medium&format=jpg');
	assert.equal(logic.sizedPhotoUrl('https://pbs.twimg.com/media/A.jpg?name=a&name=b', 'small'), 'https://pbs.twimg.com/media/A.jpg?name=small');
});

test('sizedPhotoUrl keeps a query part that only starts with "name" and a fragment', () => {
	assert.equal(logic.sizedPhotoUrl('https://pbs.twimg.com/a.jpg?names=x&filename=y', 'small'), 'https://pbs.twimg.com/a.jpg?names=x&filename=y&name=small');
	assert.equal(logic.sizedPhotoUrl('https://pbs.twimg.com/a.jpg#top', 'small'), 'https://pbs.twimg.com/a.jpg?name=small#top');
});

test('sizedPhotoUrl leaves an address that is not an https address on twimg.com alone', () => {
	for (const url of [
		'https://evil.example/media/A.jpg',
		'https://twimg.com.evil.example/media/A.jpg',
		'https://evil.example/?u=https://pbs.twimg.com/a.jpg',
		'http://pbs.twimg.com/media/A.jpg',
		'javascript:alert(1)',
		'data:image/png;base64,AAAA',
		'',
		'not a url',
		'https://pbs.twimg.com/a.jpg <b>',
	]) {
		assert.equal(logic.sizedPhotoUrl(url, 'small'), url, url);
		assert.equal(logic.sizedPhotoUrl(url, 'medium'), url, url);
	}
});

test('sizedPhotoUrl leaves the address alone for a size it does not know, and what it gives is still a twimg.com address', () => {
	assert.equal(logic.sizedPhotoUrl(PHOTO, 'huge'), PHOTO);
	assert.equal(logic.sizedPhotoUrl(PHOTO, undefined), PHOTO);
	assert.equal(logic.avatarUrl(logic.sizedPhotoUrl(PHOTO, 'small')), 'https://pbs.twimg.com/media/A.jpg?name=small');
});

// ---- largeAvatarUrl ------------------------------------------------------------------------------------------------

test('largeAvatarUrl turns the small picture into the 400x400 one', () => {
	assert.equal(logic.largeAvatarUrl('https://pbs.twimg.com/p/a_normal.jpg'), 'https://pbs.twimg.com/p/a_400x400.jpg');
	assert.equal(logic.largeAvatarUrl('https://pbs.twimg.com/profile_images/123/alice_normal.png'), 'https://pbs.twimg.com/profile_images/123/alice_400x400.png');
	assert.equal(
		logic.largeAvatarUrl('https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png'),
		'https://abs.twimg.com/sticky/default_profile_images/default_profile_400x400.png',
	);
});

test('largeAvatarUrl keeps the query and changes only the end of the path', () => {
	assert.equal(logic.largeAvatarUrl('https://pbs.twimg.com/p/a_normal.jpg?v=2'), 'https://pbs.twimg.com/p/a_400x400.jpg?v=2');
	assert.equal(logic.largeAvatarUrl('https://pbs.twimg.com/p/a_normal_normal.jpg'), 'https://pbs.twimg.com/p/a_normal_400x400.jpg');
	assert.equal(logic.largeAvatarUrl('https://pbs.twimg.com/p_normal.x/a.jpg'), 'https://pbs.twimg.com/p_normal.x/a.jpg');
	assert.equal(logic.largeAvatarUrl('https://pbs.twimg.com/p/a.jpg?s=_normal.jpg'), 'https://pbs.twimg.com/p/a.jpg?s=_normal.jpg');
});

test('largeAvatarUrl gives an allowed address as it is when it is not the small picture', () => {
	assert.equal(logic.largeAvatarUrl('https://pbs.twimg.com/p/a.jpg'), 'https://pbs.twimg.com/p/a.jpg');
	assert.equal(logic.largeAvatarUrl('https://pbs.twimg.com/p/a_bigger.jpg'), 'https://pbs.twimg.com/p/a_bigger.jpg');
	assert.equal(logic.largeAvatarUrl('https://pbs.twimg.com/p/a_400x400.jpg'), 'https://pbs.twimg.com/p/a_400x400.jpg');
});

test('largeAvatarUrl gives null for an address avatarUrl does not allow', () => {
	for (const url of [
		'https://evil.example/p/a_normal.jpg',
		'https://twimg.com.evil.example/p/a_normal.jpg',
		'https://pbs.twimg.com@evil.example/a_normal.jpg',
		'http://pbs.twimg.com/p/a_normal.jpg',
		'javascript:alert(1)',
		'data:image/png;base64,AAAA',
		'https://pbs.twimg.com/a_normal.jpg <b>',
		'',
		undefined,
		null,
		5,
		{},
		['https://pbs.twimg.com/p/a_normal.jpg'],
	]) {
		assert.equal(logic.largeAvatarUrl(url), null, JSON.stringify(url));
	}
});

// ---- profileUrl ----------------------------------------------------------------------------------------------------

test('profileUrl gives the X profile address for a handle', () => {
	assert.equal(logic.profileUrl('mara_writes'), 'https://x.com/mara_writes');
	assert.equal(logic.profileUrl('A'), 'https://x.com/A');
	assert.equal(logic.profileUrl('Mara_99'), 'https://x.com/Mara_99');
	assert.equal(logic.profileUrl('a'.repeat(15)), `https://x.com/${'a'.repeat(15)}`);
});

test('profileUrl gives null for anything that is not a handle', () => {
	for (const handle of [
		'',
		'a b',
		' mara',
		'mara ',
		'mara\n',
		'x/../evil',
		'../evil',
		'mara/evil',
		'mara?x=1',
		'mara#top',
		'@mara',
		'mara.writes',
		'mara-writes',
		'mará',
		'a'.repeat(16),
		'https://evil.example',
		undefined,
		null,
		5,
		{},
		['mara'],
	]) {
		assert.equal(logic.profileUrl(handle), null, JSON.stringify(handle));
	}
});

// ---- formatCardDate ------------------------------------------------------------------------------------------------

test('formatCardDate writes "Dec 14" for a date in the current year', () => {
	assert.equal(logic.formatCardDate(Date.UTC(2026, 11, 14), 2026), 'Dec 14');
	assert.equal(logic.formatCardDate(Date.UTC(2026, 2, 5), 2026), 'Mar 5');
});

test('formatCardDate adds the year for any other year', () => {
	assert.equal(logic.formatCardDate(Date.UTC(2023, 11, 14), 2026), 'Dec 14, 2023');
	assert.equal(logic.formatCardDate(Date.UTC(2027, 0, 1), 2026), 'Jan 1, 2027');
	assert.equal(logic.formatCardDate(Date.UTC(1999, 0, 31), 2026), 'Jan 31, 1999');
});

test('formatCardDate names all twelve months in English', () => {
	['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].forEach((name, month) => {
		assert.equal(logic.formatCardDate(Date.UTC(2026, month, 15), 2026), `${name} 15`);
	});
});

test('formatCardDate reads the date in UTC, so the year turns at UTC midnight', () => {
	assert.equal(logic.formatCardDate(Date.UTC(2026, 11, 31, 23, 59, 59, 999), 2026), 'Dec 31');
	assert.equal(logic.formatCardDate(Date.UTC(2027, 0, 1, 0, 0, 0, 0), 2026), 'Jan 1, 2027');
	assert.equal(logic.formatCardDate(Date.UTC(2026, 0, 1, 0, 0, 0, 0), 2026), 'Jan 1');
	assert.equal(logic.formatCardDate(Date.UTC(2025, 11, 31, 23, 59, 59, 999), 2026), 'Dec 31, 2025');
});

test('formatCardDate accepts epoch milliseconds, an ISO string or a Date, and they agree', () => {
	const ms = Date.UTC(2023, 11, 14, 8, 30);
	assert.equal(logic.formatCardDate(ms, 2026), 'Dec 14, 2023');
	assert.equal(logic.formatCardDate(new Date(ms).toISOString(), 2026), 'Dec 14, 2023');
	assert.equal(logic.formatCardDate(new Date(ms), 2026), 'Dec 14, 2023');
	assert.equal(logic.formatCardDate('2026-12-14T08:30:00.000Z', 2026), 'Dec 14');
});

test('formatCardDate takes the current UTC year when no year is given', () => {
	const now = new Date();
	const year = now.getUTCFullYear();
	assert.equal(logic.formatCardDate(now.getTime()), logic.formatCardDate(now.getTime(), year));
	assert.doesNotMatch(logic.formatCardDate(now.getTime()), /\d{4}/);
	assert.equal(logic.formatCardDate(Date.UTC(year - 1, 5, 9)), `Jun 9, ${year - 1}`);
	assert.equal(logic.formatCardDate(Date.UTC(year - 1, 5, 9), undefined), `Jun 9, ${year - 1}`);
});

test('formatCardDate gives an empty string for a value that is not a date', () => {
	for (const value of [null, undefined, '', '   ', 'banana', '2026-13-45', NaN, Infinity, -Infinity, 8.64e15 + 1, {}, [], true]) {
		assert.equal(logic.formatCardDate(value, 2026), '', String(value));
		assert.equal(logic.formatCardDate(value), '', String(value));
	}
	assert.equal(logic.formatCardDate(new Date('banana'), 2026), '');
});

// ---- formatCount ---------------------------------------------------------------------------------------------------

test('formatCount gives an empty string for a missing, non-finite, zero or negative count', () => {
	for (const value of [undefined, null, 0, -0, -5, -1234, NaN, Infinity, -Infinity, 0.4, '', '1234', '12', {}, [], [5], true, false]) {
		assert.equal(logic.formatCount(value), '', String(value));
	}
});

test('formatCount writes a count below 1,000 exactly', () => {
	assert.equal(logic.formatCount(1), '1');
	assert.equal(logic.formatCount(412), '412');
	assert.equal(logic.formatCount(999), '999');
	assert.equal(logic.formatCount(412.9), '412');
});

test('formatCount writes K with one decimal and drops a ".0"', () => {
	assert.equal(logic.formatCount(1000), '1K');
	assert.equal(logic.formatCount(1234), '1.2K');
	assert.equal(logic.formatCount(1500), '1.5K');
	assert.equal(logic.formatCount(48200), '48.2K');
	assert.equal(logic.formatCount(210000), '210K');
	assert.equal(logic.formatCount(999949), '999.9K');
});

test('formatCount writes M and B the same way', () => {
	assert.equal(logic.formatCount(1000000), '1M');
	assert.equal(logic.formatCount(2500000), '2.5M');
	assert.equal(logic.formatCount(34400000), '34.4M');
	assert.equal(logic.formatCount(1000000000), '1B');
	assert.equal(logic.formatCount(2500000000), '2.5B');
	assert.equal(logic.formatCount(999949999), '999.9M');
});

test('formatCount moves to the next unit when rounding reaches 1000 of the one below', () => {
	assert.equal(logic.formatCount(999950), '1M');
	assert.equal(logic.formatCount(999999), '1M');
	assert.equal(logic.formatCount(999950000), '1B');
	assert.equal(logic.formatCount(999999999), '1B');
});

test('formatCount stays in B for the largest counts', () => {
	assert.equal(logic.formatCount(1500000000000), '1500B');
	assert.match(logic.formatCount(Number.MAX_VALUE), /B$/);
});

// ---- the helpers do not throw on hostile values ----------------------------------------------------------------------

test('the card helpers never throw, whatever they are given', () => {
	const hostile = [undefined, null, 0, -1, NaN, Infinity, '', 'x', '\u0000', {}, [], [[]], { media: { length: 3 } }, { media: [{ get type() { return 'PHOTO'; } }] }, () => 1, Symbol.iterator, 10n];
	for (const value of hostile) {
		for (const name of ['mediaItems', 'mediaLayout', 'largeAvatarUrl', 'profileUrl', 'formatCardDate', 'formatCount']) {
			assert.doesNotThrow(() => logic[name](value), `${name}(${String(value)})`);
		}
		assert.doesNotThrow(() => logic.sizedPhotoUrl(value, 'small'), `sizedPhotoUrl(${String(value)})`);
		assert.doesNotThrow(() => logic.sizedPhotoUrl(PHOTO, value), `sizedPhotoUrl(url, ${String(value)})`);
		assert.doesNotThrow(() => logic.formatCardDate(Date.UTC(2026, 0, 1), value), `formatCardDate(date, ${String(value)})`);
	}
});
