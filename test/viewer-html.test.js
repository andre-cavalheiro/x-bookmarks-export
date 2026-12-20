import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildViewerHtml, embedJson } from '../src/viewer-html.js';
import { makeExport } from '../test-helpers/synthetic-export.js';

const VIEWER_DIR = new URL('../viewer/', import.meta.url).pathname;
const DATA_OPEN = '<script type="application/json" id="embedded-export">';
const LS = '\u2028';
const PS = '\u2029';

const scratch = mkdtempSync(join(tmpdir(), 'viewer-html-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

let fixtureCount = 0;
/** A tiny viewer folder: { 'index.html': ..., 'app.js': ... }. Returns its path. */
function makeViewer(files) {
	const dir = join(scratch, `viewer-${fixtureCount++}`);
	mkdirSync(dir);
	for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
	return dir;
}

const page = (head, body = '') => `<!doctype html>\n<html>\n<head>\n${head}\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
const SMALL_EXPORT = JSON.stringify({ schemaVersion: 1, bookmarks: [{ id: '1', fullText: 'hello' }] });

/** The text of the embedded-data script, found the way an HTML parser would (up to the first "</script"). */
function embeddedText(html) {
	const start = html.indexOf(DATA_OPEN);
	assert.notEqual(start, -1, 'the data script is there');
	const from = start + DATA_OPEN.length;
	return html.slice(from, html.indexOf('</script', from));
}

/** Markup with the inside of every script and style block cut out, so only real tags are left to look at. */
const markupOnly = (html) => html.replace(/(<(script|style)\b[^>]*>)[\s\S]*?(<\/\2>)/gi, '$1$3');

// ---- embedJson ---------------------------------------------------------------------------------------------------

test('embedJson escapes the characters that could end or confuse a script block, and parses back to the same value', () => {
	const input = '{"t":"</script><!-- \u2028 x"}';
	const output = embedJson(input);

	assert.doesNotMatch(output, /<\/script/i);
	assert.doesNotMatch(output, /<!--/);
	assert.ok(!output.includes('<'), 'no "<" is left');
	assert.ok(!output.includes(LS), 'no raw U+2028 is left');
	assert.match(output, /\\u003c\/script>\\u003c!-- \\u2028 x/);
	assert.deepEqual(JSON.parse(output), JSON.parse(input));
	assert.equal(JSON.parse(output).t, '</script><!-- \u2028 x');
});

test('embedJson escapes U+2029 and every "<", wherever they sit in the file', () => {
	const value = {
		'<key>': ['<<a>>', `para${PS}graph`, { nested: `</SCRIPT >${LS}${PS}<!--` }],
		n: 1.5,
		ok: true,
		nothing: null,
	};
	const output = embedJson(JSON.stringify(value, null, 2));

	assert.ok(!output.includes('<'));
	assert.ok(!output.includes(LS) && !output.includes(PS));
	assert.deepEqual(JSON.parse(output), value);
});

test('embedJson leaves JSON that needs no escaping exactly as it was, spacing included', () => {
	const input = '{\n\t"a": [1, 2, {"b": "plain \\u003c already \\u2028 escaped \\\\ and \\" quote"}]\n}\n';
	assert.equal(embedJson(input), input);
});

test('embedJson keeps "$" patterns in the data as they are', () => {
	const value = { t: "$& $1 $$ $' $` <$&>" };
	assert.deepEqual(JSON.parse(embedJson(JSON.stringify(value))), value);
});

test('embedJson refuses text that is not valid JSON, and says so', () => {
	for (const bad of ['', 'not json', '{"a": 1,}', '{"a": "</script>"', '<html></html>', '\uFEFF{}']) {
		assert.throws(() => embedJson(bad), /not valid JSON/, JSON.stringify(bad));
	}
	for (const notText of [undefined, null, 5, {}, ['[]']]) {
		assert.throws(() => embedJson(notText), /text/i, String(notText));
	}
});

// ---- buildViewerHtml on the real viewer --------------------------------------------------------------------------

