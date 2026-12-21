// Browser check for viewer/: serves the page, drives one Chromium through it with synthetic exports and prints one
// line per check. Run with `node scripts/check-viewer.mjs` (add a word to run only the checks whose name contains it;
// a word that matches no check is an error); exits non-zero if any check fails. Not part of `npm test`
// (it needs a browser). Playwright is not a dependency of this project: it must be installed where Node can find it (see the
// maintainer note in the README).
// The helpers are in scripts/viewer-check/: browser.mjs (server, Chromium, network rule), fixtures.mjs (the synthetic files),
// expectations.mjs (what the page should show, worked out in Node), ui.mjs and storage.mjs (driving and reading the page),
// measure.mjs (contrast, focus rings, target sizes and overflow, worked out in the page), timing.mjs (how long the page takes
// for a change, worked out in the page). A check may call note(text) to print what it measured under its result line.
// The checks themselves are in scripts/viewer-check/checks-*.mjs by topic, each registered here in order.
// check(name, run, options): by default a check opens viewer/index.html from the static server (via: 'http'); { via: 'file' }
// opens it over file://; { open: 'name' } opens instead the one-file page that writeFiles made under that name in `files`, over
// file:// (a page with the viewer and an export inside), and that page may request nothing but itself; { fakeCdn: true } (or
// { fakeCdn: { fail } }) answers X's media hosts with the fake server in browser.mjs, and the check gets `served`, `refused` and `cdn`.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { VIEWER_DIR, CHECK_TIMEOUT_MS, startServer, preparePage, networkProblems, withTimeout, chromium } from './viewer-check/browser.mjs';
import { writeFiles } from './viewer-check/fixtures.mjs';
import { loadChecks } from './viewer-check/checks-load.mjs';
import { filterChecks } from './viewer-check/checks-filters.mjs';
import { groupingChecks } from './viewer-check/checks-grouping.mjs';
import { keepChecks } from './viewer-check/checks-keep.mjs';
import { phoneChecks } from './viewer-check/checks-phone.mjs';
import { accessChecks } from './viewer-check/checks-access.mjs';
import { clampChecks } from './viewer-check/checks-clamp.mjs';
import { scaleChecks } from './viewer-check/checks-scale.mjs';
import { untrustedChecks } from './viewer-check/checks-untrusted.mjs';
import { embeddedChecks } from './viewer-check/checks-embedded.mjs';
import { themeChecks } from './viewer-check/checks-themes.mjs';
import { cardChecks } from './viewer-check/checks-cards.mjs';
import { mediaChecks } from './viewer-check/checks-media.mjs';

// ---- check runner -------------------------------------------------------------------------------------------------

const checks = [];
function check(name, run, { via = 'http', open = null, fakeCdn = false } = {}) {
	checks.push({ name, run, via, open, fakeCdn });
}

// ---- checks -------------------------------------------------------------------------------------------------------

loadChecks(check);
filterChecks(check);
groupingChecks(check);
keepChecks(check);
phoneChecks(check);
accessChecks(check);
clampChecks(check);
scaleChecks(check);
untrustedChecks(check);
embeddedChecks(check);
themeChecks(check);
cardChecks(check);
mediaChecks(check);

// ---- main ---------------------------------------------------------------------------------------------------------

const wanted = process.argv[2]?.toLowerCase();
const selected = wanted ? checks.filter(({ name }) => name.toLowerCase().includes(wanted)) : checks;
if (selected.length === 0) {
	console.error(`No check has "${process.argv[2]}" in its name, so nothing was run. Run without a name to run every check.`);
	process.exit(1);
}
const server = await startServer();
const origin = `http://127.0.0.1:${server.address().port}`;
const fileBase = pathToFileURL(VIEWER_DIR).href;
let tempDir;
let browser;
let failed = 0;

try {
	tempDir = mkdtempSync(join(tmpdir(), 'viewer-check-'));
	browser = await chromium.launch();
	const files = writeFiles(tempDir);
	for (const { name, run, via, open, fakeCdn } of selected) {
		const prepared = await preparePage(browser, origin, { fakeCdn });
		const { context, page, problems, blocked, ownRequests, served, refused, cdn } = prepared;
		let error = null;
		const openedFile = open === null ? null : pathToFileURL(files[open]).href; // a whole page, not viewer/index.html
		const notes = []; // what a check measured, printed under its result line
		const note = (line) => notes.push(line);
		try {
			await withTimeout(
				(async () => {
					await page.goto(openedFile ?? (via === 'file' ? fileBase + 'index.html' : origin + '/'));
					await run({ page, files, blocked, ownRequests, origin, problems, note, served, refused, cdn });
				})(),
				CHECK_TIMEOUT_MS,
			);
		} catch (caught) {
			error = caught;
		}
		const found = [...problems, ...networkProblems(blocked, ownRequests, origin, fileBase, openedFile, Boolean(fakeCdn))];
		await context.close();
		if (error || found.length > 0) {
			failed += 1;
			console.log(`FAIL ${name}: ${[error?.message.split('\n')[0], ...found].filter(Boolean).join('; ')}`);
		} else {
			console.log(`PASS ${name}`);
		}
		for (const line of notes) console.log(`     measured: ${line}`);
	}
} finally {
	await browser?.close();
	server.close();
	if (tempDir) rmSync(tempDir, { recursive: true, force: true });
}

console.log(`\n${selected.length - failed} of ${selected.length} checks passed`);
process.exitCode = failed > 0 ? 1 : 0;
