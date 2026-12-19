import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLogic } from '../test-helpers/load-logic.js';

// What the viewer does with text and addresses that come from a file it did not make: HTML entities in post text, and
// which hosts "Open on X" and the profile picture may point at.

const logic = loadLogic();

const bookmark = (overrides = {}) => ({
	id: '1790000000000000002',
	fullText: 'plain',
	tweetBy: { userName: 'alice', fullName: 'Alice' },
	...overrides,
});
const loadOne = (overrides) => {
	const result = logic.loadExport({ bookmarks: [bookmark(overrides)] });
	assert.equal(result.ok, true, result.message);
	return result.data.items[0];
};

// ---- decodeEntities ------------------------------------------------------------------------------------------------

test('decodeEntities turns &amp;, &lt; and &gt; into & < >', () => {
	assert.equal(logic.decodeEntities('Fish &amp; chips'), 'Fish & chips');
	assert.equal(logic.decodeEntities('1 &lt; 2 &gt; 0'), '1 < 2 > 0');
	assert.equal(logic.decodeEntities('Fish &amp; chips &lt;b&gt;bold&lt;/b&gt;'), 'Fish & chips <b>bold</b>');
});

test('decodeEntities reads each entity once: &amp;lt; is &lt;, not <', () => {
	assert.equal(logic.decodeEntities('&amp;lt;'), '&lt;');
	assert.equal(logic.decodeEntities('&amp;gt;'), '&gt;');
	assert.equal(logic.decodeEntities('&amp;amp;'), '&amp;');
	assert.equal(logic.decodeEntities('&amp;amp;lt;'), '&amp;lt;');
	assert.equal(logic.decodeEntities('&amp;lt;&lt;&amp;gt;&gt;'), '&lt;<&gt;>');
});

test('decodeEntities leaves text with no entity exactly as it is', () => {
	for (const text of ['', 'plain words', 'AT&T and R&D', '5 & 6', 'a && b', 'x < y > z', 'ends with &', '&', '&;', '&amp', 'amp;', '&lt', 'lt;', '<b>already markup</b>', 'Café ☕ 日本語 😀']) {
		assert.equal(logic.decodeEntities(text), text, JSON.stringify(text));
	}
});

test('decodeEntities decodes only those three entities, in lower case', () => {
	for (const text of ['&quot;', '&#39;', '&#x27;', '&apos;', '&nbsp;', '&AMP;', '&Lt;', '&GT;', '&amp ;', '& amp;', '&#38;']) {
		assert.equal(logic.decodeEntities(text), text, text);
	}
});

test('decodeEntities gives an empty string for anything but a string', () => {
	for (const value of [undefined, null, 5, {}, [], ['&amp;'], true]) assert.equal(logic.decodeEntities(value), '');
});

test('decodeEntities handles a long text with thousands of entities quickly', { timeout: 10000 }, () => {
	const text = 'a &amp; b &lt; c &gt; '.repeat(5000);
	const started = performance.now();
	assert.equal(logic.decodeEntities(text), 'a & b < c > '.repeat(5000));
	assert.ok(performance.now() - started < 1000);
});

test('the text of a post is shown decoded, and the file keeps what it said', () => {
	const item = loadOne({ fullText: 'Fish &amp; chips &lt;b&gt;bold&lt;/b&gt; &amp;lt;' });
	assert.equal(item.x.text, 'Fish & chips <b>bold</b> &lt;');
	assert.equal(item.fullText, 'Fish &amp; chips &lt;b&gt;bold&lt;/b&gt; &amp;lt;');
});

test('the text of a repost is the original post, decoded', () => {
	const item = loadOne({ fullText: 'RT @o: a &amp; b', retweetedTweet: bookmark({ id: '2', fullText: 'Tom &amp; Jerry' }) });
	assert.equal(item.x.text, 'Tom & Jerry');
});

test('the text of a quoted post is decoded for display, apart from the quoting post', () => {
	const item = loadOne({ fullText: 'mine &amp; yours', quoted: bookmark({ id: '2', fullText: 'Tea &amp; cake &lt;i&gt;' }) });
	assert.equal(item.x.text, 'mine & yours');
	assert.equal(item.x.quotedText, 'Tea & cake <i>');
});