test('the real viewer folder becomes one page with nothing pointing at a file', () => {
	const exportText = JSON.stringify(makeExport({ count: 12 }));
	const html = buildViewerHtml({ viewerDir: VIEWER_DIR, exportText });

	assert.match(html, /^<!doctype html>/i);
	assert.doesNotMatch(html, /<script[^>]*\ssrc\s*=/i);
	assert.doesNotMatch(html, /<link[^>]*rel\s*=\s*["']?stylesheet/i);

	const refs = [...markupOnly(html).matchAll(/\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)];
	assert.ok(refs.length > 0, 'the data: icon link is still there');
	for (const ref of refs) {
		const value = ref[1] ?? ref[2] ?? ref[3];
		assert.ok(value.startsWith('data:'), `only data: addresses are left, found ${value}`);
	}
});

test('the stylesheet is inlined in a <style> block, whole', () => {
	const css = readFileSync(join(VIEWER_DIR, 'styles.css'), 'utf8');
	const firstRule = css.match(/^\s*(?:\/\*[\s\S]*?\*\/\s*)*([^{}]+\{[^{}]*\})/)?.[1];
	assert.ok(firstRule, 'found the first rule of styles.css');

	const html = buildViewerHtml({ viewerDir: VIEWER_DIR, exportText: SMALL_EXPORT });
	const blocks = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)];
	assert.equal(blocks.length, 1);
	assert.ok(blocks[0][1].includes(firstRule), 'the first rule is inside <style>');
	assert.equal(blocks[0][1], css);
});

test('the scripts are inlined in the order index.html lists them, after the data script', () => {
	const index = readFileSync(join(VIEWER_DIR, 'index.html'), 'utf8');
	const files = [...index.matchAll(/<script\s+src="([^"]+)"/g)].map((match) => match[1]);
	assert.ok(files.length >= 2, 'index.html lists scripts');
	assert.ok(files.indexOf('logic.js') !== -1 && files.indexOf('logic.js') < files.indexOf('app.js'));

	const html = buildViewerHtml({ viewerDir: VIEWER_DIR, exportText: SMALL_EXPORT });
	const dataAt = html.indexOf(DATA_OPEN);
	let previous = dataAt;
	assert.notEqual(dataAt, -1);
	for (const file of files) {
		const code = readFileSync(join(VIEWER_DIR, file), 'utf8');
		const at = html.indexOf(`<script>${code}</script>`);
		assert.notEqual(at, -1, `${file} is inlined as its own script`);
		assert.ok(at > previous, `${file} comes after the one before it`);
		previous = at;
	}
	assert.equal(html.indexOf(DATA_OPEN), html.lastIndexOf(DATA_OPEN), 'one data script only');
});

test('the data script holds the export, and parses back to exactly it', () => {
	const exported = makeExport({ count: 40, seed: 7 });
	const html = buildViewerHtml({ viewerDir: VIEWER_DIR, exportText: JSON.stringify(exported, null, 2) });

	assert.deepEqual(JSON.parse(embeddedText(html)), exported);
});

test('text that would break a page still comes back out exactly', () => {
	const hostile = [
		'</script><script>alert(1)</script>',
		'</SCRIPT >',
		'<!-- <script> still a comment? -->',
		`line${LS}separator and paragraph${PS}separator`,
		'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
		'<style></style> <img src=x onerror=alert(1)>',
		"$& $1 $$ $' $` ${not.a.template}",
		'\\u003c \\" \\\\',
	];
	const exported = makeExport({ count: 3 });
	exported.bookmarks = hostile.map((fullText, i) => ({ ...exported.bookmarks[i % 3], id: String(i), fullText }));
	const html = buildViewerHtml({ viewerDir: VIEWER_DIR, exportText: JSON.stringify(exported) });

	const embedded = embeddedText(html);
	assert.ok(!embedded.includes('<'));
	assert.ok(!embedded.includes(LS) && !embedded.includes(PS));
	assert.deepEqual(
		JSON.parse(embedded).bookmarks.map((bookmark) => bookmark.fullText),
		hostile,
	);
	// The data script ends where the parser will end it, and the first inlined script starts right after.
	assert.ok(html.slice(html.indexOf(DATA_OPEN)).split('</script>')[1].trimStart().startsWith('<script>'));
});

test('a 5,000-bookmark export makes a page under 40 MB, built in under 2 seconds', () => {
	const exportText = JSON.stringify(makeExport({ count: 5000, seed: 3 }));

	// Best of three, timing only the call, so a busy machine that stalls once does not fail the test.
	let fastest = Infinity;
	let html;
	for (let run = 0; run < 3; run++) {
		const started = performance.now();
		html = buildViewerHtml({ viewerDir: VIEWER_DIR, exportText });
		fastest = Math.min(fastest, performance.now() - started);
	}

	assert.ok(Buffer.byteLength(html) < 40 * 1024 * 1024, `${Buffer.byteLength(html)} bytes`);
	assert.ok(fastest < 2000, `${fastest.toFixed(0)} ms`);
	assert.equal(JSON.parse(embeddedText(html)).bookmarks.length, 5000);
});

