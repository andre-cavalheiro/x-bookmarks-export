import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLogic } from '../test-helpers/load-logic.js';

const logic = loadLogic();

// ---- helpers -----------------------------------------------------------------------------------------------------

const text = (value) => ({ type: 'text', value });
const link = (value) => ({ type: 'link', value });
const joined = (segments) => segments.map((segment) => segment.value).join('');
const links = (input) => logic.linkify(input).filter((segment) => segment.type === 'link').map((segment) => segment.value);
const marked = (input, words) => logic.highlightRanges(input, words).map((range) => input.slice(range.start, range.end));

// A small deterministic random generator, so a failing fuzz case is the same on every run.
function seeded(seed) {
	let state = seed >>> 0;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 4294967296;
	};
}

// ---- formatUtcDate -----------------------------------------------------------------------------------------------

test('formatUtcDate writes the day without a leading zero, a short English month and the year', () => {
	assert.equal(logic.formatUtcDate(Date.UTC(2024, 2, 5)), '5 Mar 2024');
	assert.equal(logic.formatUtcDate('2023-12-25T08:00:00.000Z'), '25 Dec 2023');
	assert.equal(logic.formatUtcDate(Date.UTC(1999, 0, 1)), '1 Jan 1999');
});

test('formatUtcDate names all twelve months', () => {
	const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	names.forEach((name, month) => assert.equal(logic.formatUtcDate(Date.UTC(2022, month, 15)), `15 ${name} 2022`));
});

test('formatUtcDate accepts a number, an ISO string or a Date, and they agree', () => {
	const ms = Date.UTC(2024, 2, 5, 12, 30);
	assert.equal(logic.formatUtcDate(ms), '5 Mar 2024');
	assert.equal(logic.formatUtcDate(new Date(ms).toISOString()), '5 Mar 2024');
	assert.equal(logic.formatUtcDate(new Date(ms)), '5 Mar 2024');
});

test('formatUtcDate uses the UTC calendar day, wherever the machine is', () => {
	const before = process.env.TZ;
	try {
		for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
			process.env.TZ = zone; // Node re-reads the time zone when this changes
			// Just before and just after UTC midnight: the local day differs from the UTC day in the first two zones.
			assert.equal(logic.formatUtcDate('2024-03-05T23:59:59.999Z'), '5 Mar 2024', zone);
			assert.equal(logic.formatUtcDate('2024-03-06T00:00:00.000Z'), '6 Mar 2024', zone);
			assert.equal(logic.formatUtcDate('2024-03-31T23:30:00-05:00'), '1 Apr 2024', zone); // 04:30 UTC the next day
			assert.equal(logic.formatUtcDate(new Date(Date.UTC(2023, 11, 31, 23, 59))), '31 Dec 2023', zone);
		}
	} finally {
		if (before === undefined) delete process.env.TZ;
		else process.env.TZ = before;
	}
});

test('formatUtcDate gives an empty string for null, undefined, blank, unparseable and out-of-range values', () => {
	const invalid = [null, undefined, '', '   ', 'garbage', 'not a date', NaN, Infinity, -Infinity, 1e20, new Date('garbage'), {}, [], true, false];
	for (const value of invalid) assert.equal(logic.formatUtcDate(value), '', String(value));
});

// ---- linkify -----------------------------------------------------------------------------------------------------

test('linkify: text that is not a string gives no segments, and so does empty text', () => {
	for (const value of [undefined, null, 5, {}, [], ['https://a.com'], true]) assert.deepEqual(logic.linkify(value), []);
	assert.deepEqual(logic.linkify(''), []);
});

test('linkify: plain text is one text segment', () => {
	assert.deepEqual(logic.linkify('just some words, nothing more.'), [text('just some words, nothing more.')]);
	assert.deepEqual(logic.linkify('  spaced \n out  '), [text('  spaced \n out  ')]);
});

test('linkify: an https address becomes a link, with the text before and after it', () => {
	assert.deepEqual(logic.linkify('https://a.com'), [link('https://a.com')]);
	assert.deepEqual(logic.linkify('read https://a.com/path?q=1&r=2#frag now'), [text('read '), link('https://a.com/path?q=1&r=2#frag'), text(' now')]);
	assert.deepEqual(logic.linkify('a https://a.com b https://b.org c'), [text('a '), link('https://a.com'), text(' b '), link('https://b.org'), text(' c')]);
	assert.deepEqual(logic.linkify('https://a.com https://b.org'), [link('https://a.com'), text(' '), link('https://b.org')]);
});

test('linkify: a link ends at whitespace of any kind, including line breaks and non-breaking spaces', () => {
	for (const space of [' ', '\t', '\n', '\r\n', '\u00a0', '\u2028', '\u3000', '\ufeff']) {
		assert.deepEqual(logic.linkify(`https://a.com/x${space}y`), [link('https://a.com/x'), text(`${space}y`)], JSON.stringify(space));
	}
});

test('linkify: the scheme is matched in any case and the link keeps the exact text', () => {
	assert.deepEqual(logic.linkify('HTTPS://A.COM/Path'), [link('HTTPS://A.COM/Path')]);
	assert.deepEqual(logic.linkify('go Https://a.com/x'), [text('go '), link('Https://a.com/x')]);
	assert.deepEqual(logic.linkify('hTtPs://a.com'), [link('hTtPs://a.com')]);
});

