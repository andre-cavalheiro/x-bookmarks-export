// The command-line front end. Everything environment-specific (stdout, key prompt, Rettiwt itself) is passed in,
// so tests can drive it without a terminal or a network.

import { parseArgs } from 'node:util';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toApiKey } from './credentials.js';
import { exportBookmarks } from './exporter.js';
import { buildViewerHtml } from './viewer-html.js';

// The viewer that ships with this package, which is what gets written into the one-click page unless a caller says
// otherwise (tests do).
const PACKAGE_VIEWER_DIR = fileURLToPath(new URL('../viewer/', import.meta.url));

const HELP = `x-bookmarks-export - save all your X (Twitter) bookmarks, with folders, to one JSON file.

Usage:
  x-bookmarks-export [options]

Your login:
  Set the API_KEY environment variable, or just run the command and paste the key when asked.
  The key can be the one from the Rettiwt Auth Helper extension, or your x.com cookies
  ("auth_token=...; ct0=...; twid=..."). It is only used to talk to x.com and is never saved.

Options:
  --out <file>         Where to write the export        (default: bookmarks.json)
  --open               Open the page for browsing your bookmarks in your browser once it is saved
  --page-size <1-100>  Bookmarks to ask X for at a time (default: 100)
  --delay <ms>         Pause between requests           (default: 1500)
  --version            Print the version
  --help               Show this help

Next to the JSON file the export also saves one page for browsing your bookmarks: bookmarks.html for the default
--out (for any other --out, its .json ending becomes .html). Double-click it to open it. Your bookmarks are inside the
file itself, so there is nothing to upload or install. Add --open to have it opened for you.

If the export cannot be finished (for example X is rate-limiting you), what was fetched is saved to
<file>.partial.json, with a browsing page <file>.partial.html. They are NOT a complete export. Wait a few minutes and
run it again.
`;

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function describeError(error) {
	const message = String(error?.message ?? error);
	const status = error?.status;
	return status && !message.includes(String(status)) ? `${message} (HTTP ${status})` : message;
}

/** "bookmarks.json" -> "bookmarks.partial.json" */
const partialPath = (path) => `${path.replace(/\.json$/i, '')}.partial.json`;

/** "bookmarks.json" -> "bookmarks.html" ("bookmarks" -> "bookmarks.html" too) */
const pagePath = (path) => `${path.replace(/\.json$/i, '')}.html`;

/** "bookmarks.json" -> "bookmarks.partial.html" */
const partialPagePath = (path) => `${path.replace(/\.json$/i, '')}.partial.html`;

async function writeText(path, text) {
	await mkdir(dirname(path), { recursive: true });
	// Write beside the target and rename, so a crash never leaves half a file under the real name.
	const temporary = `${path}.tmp`;
	try {
		await writeFile(temporary, text, 'utf8');
		await rename(temporary, path);
	} catch (error) {
		await rm(temporary, { force: true }).catch(() => {});
		throw error;
	}
}

function parseWholeNumber(value, { name, min, max }) {
	const number = Number(value);
	if (!/^\d+$/.test(String(value)) || number < min || number > max) {
		throw new Error(`--${name} must be a whole number between ${min} and ${max}.`);
	}
	return number;
}

/**
 * @param {object} deps
 * @param {string[]} deps.argv
 * @param {Record<string, string | undefined>} deps.env
 * @param {() => Promise<string>} [deps.getKey]  Asks the person for a key, if there is a way to do so.
 * @param {{ write(text: string): void }} deps.stdout
 * @param {{ write(text: string): void }} deps.stderr
 * @param {(apiKey: string) => object} deps.createRettiwt
 * @param {{ tool: string, rettiwt: string }} deps.versions
 * @param {object} [deps.exportOptions]  Overrides for the exporter (used by tests to avoid real waiting).
 * @param {string} [deps.viewerDir]  The folder with the viewer's files; defaults to the viewer shipped in this package.
 * @param {(path: string) => Promise<void>} [deps.openBrowser]  Opens a file in the browser, for --open. Without one,
 *   --open behaves as if opening had failed: it prints the path and asks the person to open it. Nothing is ever launched
 *   unless the caller passes this in.
 * @returns {Promise<number>} The process exit code.
 */
