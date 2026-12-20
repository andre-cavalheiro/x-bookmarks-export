// Builds the one-file viewer: viewer/index.html with its stylesheet and scripts written into the page, and an
// export's JSON text embedded in it, so the page opens with a double-click and needs no server and no file picker.
//
// The viewer is plain classic scripts, so inlining is only text work: each <link rel="stylesheet" href="F"> becomes
// a <style> block, each <script src="F"></script> becomes an inline script, in the order the page lists them. The
// data goes in a <script type="application/json" id="embedded-export"> just before the first of them.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DATA_SCRIPT_OPEN = '<script type="application/json" id="embedded-export">';

// Everything in index.html that matters, found in ONE pass over the original text: a comment (kept, so markup inside
// it is not mistaken for a real tag), a <link>, or an empty <script ...></script>. One pass also means text that comes
// from an inlined file is never scanned again for tags.
const PAGE_PARTS = /<!--[\s\S]*?-->|<link(?=[\s/>])[^>]*>|<script(?=[\s/>])[^>]*>\s*<\/script\s*>/gi;

// What may not appear in the data. In valid JSON a "<", U+2028 and U+2029 can only sit inside a string, where the
// \u escapes mean the same character, so replacing them changes how the text is written, never what it says.
const ESCAPES = { '<': '\\u003c', '\u2028': '\\u2028', '\u2029': '\\u2029' };

/**
 * Makes JSON text safe to put inside a <script> element: no "<" (so no "</script" or "<!--"), and no raw U+2028 or
 * U+2029. JSON.parse of the result gives exactly the value JSON.parse of the input gives.
 * @param {string} text An export, as JSON text.
 * @returns {string}
 */
export function embedJson(text) {
	if (typeof text !== 'string') throw new TypeError(`The export must be given as text (JSON), not ${text === null ? 'null' : typeof text}.`);
	try {
		JSON.parse(text);
	} catch (error) {
		throw new Error(`The export is not valid JSON, so it was not embedded: ${error.message}`, { cause: error });
	}
	return text.replace(/[<\u2028\u2029]/g, (character) => ESCAPES[character]);
}

/**
 * @param {string} viewerDir The viewer folder: index.html and the files it refers to.
 * @param {string} exportText An export, as JSON text.
 * @returns {string} The whole page, with nothing in it that points at a file.
 */
export function buildViewerHtml({ viewerDir, exportText }) {
	const data = embedJson(exportText);
	const index = readText(join(viewerDir, 'index.html'), 'index.html');

	let dataPlaced = false;
	const page = index.replace(PAGE_PARTS, (part) => {
		if (part.startsWith('<!--')) return part;

		if (/^<link/i.test(part)) {
			const href = attribute(part, 'href');
			const isStylesheet = (attribute(part, 'rel') ?? '').toLowerCase().split(/\s+/).includes('stylesheet');
			if (!href || !isStylesheet) return part; // the data: icon, for one
			const css = readText(join(viewerDir, href), href);
			if (/<\/style/i.test(css)) throw new Error(`${href} contains "</style", which would end its inline <style> block early.`);
			return `<style>${css}</style>`;
		}

		const src = attribute(part, 'src');
		if (!src) return part;
		const code = readText(join(viewerDir, src), src);
		if (/<\/script/i.test(code)) throw new Error(`${src} contains "</script", which would end its inline <script> block early.`);
		if (code.includes('<!--')) throw new Error(`${src} contains "<!--", which can stop its inline <script> block from ending where it should.`);
		const script = `<script>${code}</script>`;
		if (dataPlaced) return script;
		dataPlaced = true;
		return `${DATA_SCRIPT_OPEN}${data}</script>\n${script}`;
	});

	if (!dataPlaced) throw new Error('index.html has no <script src="..."></script> to inline, so there is nothing to read the embedded export.');
	return page;
}

/** The value of an attribute in one start tag ("a", 'a' or a bare word), or null if it has none. */
function attribute(tag, name) {
	const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
	return match === null ? null : (match[1] ?? match[2] ?? match[3]);
}

/** A file's text, or an error that names the file instead of a bare ENOENT. */
function readText(path, name) {
	try {
		return readFileSync(path, 'utf8');
	} catch (error) {
		throw new Error(`Could not read ${name} for the viewer page (${path}): ${error.code ?? error.message}`, { cause: error });
	}
}