test('linkify: every other kind of address stays plain text', () => {
	const notLinks = [
		'http://a.com',
		'HTTP://A.COM',
		'javascript:alert(1)',
		'JaVaScRiPt:alert(1)',
		'  javascript:alert(document.cookie)  ',
		'data:text/html,x',
		'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
		'vbscript:msgbox(1)',
		'ftp://a.com/file',
		'file:///etc/passwd',
		'//a.com/x',
		'www.a.com',
		'a.com/path',
		'https:/a.com',
		'https:a.com',
		'https//a.com',
		'https:\\\\a.com',
		'mailto:someone@a.com',
		'see http://a.com and javascript:void(0) and data:x,y',
	];
	for (const input of notLinks) assert.deepEqual(logic.linkify(input), [text(input)], input);
});

test('linkify: markup is shown as text, never as a link', () => {
	const markup = [
		'<script>x</script>',
		'<script>alert(1)</script>',
		'<img src=x onerror=alert(1)>',
		'<img src=x onerror="alert(1)">',
		'<a href="javascript:alert(1)">click</a>',
		'<a href=javascript:alert(1)>click</a>',
		'<a href="data:text/html,<script>alert(1)</script>">x</a>',
		'<iframe src="javascript:alert(1)"></iframe>',
		'<svg onload=alert(1)>',
		'"><img src=x onerror=alert(1)>',
	];
	for (const input of markup) assert.deepEqual(logic.linkify(input), [text(input)], input);
});

test('linkify: a quote, angle bracket or backtick ends the address, so an attribute cannot be smuggled into a link', () => {
	assert.deepEqual(logic.linkify('https://a.com/"onmouseover="x'), [link('https://a.com/'), text('"onmouseover="x')]);
	assert.deepEqual(logic.linkify("https://a.com/'onclick='x"), [link('https://a.com/'), text("'onclick='x")]);
	assert.deepEqual(logic.linkify('https://a.com/`x`'), [link('https://a.com/'), text('`x`')]);
	assert.deepEqual(logic.linkify('https://a.com/x<script>'), [link('https://a.com/x'), text('<script>')]);
	assert.deepEqual(logic.linkify('https://a.com/x>y'), [link('https://a.com/x'), text('>y')]);
	assert.deepEqual(logic.linkify('<a href="https://a.com/x">y</a>'), [text('<a href="'), link('https://a.com/x'), text('">y</a>')]);
	assert.deepEqual(logic.linkify('<img src="https://a.com/x.png" onerror="alert(1)">'), [
		text('<img src="'),
		link('https://a.com/x.png'),
		text('" onerror="alert(1)">'),
	]);
	assert.deepEqual(logic.linkify('https://a.com/x"><img src=x onerror=alert(1)>'), [link('https://a.com/x'), text('"><img src=x onerror=alert(1)>')]);
});

test('linkify: a control character ends the address too', () => {
	assert.deepEqual(logic.linkify('https://a.com/x\u0000y'), [link('https://a.com/x'), text('\u0000y')]);
	assert.deepEqual(logic.linkify('https://a.com/x\u0007y'), [link('https://a.com/x'), text('\u0007y')]);
	assert.deepEqual(logic.linkify('https://a.com/x\u0085y'), [link('https://a.com/x'), text('\u0085y')]);
});

test('linkify: trailing punctuation stays outside the link', () => {
	assert.deepEqual(logic.linkify('see https://a.com/x.'), [text('see '), link('https://a.com/x'), text('.')]);
	for (const mark of ['.', ',', ';', ':', '!', '?', ')', ']', '}']) {
		assert.deepEqual(logic.linkify(`https://a.com/x${mark}`), [link('https://a.com/x'), text(mark)], mark);
		assert.deepEqual(logic.linkify(`go https://a.com/x${mark} ok`), [text('go '), link('https://a.com/x'), text(`${mark} ok`)], mark);
	}
	// Several marks in a row are all left out, whatever their order.
	assert.deepEqual(logic.linkify('https://a.com/x.),;'), [link('https://a.com/x'), text('.),;')]);
	assert.deepEqual(logic.linkify('(see https://a.com/x)!?'), [text('(see '), link('https://a.com/x'), text(')!?')]);
	assert.deepEqual(logic.linkify('[https://a.com/x]}'), [text('['), link('https://a.com/x'), text(']}')]);
	// Marks inside the address belong to it.
	assert.deepEqual(logic.linkify('https://a.com/a.b,c;d:e!f?g=1)h'), [link('https://a.com/a.b,c;d:e!f?g=1)h')]);
	assert.deepEqual(logic.linkify('https://a.com/x?'), [link('https://a.com/x'), text('?')]);
	// The slash of "https://" is never trimmed, and an address cut down to nothing is no link.
	assert.deepEqual(logic.linkify('https://a.com/'), [link('https://a.com/')]);
	assert.deepEqual(logic.linkify('https://.'), [text('https://.')]);
	assert.deepEqual(logic.linkify('https://)'), [text('https://)')]);
});