export async function run({
	argv,
	env,
	getKey,
	stdout,
	stderr,
	createRettiwt,
	versions,
	exportOptions = {},
	viewerDir = PACKAGE_VIEWER_DIR,
	openBrowser,
}) {
	const log = (text = '') => stdout.write(`${text}\n`);
	const fail = (text) => stderr.write(`${text}\n`);

	let options;
	try {
		({ values: options } = parseArgs({
			args: argv,
			strict: true,
			options: {
				out: { type: 'string', default: 'bookmarks.json' },
				open: { type: 'boolean', default: false },
				'page-size': { type: 'string', default: '100' },
				delay: { type: 'string', default: '1500' },
				help: { type: 'boolean', default: false },
				version: { type: 'boolean', default: false },
			},
		}));
	} catch (error) {
		fail(`${error.message}\nRun with --help to see the options.`);
		return 2;
	}

	if (options.help) {
		log(HELP);
		return 0;
	}
	if (options.version) {
		log(versions.tool);
		return 0;
	}

	let pageSize;
	let pageDelayMs;
	try {
		pageSize = parseWholeNumber(options['page-size'], { name: 'page-size', min: 1, max: 100 });
		pageDelayMs = parseWholeNumber(options.delay, { name: 'delay', min: 0, max: 600_000 });
	} catch (error) {
		fail(error.message);
		return 2;
	}

	// 1. Get the login.
	let apiKey;
	try {
		const pasted = env.API_KEY ?? (getKey ? await getKey() : undefined);
		if (pasted === undefined) {
			fail('No login key given. Set the API_KEY environment variable, or run this in a terminal and paste it when asked.\nRun with --help for details.');
			return 2;
		}
		apiKey = toApiKey(pasted);
	} catch (error) {
		fail(error.message);
		return 2;
	}

	const rettiwt = createRettiwt(apiKey);

	// 2. Check the login works before spending time on the export.
	try {
		const me = await rettiwt.user.details();
		log(me?.userName ? `Logged in as @${me.userName}.` : 'Logged in.');
	} catch (error) {
		if (error?.status === 401 || error?.status === 403) {
			fail(
				`X rejected the login (${describeError(error)}).\n` +
					'The key has probably expired or been logged out. Get a new key (see the README) and try again.',
			);
			return 1;
		}
		log(`Warning: could not check the login (${describeError(error)}). Trying anyway.`);
	}

	// 3. Export.
	log('Fetching your bookmarks. This can take a few minutes if you have a lot of them.');
	const result = await exportBookmarks({
		user: rettiwt.user,
		pageSize,
		pageDelayMs,
		toolVersion: versions.tool,
		rettiwtVersion: versions.rettiwt,
		onProgress: ({ label, totalItems, pageNumber }) => log(`  ${label}: ${totalItems} so far (page ${pageNumber})`),
		onRetry: ({ label, attempt, delayMs, error }) =>
			log(`  ${label}: ${describeError(error)}. Waiting ${Math.round(delayMs / 1000)}s, then retrying (retry ${attempt})...`),
		...exportOptions,
	});

	// 4. Save. The JSON is the real output; the page is a convenience, so failing to write it is only a warning.
	const summary = `${plural(result.bookmarks.length, 'bookmark')} and ${plural(result.folders.length, 'folder')}`;
	const exportText = `${JSON.stringify(result, null, 2)}\n`; // the one text both the file and the page are made from

	/** Writes the page for `path`; returns its absolute path, or null (after saying why) if it could not be written. */
	const writePage = async (path, jsonPath) => {
		const absolute = resolve(path);
		try {
			await writeText(path, buildViewerHtml({ viewerDir, exportText }));
			return absolute;
		} catch (error) {
			log(`Warning: could not write the page ${absolute} (${describeError(error)}). Your bookmarks are still saved in ${jsonPath}.`);
			return null;
		}
	};

	/** For --open: the browser is a nicety, so when it cannot be started the person is told where the page is instead. */
	const openPage = async (absolute) => {
		try {
			if (!openBrowser) throw new Error('this program has no way to start a browser');
			await openBrowser(absolute);
		} catch (error) {
			log(`Could not open your browser (${describeError(error)}). Please open it yourself: ${absolute}`);
		}
	};

	if (result.complete) {
		await writeText(options.out, exportText);
		log(`Saved ${summary} to ${options.out}.`);
		const page = await writePage(pagePath(options.out), options.out);
		if (page) log(`Open your bookmarks: ${page}`);
		if (page && options.open) await openPage(page);
		return 0;
	}

	const partial = partialPath(options.out);
	await writeText(partial, exportText);
	const page = await writePage(partialPagePath(options.out), partial);
	fail(
		`The export did not finish:\n${result.errors.map((e) => `  - ${e.stage}: ${e.message}${e.status ? ` (HTTP ${e.status})` : ''}`).join('\n')}\n` +
			`Saved what was fetched (${summary}) to ${partial}. That is a PARTIAL export, not safe to import as everything.\n` +
			(page ? `The preview page ${page} is partial too: it shows only what was fetched, not everything.\n` : '') +
			(result.errors.some((e) => e.status === 400)
				? 'X said the request was bad. Try asking for fewer bookmarks at a time: add --page-size 20\n'
				: '') +
			'Wait a few minutes and run the command again.',
	);
	if (page && options.open) await openPage(page);
	return 1;
}