// ---- buildViewerHtml on small folders ----------------------------------------------------------------------------

test('the rest of the page is left as it was', () => {
	const head =
		'\t<meta charset="utf-8">\n\t<title>T &amp; t</title>\n\t<meta name="x" content="a > b">\n\t<link rel="icon" href="data:,">\n\t<link rel="stylesheet" href="s.css">';
	const dir = makeViewer({
		'index.html': page(head, '\t<main id="app"><a href="#top">top</a></main>\n\t<script src="a.js"></script>'),
		's.css': 'body { margin: 0 }\n',
		'a.js': 'window.a = 1;\n',
	});
	const html = buildViewerHtml({ viewerDir: dir, exportText: SMALL_EXPORT });

	assert.ok(html.startsWith('<!doctype html>\n<html>\n<head>\n\t<meta charset="utf-8">\n\t<title>T &amp; t</title>\n'));
	assert.ok(html.includes('<meta name="x" content="a > b">'));
	assert.ok(html.includes('<link rel="icon" href="data:,">'));
	assert.ok(html.includes('<main id="app"><a href="#top">top</a></main>'));
	assert.ok(html.includes('<style>body { margin: 0 }\n</style>'));
	assert.ok(html.includes('<script>window.a = 1;\n</script>'));
	assert.ok(html.endsWith('</body>\n</html>\n'));
});