test('a post with no quoted post has no quoted text, and a quoted post with no text has an empty one', () => {
	assert.equal(loadOne().x.quotedText, '');
	assert.equal(loadOne({ quoted: bookmark({ id: '2', fullText: undefined }) }).x.quotedText, '');
	assert.equal(loadOne({ quoted: 'not an object' }).x.quotedText, '');
});

test('an entity inside a link is decoded before the link is found, so the link is the real address', () => {
	const item = loadOne({ fullText: 'see https://example.com/?a=1&amp;b=2 now' });
	assert.equal(item.x.text, 'see https://example.com/?a=1&b=2 now');
	assert.deepEqual(logic.linkify(item.x.text), [
		{ type: 'text', value: 'see ' },
		{ type: 'link', value: 'https://example.com/?a=1&b=2' },
		{ type: 'text', value: ' now' },
	]);
});

test('a decoded < or > still ends a link and never becomes markup', () => {
	const item = loadOne({ fullText: 'https://example.com/x&lt;img src=x onerror=alert(1)&gt;' });
	assert.equal(item.x.text, 'https://example.com/x<img src=x onerror=alert(1)>');
	const [link, ...rest] = logic.linkify(item.x.text);
	assert.deepEqual(link, { type: 'link', value: 'https://example.com/x' });
	assert.ok(rest.every((segment) => segment.type === 'text'));
});

test('a search finds the decoded text and not the entity names', () => {
	const item = loadOne({ fullText: 'Fish &amp; chips', quoted: bookmark({ id: '2', fullText: 'Tea &lt;i&gt;' }) });
	const found = (search) => logic.applyFilters([item], { ...logic.emptyFilters(), search }).length === 1;
	assert.ok(found('fish & chips'));
	assert.ok(found('chips'));
	assert.ok(found('tea <i>'));
	assert.ok(!found('amp'));
	assert.ok(!found('&amp;'));
	assert.ok(!found('&lt;'));
});

test('highlight ranges measure the decoded text that is displayed', () => {
	const { x } = loadOne({ fullText: 'Fish &amp; chips &lt;b&gt;bold&lt;/b&gt; and chips' });
	const words = logic.searchWords('chips bold');
	const ranges = logic.highlightRanges(x.text, words);
	assert.deepEqual(ranges.map((range) => x.text.slice(range.start, range.end)), ['chips', 'bold', 'chips']);
	assert.deepEqual(ranges[0], { start: 7, end: 12 }); // "Fish & chips": the entity counts as one character, as shown
});

// ---- openOnXUrl ----------------------------------------------------------------------------------------------------

const POST_ID = '1790000000000000002';
const BY_ID = `https://x.com/i/status/${POST_ID}`;

test('openOnXUrl accepts an https address on x.com, twitter.com or a subdomain of either, and returns it unchanged', () => {
	for (const url of [
		'https://x.com/alice/status/1790000000000000002',
		'https://www.x.com/alice/status/1790000000000000002',
		'https://mobile.twitter.com/alice/status/1790000000000000002',
		'https://twitter.com/i/status/1790000000000000002',
		'https://www.twitter.com/alice',
		'https://a.b.x.com/deep',
		'https://X.COM/Alice/status/1790000000000000002',
		'HTTPS://x.com/alice/status/1790000000000000002',
		'https://x.com:443/alice',
		'https://x.com/search?q=a&src=typed_query#top',
	]) {
		assert.equal(logic.openOnXUrl([url], POST_ID), url, url);
	}
});

test('openOnXUrl does not accept lookalike hosts, other schemes or addresses that are not one plain link', () => {
	for (const url of [
		'https://evil.example/phish',
		'https://notx.com/alice/status/1',
		'https://xx.com/a',
		'https://x.co/a',
		'https://x.com.evil.example/alice/status/1',
		'https://twitter.com.evil.example/alice',
		'https://nottwitter.com/alice',
		'https://evil.example/x.com',
		'https://evil.example/?next=https://x.com/alice',
		'https://evil.example/#x.com',
		'https://x.com@evil.example/alice',
		'https://x.com:pw@evil.example/alice',
		'https://x.com%2eevil.example/alice',
		'http://x.com/alice/status/1',
		'HTTP://twitter.com/alice',
		'//x.com/alice',
		'x.com/alice',
		'javascript:alert(1)',
		'JaVaScRiPt://x.com/%0aalert(1)',
		'data:text/html,<b>x</b>',
		'ftp://x.com/alice',
		'https://',
		'https://x.com/alice <b>',
		' https://x.com/alice',
		'https://x.com/alice ',
		'https://x.com/ali"ce',
		'https://x.com/alice.',
		'',
		'   ',
	]) {
		assert.equal(logic.openOnXUrl([url], undefined), null, url);
	}
});