test('linkify: a closing parenthesis that closes one inside the address stays in the link', () => {
	const wiki = 'https://en.wikipedia.org/wiki/Foo_(bar)';
	assert.deepEqual(logic.linkify(wiki), [link(wiki)]);
	assert.deepEqual(logic.linkify(`read ${wiki} now`), [text('read '), link(wiki), text(' now')]);
	assert.deepEqual(logic.linkify(`${wiki}.`), [link(wiki), text('.')]); // the full stop goes, then the balanced ")" is kept
	assert.deepEqual(logic.linkify(`${wiki}?!`), [link(wiki), text('?!')]);
	assert.deepEqual(logic.linkify(`(${wiki})`), [text('('), link(wiki), text(')')]); // the outer ")" is the unbalanced one
	assert.deepEqual(logic.linkify('https://a.com/(a)(b)'), [link('https://a.com/(a)(b)')]);
	assert.deepEqual(logic.linkify('https://a.com/f(g(x))'), [link('https://a.com/f(g(x))')]);
	assert.deepEqual(logic.linkify('https://a.com/(x'), [link('https://a.com/(x')]); // an unclosed "(" is just part of the address
});

test('linkify: a closing parenthesis with no opening one in the address is left outside, one at a time', () => {
	assert.deepEqual(logic.linkify('(see https://a.com/x)'), [text('(see '), link('https://a.com/x'), text(')')]);
	assert.deepEqual(logic.linkify('https://a.com/x).'), [link('https://a.com/x'), text(').')]); // the full stop goes, then the ")"
	assert.deepEqual(logic.linkify('https://a.com/x)))'), [link('https://a.com/x'), text(')))')]);
	assert.deepEqual(logic.linkify('(see https://a.com/x), ok'), [text('(see '), link('https://a.com/x'), text('), ok')]);
	// Only the unbalanced ones go: the balance is checked again each time a ")" is the last character.
	assert.deepEqual(logic.linkify('https://en.wikipedia.org/wiki/Foo_(bar))'), [link('https://en.wikipedia.org/wiki/Foo_(bar)'), text(')')]);
	assert.deepEqual(logic.linkify('https://en.wikipedia.org/wiki/Foo_(bar)),'), [link('https://en.wikipedia.org/wiki/Foo_(bar)'), text('),')]);
	assert.deepEqual(logic.linkify('https://a.com/(a))'), [link('https://a.com/(a)'), text(')')]);
	assert.deepEqual(logic.linkify('https://a.com/(a)))'), [link('https://a.com/(a)'), text('))')]);
	assert.deepEqual(logic.linkify('https://a.com/f(x)?)'), [link('https://a.com/f(x)'), text('?)')]);
	// A "(" before the link does not balance a ")" after it: only the address itself counts.
	assert.deepEqual(logic.linkify('(https://a.com/x)'), [text('('), link('https://a.com/x'), text(')')]);
});

test('linkify: a link starts at the beginning or after a character that is not a letter, digit or underscore', () => {
	for (const before of ['a', 'Z', 't', '7', '_', 'é', 'ß', 'Я', '日', '𝒜', 'e\u0301']) {
		const input = `${before}https://x.com`;
		assert.deepEqual(logic.linkify(input), [text(input)], before);
	}
	assert.deepEqual(logic.linkify('nothttps://x.com'), [text('nothttps://x.com')]);
	assert.deepEqual(logic.linkify('xhttps://a.com https://b.com'), [text('xhttps://a.com '), link('https://b.com')]);
	for (const before of [' ', '(', '[', '{', '"', "'", '<', '>', ',', '.', ':', '/', '=', '-', '!', '@', '#', '\n', '🙂']) {
		assert.deepEqual(logic.linkify(`${before}https://x.com`), [text(before), link('https://x.com')], JSON.stringify(before));
	}
	assert.deepEqual(logic.linkify('@https://x.com'), [text('@'), link('https://x.com')]);
});

test('linkify: an address that does not parse as an https URL stays text', () => {
	for (const input of ['https://', 'https://[bad', 'https://a.com:99999', 'https://:80', 'https://exa mple', 'https:// a.com']) {
		const result = logic.linkify(input);
		assert.equal(joined(result), input);
		for (const segment of result) {
			if (segment.type === 'link') assert.equal(new URL(segment.value).protocol, 'https:', input);
		}
	}
	assert.deepEqual(logic.linkify('https://'), [text('https://')]);
	assert.deepEqual(logic.linkify('https://[bad'), [text('https://[bad')]);
	assert.deepEqual(logic.linkify('https://a.com:99999'), [text('https://a.com:99999')]);
	assert.deepEqual(logic.linkify('https://:80 ok'), [text('https://:80 ok')]);
});

test('linkify: a second address inside a failed one is still found when it follows a non-letter', () => {
	assert.deepEqual(logic.linkify('https://[bad/https://b.com'), [text('https://[bad/'), link('https://b.com')]);
});

test('linkify: an address inside another one belongs to it', () => {
	assert.deepEqual(logic.linkify('https://a.com/redirect?to=https://b.com/x'), [link('https://a.com/redirect?to=https://b.com/x')]);
});

test('linkify: adjacent plain text is one segment, and a link next to a link is still two', () => {
	assert.deepEqual(logic.linkify('a<b>c "d" e'), [text('a<b>c "d" e')]);
	assert.deepEqual(logic.linkify('https://a.com<https://b.com'), [link('https://a.com'), text('<'), link('https://b.com')]);
});