test('stylesheets and scripts can be written in other ways: any attribute order, single quotes, upper case', () => {
	const dir = makeViewer({
		'index.html': page(
			"<LINK href='one.css' rel=\"Stylesheet\" media=\"all\">\n<link rel=stylesheet href=two.css>",
			'<SCRIPT SRC=\'b.js\'></SCRIPT>\n<script defer src="sub/c.js">\n</script>',
		),
		'one.css': '.one{}',
		'two.css': '.two{}',
		'b.js': 'globalThis.order = ["b"];',
	});
	mkdirSync(join(dir, 'sub'));
	writeFileSync(join(dir, 'sub', 'c.js'), 'globalThis.order.push("c");');
	const html = buildViewerHtml({ viewerDir: dir, exportText: SMALL_EXPORT });

	assert.ok(html.indexOf('<style>.one{}</style>') < html.indexOf('<style>.two{}</style>'));
	assert.ok(html.indexOf(DATA_OPEN) < html.indexOf('globalThis.order = ["b"];'));
	assert.ok(html.indexOf('globalThis.order = ["b"];') < html.indexOf('globalThis.order.push("c");'));
	assert.doesNotMatch(html, /\ssrc\s*=|\shref\s*=\s*["']?[a-z]/i);
});

test('file text goes in as it is: "$" patterns are not interpreted', () => {
	const code = "var a = '$&', b = '$1', c = \"$`\", d = '$\\'', e = '$$';\n";
	const css = ".a::after { content: '$&$1$$'; }\n";
	const dir = makeViewer({
		'index.html': page('<link rel="stylesheet" href="s.css">', '<script src="a.js"></script>'),
		's.css': css,
		'a.js': code,
	});
	const html = buildViewerHtml({ viewerDir: dir, exportText: JSON.stringify({ t: "$& $1 $' $`" }) });

	assert.ok(html.includes(`<style>${css}</style>`));
	assert.ok(html.includes(`<script>${code}</script>`));
	assert.deepEqual(JSON.parse(embeddedText(html)), { t: "$& $1 $' $`" });
});

test('markup that only looks like a link or script is not touched: HTML comments, and text inside inlined files', () => {
	const dir = makeViewer({
		'index.html': page(
			'<!-- <link rel="stylesheet" href="gone.css"> -->\n<link rel="stylesheet" href="s.css">',
			'<!-- <script src="gone.js"></script> -->\n<script src="a.js"></script>',
		),
		's.css': '/* <script src="x.js"></script> */ .a { }',
		'a.js': 'var html = \'<link rel="stylesheet" href="y.css">\' + \'<script src="z.js"></scr\' + \'ipt>\';',
	});
	const html = buildViewerHtml({ viewerDir: dir, exportText: SMALL_EXPORT });

	assert.ok(html.includes('<!-- <link rel="stylesheet" href="gone.css"> -->'));
	assert.ok(html.includes('<!-- <script src="gone.js"></script> -->'));
	assert.ok(html.includes('/* <script src="x.js"></script> */ .a { }'));
	assert.ok(html.includes('<link rel="stylesheet" href="y.css">\' + \'<script src="z.js">'));
});

test('a missing file stops the build, and the error names the file', () => {
	const noScript = makeViewer({
		'index.html': page('<link rel="stylesheet" href="s.css">', '<script src="a.js"></script><script src="missing.js"></script>'),
		's.css': '.a{}',
		'a.js': 'var a;',
	});
	assert.throws(() => buildViewerHtml({ viewerDir: noScript, exportText: SMALL_EXPORT }), /missing\.js/);

	const noStyle = makeViewer({
		'index.html': page('<link rel="stylesheet" href="nostyle.css">', '<script src="a.js"></script>'),
		'a.js': 'var a;',
	});
	assert.throws(() => buildViewerHtml({ viewerDir: noStyle, exportText: SMALL_EXPORT }), /nostyle\.css/);

	const noIndex = join(scratch, 'empty-folder');
	mkdirSync(noIndex);
	assert.throws(() => buildViewerHtml({ viewerDir: noIndex, exportText: SMALL_EXPORT }), /index\.html/);

	assert.throws(() => buildViewerHtml({ viewerDir: join(scratch, 'no-such-folder'), exportText: SMALL_EXPORT }), /index\.html/);
});

test('a script file that could end or confuse its block stops the build, and the error names the file', () => {
	for (const [label, code, mention] of [
		['</script', 'var s = "</script>";', /<\/script/],
		['</SCRIPT in capitals', 'var s = "</SCRIPT >";', /<\/script/i],
		['a split-up </Script', 'var s = "x</Script\n";', /<\/script/i],
		['<!--', 'var s = "<!--";', /<!--/],
		['<!-- in a comment', '// <!-- old browsers\nvar a;', /<!--/],
	]) {
		const dir = makeViewer({
			'index.html': page('', '<script src="ok.js"></script><script src="bad-script.js"></script>'),
			'ok.js': 'var ok;',
			'bad-script.js': code,
		});
		assert.throws(
			() => buildViewerHtml({ viewerDir: dir, exportText: SMALL_EXPORT }),
			(error) => {
				assert.ok(error instanceof Error);
				assert.match(error.message, /bad-script\.js/, label);
				assert.match(error.message, mention, label);
				return true;
			},
			label,
		);
	}
});

test('a stylesheet that could end its <style> block stops the build, and the error names the file', () => {
	for (const css of ['a::after { content: "</style>"; }', '/* </STYLE */ a {}']) {
		const dir = makeViewer({
			'index.html': page('<link rel="stylesheet" href="bad-style.css">', '<script src="a.js"></script>'),
			'bad-style.css': css,
			'a.js': 'var a;',
		});
		assert.throws(
			() => buildViewerHtml({ viewerDir: dir, exportText: SMALL_EXPORT }),
			(error) => {
				assert.match(error.message, /bad-style\.css/);
				assert.match(error.message, /<\/style/i);
				return true;
			},
			css,
		);
	}
});

test('"<!--" in a stylesheet is harmless and allowed; "</script" in a stylesheet is harmless too', () => {
	const dir = makeViewer({
		'index.html': page('<link rel="stylesheet" href="s.css">', '<script src="a.js"></script>'),
		's.css': '/* <!-- </script> --> */ a {}',
		'a.js': 'var a;',
	});
	const html = buildViewerHtml({ viewerDir: dir, exportText: SMALL_EXPORT });
	assert.ok(html.includes('<style>/* <!-- </script> --> */ a {}</style>'));
});

test('a page with no script to inline is an error, since the data would have nothing to read it', () => {
	const dir = makeViewer({ 'index.html': page('<title>t</title>', '<p>hi</p>') });
	assert.throws(() => buildViewerHtml({ viewerDir: dir, exportText: SMALL_EXPORT }), /script/i);
});

test('an export that is not valid JSON stops the build', () => {
	assert.throws(() => buildViewerHtml({ viewerDir: VIEWER_DIR, exportText: '{"bookmarks": [' }), /not valid JSON/);
	assert.throws(() => buildViewerHtml({ viewerDir: VIEWER_DIR, exportText: undefined }), /text/i);
});