test('openOnXUrl takes the first address that is allowed', () => {
	assert.equal(logic.openOnXUrl(['https://evil.example/phish', 'https://x.com/alice/status/9'], POST_ID), 'https://x.com/alice/status/9');
	assert.equal(logic.openOnXUrl(['https://x.com/alice/status/1', 'https://x.com/alice/status/2'], POST_ID), 'https://x.com/alice/status/1');
	assert.equal(logic.openOnXUrl([undefined, null, 5, 'https://twitter.com/a/status/3'], POST_ID), 'https://twitter.com/a/status/3');
});

test('openOnXUrl builds the address from the post id when no address is allowed', () => {
	assert.equal(logic.openOnXUrl(['https://evil.example/phish'], POST_ID), BY_ID);
	assert.equal(logic.openOnXUrl(['http://x.com/a/status/1', 'javascript:alert(1)'], POST_ID), BY_ID);
	assert.equal(logic.openOnXUrl([], POST_ID), BY_ID);
	assert.equal(logic.openOnXUrl([undefined, undefined], POST_ID), BY_ID);
	assert.equal(logic.openOnXUrl(undefined, POST_ID), BY_ID);
	assert.equal(logic.openOnXUrl(['https://evil.example/phish'], '5'), 'https://x.com/i/status/5');
	assert.equal(logic.openOnXUrl(['https://evil.example/phish'], 12345), 'https://x.com/i/status/12345'); // a hand-made file may use a number
});

test('openOnXUrl gives no address when none is allowed and the id is not all digits', () => {
	const bad = ['https://evil.example/phish'];
	for (const id of ['', ' ', 'abc', '12a', 'a12', '1 2', ' 12', '12 ', '12\n', '-1', '+1', '1.5', '1e5', '0x10', '１２', '12/../x', '1?x', '1#', '1790000000000000002/../../evil', undefined, null, {}, [], true, NaN, Infinity, -5, 1.5, 1790000000000000002]) {
		assert.equal(logic.openOnXUrl(bad, id), null, JSON.stringify(id));
	}
});

// ---- avatarUrl -----------------------------------------------------------------------------------------------------

test('avatarUrl accepts an https address on twimg.com or a subdomain of it, and returns it unchanged', () => {
	for (const url of [
		'https://pbs.twimg.com/profile_images/123/alice_normal.jpg',
		'https://twimg.com/alice.png',
		'https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png',
		'https://a.b.twimg.com/x.png',
		'https://PBS.TWIMG.COM/profile_images/123/alice.jpg',
		'HTTPS://pbs.twimg.com/a.png',
		'https://pbs.twimg.com/a.png?size=big&v=2',
	]) {
		assert.equal(logic.avatarUrl(url), url, url);
	}
});

test('avatarUrl rejects other hosts, lookalikes, other schemes and values that are not one plain link', () => {
	for (const url of [
		'https://evil.example/pixel.png',
		'https://nottwimg.com/a.png',
		'https://twimg.com.evil.example/a.png',
		'https://pbs.twimg.com.evil.example/a.png',
		'https://evil.example/pbs.twimg.com/a.png',
		'https://evil.example/?u=https://pbs.twimg.com/a.png',
		'https://pbs.twimg.com@evil.example/a.png',
		'https://twimg.co/a.png',
		'https://x.com/a.png',
		'http://pbs.twimg.com/a.png',
		'//pbs.twimg.com/a.png',
		'pbs.twimg.com/a.png',
		'data:image/png;base64,AAAA',
		'javascript:alert(1)',
		'https://pbs.twimg.com/a.png <b>',
		' https://pbs.twimg.com/a.png',
		'https://pbs.twimg.com/a"onerror="x.png',
		'',
		'   ',
		undefined,
		null,
		5,
		{},
		[],
		['https://pbs.twimg.com/a.png'],
	]) {
		assert.equal(logic.avatarUrl(url), null, JSON.stringify(url));
	}
});