test('linkify: non-Latin text and emoji around a link are kept intact', () => {
	assert.deepEqual(logic.linkify('日本語 https://例え.jp/パス 🙂'), [text('日本語 '), link('https://例え.jp/パス'), text(' 🙂')]);
	assert.deepEqual(logic.linkify('🙂https://a.com🙂'), [text('🙂'), link('https://a.com🙂')]);
});

// The segments always cover the text exactly, every link is a plain https address, and no segment is empty or repeated.
function assertWellFormed(input) {
	const segments = logic.linkify(input);
	assert.equal(joined(segments), input, `join: ${JSON.stringify(input)}`);
	segments.forEach((segment, i) => {
		assert.ok(segment.type === 'text' || segment.type === 'link', JSON.stringify(input));
		assert.deepEqual(Object.keys(segment).sort(), ['type', 'value']);
		assert.ok(segment.value.length > 0, `empty segment in ${JSON.stringify(input)}`);
		if (i > 0) assert.ok(!(segment.type === 'text' && segments[i - 1].type === 'text'), `adjacent text in ${JSON.stringify(input)}`);
		if (segment.type !== 'link') return;
		const where = `${JSON.stringify(segment.value)} in ${JSON.stringify(input)}`;
		assert.match(segment.value, /^https:\/\//i, where);
		assert.doesNotMatch(segment.value, /[\s<>"'`\u0000-\u001f\u007f-\u009f]/, where);
		assert.doesNotMatch(segment.value, /[.,;:!?\]}]$/, where);
		if (segment.value.endsWith(')')) {
			// A closing parenthesis is only kept when the address has one "(" for each ")".
			assert.ok(segment.value.split('(').length >= segment.value.split(')').length, `unbalanced ")" kept: ${where}`);
		}
		assert.equal(new URL(segment.value).protocol, 'https:', where);
	});
}

const HOSTILE = [
	'',
	'plain text',
	'<img src=x onerror=alert(1)>',
	'<script>alert(1)</script>',
	'javascript:alert(1)',
	'data:text/html,<script>alert(1)</script>',
	'https://a.com/"onmouseover="x',
	'https://a.com/x<script>',
	"https://a.com/x'><img src=x onerror=alert(1)>",
	'https://a.com/x`',
	'HTTPS://A.COM/X',
	'nothttps://x.com',
	'_https://x.com',
	'(https://a.com/x).',
	'https://a.com/x).,;:!?]}',
	'https://en.wikipedia.org/wiki/Foo_(bar).',
	'(https://en.wikipedia.org/wiki/Foo_(bar)))',
	'https://',
	'https://https://https://',
	'https://a.com/https://b.com',
	'http://a.com https://b.com ftp://c.com',
	'🙂https://a.com🙂 https://b.com\u0000x',
	'https://a.com\nhttps://b.com\r\nhttps://c.com',
];

test('linkify: the segments always join back to the input, for hostile and ordinary strings', () => {
	for (const input of HOSTILE) assertWellFormed(input);
});

test('linkify: the same invariants hold for thousands of random strings built from awkward pieces', () => {
	const pieces = [
		'https://', 'HTTPS://', 'Https://', 'http://', 'javascript:', 'data:', '//', 'www.', 'a.com', 'b.org/x', '/', '?q=1', '#f', '"', "'", '`', '<', '>',
		'<script>', '</script>', '<img src=x onerror=alert(1)>', ' ', '\n', '\t', '\u00a0', '\u0000', '.', ',', ';', ':', '!', '?', '(', ')', '[', ']', '{', '}',
		'é', '日', '😀', '𝒜', '_', '1', 'x', 'https', ':', '@', '%', '&', '=', '\u0301',
	];
	const random = seeded(12345);
	for (let n = 0; n < 5000; n += 1) {
		let input = '';
		const count = 1 + Math.floor(random() * 14);
		for (let i = 0; i < count; i += 1) input += pieces[Math.floor(random() * pieces.length)];
		assertWellFormed(input);
	}
});

test('linkify: a link is never made from a non-https scheme, however it is hidden', () => {
	for (const input of HOSTILE) {
		for (const value of links(input)) assert.ok(value.toLowerCase().startsWith('https://'), value);
	}
	assert.deepEqual(links('javascript:alert(1) data:text/html,x http://a.com vbscript:x file:///x'), []);
	assert.deepEqual(links('<img src=x onerror=alert(1)> <script>x</script>'), []);
});

test('linkify: very long and repetitive text is handled quickly', { timeout: 10000 }, () => {
	for (const input of ['https://['.repeat(3000), 'https://a.com/'.repeat(2000), 'https://'.repeat(3000), 'https://a)'.repeat(2500), ')'.repeat(25000), 'https://a.com/'.concat(')'.repeat(25000)), 'x'.repeat(25000), 'a https://a.com/x. '.repeat(1500)]) {
		const started = performance.now();
		assertWellFormed(input);
		assert.ok(performance.now() - started < 2000, `${input.slice(0, 20)}... took too long`);
	}
});

// The first version of linkify, kept as a reference: slow on some shapes (it counted the parentheses of the whole address and
// had the URL parser read the whole address again for each "https://" inside one run), but plainly right. The fast version must
// give the same segments for every input.
function referenceLinkify(text) {
	const TRAILING = '.,;:!?]}';
	const WORD = /^[\p{L}\p{N}\p{M}_]$/u;
	const trim = (start, end) => {
		let open = -1;
		let close = 0;
		while (end > start) {
			const last = text[end - 1];
			if (last === ')') {
				if (open < 0) {
					open = 0;
					for (let i = start; i < end; i += 1) {
						if (text[i] === '(') open += 1;
						else if (text[i] === ')') close += 1;
					}
				}
				if (close <= open) break;
				close -= 1;
			} else if (!TRAILING.includes(last)) {
				break;
			}
			end -= 1;
		}
		return end;
	};
	const isHttps = (value) => {
		try {
			return new URL(value).protocol === 'https:';
		} catch {
			return false;
		}
	};
	const segments = [];
	const scheme = /https:\/\//gi;
	const addressEnd = /[\s<>"'`\p{Cc}]/gu;
	let plainFrom = 0;
	let from = 0;
	let runEnd = -1;
	for (;;) {
		scheme.lastIndex = from;
		const found = scheme.exec(text);
		if (found === null) break;
		const start = found.index;
		from = start + 1;
		const before = start === 0 ? '' : [...text.slice(Math.max(0, start - 2), start)].pop();
		if (before !== '' && WORD.test(before)) continue;
		if (start >= runEnd) {
			addressEnd.lastIndex = start;
			const stop = addressEnd.exec(text);
			runEnd = stop === null ? text.length : stop.index;
		}
		const end = trim(start, runEnd);
		if (!isHttps(text.slice(start, end))) continue;
		if (plainFrom < start) segments.push({ type: 'text', value: text.slice(plainFrom, start) });
		segments.push({ type: 'link', value: text.slice(start, end) });
		plainFrom = end;
		from = end;
	}
	if (plainFrom < text.length) segments.push({ type: 'text', value: text.slice(plainFrom) });
	return segments;
}

test('linkify: gives the same segments as the plain first version, for thousands of strings built from awkward pieces', () => {
	// Pieces that make several "https://" inside one run, with parentheses, brackets, slashes, "@" and ports around them, and
	// trailing punctuation: the cases where the speed-up could part from the plain version.
	const pieces = [
		'https://', 'HTTPS://', 'https://', 'https://', 'http://', '//', '/', '\\', '?', '#', '@', ':', ':80', ':99999', '.', ',', ';', '!', '(', ')', '(', ')', ')', '[', ']', '{', '}',
		'a', 'a.com', 'x', '_', '1', '%', '%zz', '&', '=', '"', "'", ' ', '\n', '\u0000', 'é', '日', '😀', '\u0301', '[::1]', '[bad', '127.0.0.1', 'user:pw',
	];
	const random = seeded(2024);
	for (let n = 0; n < 30000; n += 1) {
		let input = '';
		const count = 1 + Math.floor(random() * 30);
		for (let i = 0; i < count; i += 1) input += pieces[Math.floor(random() * pieces.length)];
		assert.deepEqual(logic.linkify(input), referenceLinkify(input), JSON.stringify(input));
	}
	for (const input of HOSTILE) assert.deepEqual(logic.linkify(input), referenceLinkify(input), JSON.stringify(input));
});

test('linkify: a post of thousands of "https://[" that never make an address is read in linear time', { timeout: 120000 }, () => {
	// Shapes the reviewer found slow: a failed address at every "https://", each running to the end of the text. Reading
	// them in linear time means doubling the text about doubles the time (a ratio near 2); a quadratic version takes four
	// times as long or more (the first version of linkify measured 6.6). The check compares the two times with each other,
	// never with a wall clock, so a slow machine does not fail it.
	const shapes = {
		'https://[ xN then ")"': (n) => 'https://['.repeat(n) + ')',
		'https://[ xN then ")" xN': (n) => 'https://['.repeat(n) + ')'.repeat(n),
		'https://[ xN then "." x4N': (n) => 'https://['.repeat(n) + '.'.repeat(4 * n),
		'https://(a[ xN then ")"': (n) => 'https://(a['.repeat(n) + ')',
		'https://[ ) xN': (n) => 'https://[)'.repeat(n),
		'https://@[ xN then ")"': (n) => 'https://@['.repeat(n) + ')',
	};
	const N = 5000; // 45,000 characters or more at N, twice that at 2N
	const MAX_RATIO = 3; // halfway between linear (about 2) and quadratic (about 4)
	const timeOf = (input) => {
		const started = performance.now();
		logic.linkify(input);
		return performance.now() - started;
	};
	for (const [name, build] of Object.entries(shapes)) {
		const small = build(N);
		const large = build(2 * N);
		// These two calls also warm the code up, so the first timing is not the slow one.
		assert.equal(joined(logic.linkify(small)), small, name);
		assert.equal(joined(logic.linkify(large)), large, name);
		// Best of a few runs of each, alternating so a noisy moment hits both. If the ratio is still too high the machine may
		// just have been busy, so measure again: a quadratic version is over the limit every time, a linear one only now and then.
		let ratio = Infinity;
		let fastest = {};
		for (let attempt = 0; attempt < 3 && !(ratio < MAX_RATIO); attempt += 1) {
			fastest = { small: Infinity, large: Infinity };
			for (let round = 0; round < 3; round += 1) {
				fastest.small = Math.min(fastest.small, timeOf(small));
				fastest.large = Math.min(fastest.large, timeOf(large));
			}
			ratio = fastest.large / fastest.small;
		}
		assert.ok(
			ratio < MAX_RATIO,
			`${name}: ${small.length} characters took ${fastest.small.toFixed(1)} ms and ${large.length} took ${fastest.large.toFixed(1)} ms, ` +
				`${ratio.toFixed(1)} times as long (linear is about 2, quadratic about 4 or more; limit ${MAX_RATIO})`,
		);
	}
	// And the same shape ten times as long still finishes, which a quadratic version could not do in any useful time (it
	// would need minutes). The limit is far above what it needs, so only that kind of blow-up fails it.
	const started = performance.now();
	assert.equal(joined(logic.linkify('https://['.repeat(50000) + ')')).length, 450001);
	assert.ok(performance.now() - started < 10000, `450,000 characters took ${Math.round(performance.now() - started)} ms (limit 10000 ms)`);
});

// ---- highlightRanges ---------------------------------------------------------------------------------------------

test('highlightRanges: finds a word ignoring case and accents, with ranges on the original text', () => {
	assert.deepEqual(logic.highlightRanges('Café au lait', ['cafe']), [{ start: 0, end: 4 }]);
	assert.deepEqual(logic.highlightRanges('HELLO World', ['hello']), [{ start: 0, end: 5 }]);
	assert.deepEqual(logic.highlightRanges('HELLO World', ['world']), [{ start: 6, end: 11 }]);
	assert.deepEqual(logic.highlightRanges('crème BRÛLÉE', ['brulee']), [{ start: 6, end: 12 }]);
});

test('highlightRanges: words written like a search query line up with the text they came from', () => {
	assert.deepEqual(marked('CAFÉ cafe café Cafe', logic.searchWords('  CAFÉ ')), ['CAFÉ', 'cafe', 'café', 'Cafe']);
	assert.deepEqual(marked('Ñandú and ñandú', logic.searchWords('NANDU')), ['Ñandú', 'ñandú']);
});

test('highlightRanges: every occurrence is found, in order, whatever the order of the words', () => {
	assert.deepEqual(logic.highlightRanges('a b a', ['a']), [{ start: 0, end: 1 }, { start: 4, end: 5 }]);
	assert.deepEqual(logic.highlightRanges('foo bar', ['foo', 'bar']), [{ start: 0, end: 3 }, { start: 4, end: 7 }]);
	assert.deepEqual(logic.highlightRanges('foo bar', ['bar', 'foo']), [{ start: 0, end: 3 }, { start: 4, end: 7 }]);
	assert.deepEqual(logic.highlightRanges('foo bar foo', ['bar', 'foo', 'bar', 'foo']), [{ start: 0, end: 3 }, { start: 4, end: 7 }, { start: 8, end: 11 }]);
});

test('highlightRanges: overlapping and touching matches merge into one range', () => {
	assert.deepEqual(logic.highlightRanges('foobar', ['foob', 'obar']), [{ start: 0, end: 6 }]); // overlap
	assert.deepEqual(logic.highlightRanges('foobar', ['foo', 'bar']), [{ start: 0, end: 6 }]); // touching
	assert.deepEqual(logic.highlightRanges('foobar', ['foobar', 'oob']), [{ start: 0, end: 6 }]); // one inside the other
	assert.deepEqual(logic.highlightRanges('aaa', ['aa']), [{ start: 0, end: 3 }]); // a word overlapping itself
	assert.deepEqual(logic.highlightRanges('foo bar', ['foo', 'bar']).length, 2); // a space between is not touching
	assert.deepEqual(logic.highlightRanges('abcabc', ['abc', 'bca']), [{ start: 0, end: 6 }]);
});

test('highlightRanges: no words, empty words, no match or no text give no ranges', () => {
	assert.deepEqual(logic.highlightRanges('some text', []), []);
	assert.deepEqual(logic.highlightRanges('some text', ['']), []);
	assert.deepEqual(logic.highlightRanges('some text', ['', '']), []);
	assert.deepEqual(logic.highlightRanges('some text', undefined), []);
	assert.deepEqual(logic.highlightRanges('some text', null), []);
	assert.deepEqual(logic.highlightRanges('some text', 'text'), []);
	assert.deepEqual(logic.highlightRanges('some text', [null, 5, {}, undefined]), []);
	assert.deepEqual(logic.highlightRanges('some text', ['zzz']), []);
	assert.deepEqual(logic.highlightRanges('some text', ['some text and more']), []);
	assert.deepEqual(logic.highlightRanges('', ['a']), []);
	for (const value of [undefined, null, 5, {}, ['text'], true]) assert.deepEqual(logic.highlightRanges(value, ['text']), []);
});

test('highlightRanges: words that are not strings are skipped while the others still match', () => {
	assert.deepEqual(logic.highlightRanges('some text', [null, 'text', 5, '', 'some']), [{ start: 0, end: 4 }, { start: 5, end: 9 }]);
});

test('highlightRanges: words match literally, not as patterns', () => {
	assert.deepEqual(marked('c++ (draft) c', ['c++', '(draft)']), ['c++', '(draft)']);
	assert.deepEqual(logic.highlightRanges('a.b axb', ['.']), [{ start: 1, end: 2 }]);
	assert.deepEqual(logic.highlightRanges('a|b', ['a|b']), [{ start: 0, end: 3 }]);
	assert.deepEqual(logic.highlightRanges('x^y$', ['^', '$']), [{ start: 1, end: 2 }, { start: 3, end: 4 }]);
	assert.deepEqual(logic.highlightRanges('(', ['(']), [{ start: 0, end: 1 }]);
});

test('highlightRanges: ranges use the original text even where whitespace is runs or odd spaces', () => {
	assert.deepEqual(logic.highlightRanges('a   b', ['b']), [{ start: 4, end: 5 }]);
	assert.deepEqual(logic.highlightRanges('Café\u00a0au\n\nlait', ['lait']), [{ start: 9, end: 13 }]);
	assert.deepEqual(logic.highlightRanges('\t\n  hello', ['hello']), [{ start: 4, end: 9 }]);
});

test('highlightRanges: the range includes accents written as separate combining marks', () => {
	// "cafe" + U+0301 is "café" in decomposed form: the highlighted word must keep its accent.
	const decomposed = 'cafe\u0301 au lait';
	assert.deepEqual(logic.highlightRanges(decomposed, ['cafe']), [{ start: 0, end: 5 }]);
	assert.deepEqual(logic.highlightRanges(decomposed, ['caf']), [{ start: 0, end: 3 }]);
	assert.deepEqual(logic.highlightRanges(decomposed, ['au']), [{ start: 6, end: 8 }]);
	assert.deepEqual(logic.highlightRanges('xe\u0301\u0302y', ['e']), [{ start: 1, end: 4 }]); // two marks on one letter
	assert.deepEqual(logic.highlightRanges('cafe\u0301', ['cafe']), [{ start: 0, end: 5 }]); // mark at the very end
	assert.deepEqual(logic.highlightRanges('cafe\u0301', logic.searchWords('café')), [{ start: 0, end: 5 }]);
	// The same word written precomposed has one character less.
	assert.deepEqual(logic.highlightRanges('caf\u00e9', ['cafe']), [{ start: 0, end: 4 }]);
});

test('highlightRanges: emoji and other characters outside the BMP are never split', () => {
	assert.deepEqual(logic.highlightRanges('😀 Café', ['cafe']), [{ start: 3, end: 7 }]);
	assert.deepEqual(logic.highlightRanges('a😀b', ['😀']), [{ start: 1, end: 3 }]);
	assert.deepEqual(logic.highlightRanges('a😀b', ['a', 'b']), [{ start: 0, end: 1 }, { start: 3, end: 4 }]);
	// U+10400 is a capital letter outside the BMP; it must be lowercased as one character (to U+10428).
	assert.deepEqual(logic.highlightRanges('\u{10400}bc', ['\u{10428}']), [{ start: 0, end: 2 }]);
	assert.deepEqual(logic.highlightRanges('x\u{10400}\u{10401}', ['\u{10428}\u{10429}']), [{ start: 1, end: 5 }]);
});

test('highlightRanges: folds exactly like normalize, including letters that change shape when lowercased or decomposed', () => {
	// "İ" lowercases to two code units ("i" plus a combining dot) and the dot is stripped.
	assert.deepEqual(logic.highlightRanges('İSTANBUL', ['istanbul']), [{ start: 0, end: 8 }]);
	// Korean syllables decompose into several jamo, so folded positions run ahead of the original ones.
	assert.deepEqual(logic.highlightRanges('가나다', logic.searchWords('나')), [{ start: 1, end: 2 }]);
	assert.deepEqual(logic.highlightRanges('가나다 라', logic.searchWords('다 라')), [{ start: 2, end: 3 }, { start: 4, end: 5 }]);
	assert.deepEqual(logic.highlightRanges('가나다', ['\u1161']), [{ start: 0, end: 3 }]); // a vowel jamo inside every syllable
	// A capital sigma ends a word as "ς" in normalize (which lowercases the whole text), so it must here too.
	assert.deepEqual(logic.highlightRanges('ΑΣ', logic.searchWords('ΑΣ')), [{ start: 0, end: 2 }]);
	assert.deepEqual(logic.highlightRanges('ΟΔΟΣ ΣΟΦΟΣ', logic.searchWords('οδος')), [{ start: 0, end: 4 }]);
	assert.deepEqual(logic.highlightRanges('ΟΔΟΣ ΣΟΦΟΣ', logic.searchWords('σοφος')), [{ start: 5, end: 10 }]);
	// The marks that give Japanese voicing meaning are not stripped, as in normalize.
	assert.deepEqual(logic.highlightRanges('かがか', logic.searchWords('が')), [{ start: 1, end: 2 }]);
});

test('highlightRanges: for any text, the words of normalize(text) highlight exactly the words of the text', () => {
	const samples = [
		'Café ÑANDÚ and crème BRÛLÉE',
		'cafe\u0301 nandu\u0303 İstanbul Ünï',
		'가나다 라마 日本語 かが',
		'😀 emoji 😀 Ünder 𐐀bc',
		'C++ (draft) [x] a.b|c',
		'ΟΔΟΣ ΑΘΗΝΑΣ Σίσυφος ΜΑΣ',
	];
	for (const sample of samples) {
		const words = logic.searchWords(sample);
		const ranges = logic.highlightRanges(sample, words);
		assert.deepEqual(
			ranges.map((range) => logic.normalize(sample.slice(range.start, range.end))),
			words,
			sample,
		);
	}
});

test('highlightRanges: ranges are sorted, never empty, never overlapping or touching, and never split a character', () => {
	const pieces = ['a', 'A', 'é', 'e\u0301', 'E\u0301\u0302', 'b', ' ', '  ', '😀', '\u{10400}', '가', 'İ', 'x', '+', '(', 'aa', 'ab', 'ba', '\u00a0'];
	const wordPool = ['a', 'b', 'e', 'ab', 'ba', 'aa', 'aaa', 'x', '+', '(', '😀', '\u{10428}', '\u1100', '\u1161', 'i', 'abab', 'é', 'x+'];
	const random = seeded(987);
	const pick = (list) => list[Math.floor(random() * list.length)];
	for (let n = 0; n < 3000; n += 1) {
		let input = '';
		for (let i = 0, count = 1 + Math.floor(random() * 12); i < count; i += 1) input += pick(pieces);
		const words = Array.from({ length: Math.floor(random() * 4) }, () => pick(wordPool));
		const ranges = logic.highlightRanges(input, words);
		const where = `${JSON.stringify(input)} ${JSON.stringify(words)} ${JSON.stringify(ranges)}`;
		ranges.forEach((range, i) => {
			assert.ok(Number.isInteger(range.start) && Number.isInteger(range.end), where);
			assert.ok(range.start >= 0 && range.end <= input.length && range.start < range.end, where);
			if (i > 0) assert.ok(ranges[i - 1].end < range.start, `sorted, apart: ${where}`);
			for (const edge of [range.start, range.end]) {
				const before = input.charCodeAt(edge - 1);
				const after = input.charCodeAt(edge);
				assert.ok(!(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff), `split pair: ${where}`);
			}
			assert.ok(!/^[\u0300-\u036f]/.test(input.slice(range.start)), `starts on a mark: ${where}`);
			assert.ok(!/^[\u0300-\u036f]/.test(input.slice(range.end)), `a mark left behind: ${where}`);
		});
		// Something is highlighted exactly when some word occurs in the text folded character by character.
		const folded = [...input].map((char) => char.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')).join('');
		assert.equal(ranges.length > 0, words.some((word) => folded.includes(word)), where);
	}
});

test('highlightRanges: never changes the words it is given', () => {
	const words = Object.freeze(['b', 'a', 'b']);
	assert.deepEqual(logic.highlightRanges('a b', words), [{ start: 0, end: 1 }, { start: 2, end: 3 }]);
	assert.deepEqual([...words], ['b', 'a', 'b']);
});

test('highlightRanges: a long post with many matches is handled quickly', { timeout: 10000 }, () => {
	const long = 'Café au lait, a long post. '.repeat(1000); // about 27,000 characters
	const started = performance.now();
	const ranges = logic.highlightRanges(long, ['cafe', 'long', 'a']);
	assert.ok(ranges.length > 3000);
	assert.ok(performance.now() - started < 2000);
	assert.deepEqual(logic.highlightRanges('a'.repeat(25000), ['a']), [{ start: 0, end: 25000 }]);
});

// ---- languageLabel -----------------------------------------------------------------------------------------------

test('languageLabel: the English name of a language code', () => {
	assert.equal(logic.languageLabel('en'), 'English');
	assert.equal(logic.languageLabel('pt'), 'Portuguese');
	assert.equal(logic.languageLabel('ar'), 'Arabic');
	assert.equal(logic.languageLabel('ja'), 'Japanese');
});

test('languageLabel: "und" is Undetermined, in any case', () => {
	assert.equal(logic.languageLabel('und'), 'Undetermined');
	assert.equal(logic.languageLabel('UND'), 'Undetermined');
});

test("languageLabel: X's pseudo-codes are named in plain words, in any case", () => {
	const names = { qme: 'Media only', qht: 'Hashtags only', qam: 'Mentions only', qct: 'Cashtags only', qst: 'Very short', zxx: 'No text' };
	for (const [code, name] of Object.entries(names)) {
		assert.equal(logic.languageLabel(code), name, code);
		assert.equal(logic.languageLabel(code.toUpperCase()), name, code.toUpperCase());
	}
	assert.equal(logic.languageLabel('und'), 'Undetermined');
});

test('languageLabel: a code Intl does not accept or know is shown as written', () => {
	assert.equal(logic.languageLabel('en_US'), 'en_US'); // not a valid language tag
	assert.equal(logic.languageLabel('zzzz'), 'zzzz'); // too long for a language
	assert.equal(logic.languageLabel('not a language'), 'not a language');
	assert.equal(logic.languageLabel('qaa'), 'qaa'); // valid but nameless: Intl gives the code back
	assert.equal(logic.languageLabel('12'), '12');
});

test('languageLabel: a value that is not a string gives an empty string, never throws', () => {
	for (const value of [undefined, null, 5, {}, []]) assert.equal(logic.languageLabel(value), '');
	assert.equal(logic.languageLabel(''), '');
});
