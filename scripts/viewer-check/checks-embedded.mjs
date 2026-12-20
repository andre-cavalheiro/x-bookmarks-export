// Checks for a viewer page with the export inside it (src/viewer-html.js: the bookmarks.html the tool writes). Each is opened over
// file:// with { open: <page> }, so the page is a single file that asks for nothing else. Every name here contains "embedded", so
// `node scripts/check-viewer.mjs embedded` runs exactly these.
import { SMALL_DATA, HOSTILE_TEXT, HOSTILE_SECOND_TEXT, HOSTILE_FOLDER, PARTIAL_MESSAGE } from './fixtures.mjs';
import { assert, number, expectedFor, filtersWith } from './expectations.mjs';
import { ROWS, rowCount, visible, text, chooseFile, waitForRows, optionRows } from './ui.mjs';

const SMALL_ROWS = SMALL_DATA.items.length;
const PARTIAL_ROWS = 40;

// The page is in the state "the embedded data is showing": no chooser, the viewer with `count` rows. If it is not, says what the page shows instead.
async function assertShowing(page, count) {
	try {
		await page.waitForFunction((n) => document.querySelectorAll('#list .bookmark').length === n, count, { timeout: 3000 });
	} catch {
		const now = await page.evaluate(() => ({
			rows: document.querySelectorAll('#list .bookmark').length,
			chooser: !document.getElementById('chooser').hidden,
			message: document.getElementById('load-message').textContent,
		}));
		throw new Error(`the embedded data is not shown: ${now.rows} rows, the chooser is ${now.chooser ? 'showing' : 'hidden'}${now.message ? ` with the message "${now.message}"` : ''}`);
	}
	assert(!(await visible(page, '#chooser')) && (await visible(page, '#viewer')), 'the chooser is showing next to (or instead of) the viewer');
}

// The chooser is showing, empty of any file.
async function assertChooser(page, what) {
	assert((await visible(page, '#chooser')) && (await visible(page, '#drop-zone')), `${what}: the chooser is not showing`);
	assert(!(await visible(page, '#viewer')) && (await rowCount(page)) === 0, `${what}: the viewer or rows are still on the page`);
	assert(await page.locator('#choose-file').isEnabled(), `${what}: "Choose file" is not usable`);
}

// The message the chooser shows once the embedded data is refused; says what the page shows instead if there is none.
async function refusalMessage(page) {
	try {
		await page.locator('#load-message').waitFor({ state: 'visible', timeout: 3000 });
	} catch {
		const now = await page.evaluate(() => ({ rows: document.querySelectorAll('#list .bookmark').length, chooser: !document.getElementById('chooser').hidden }));
		throw new Error(`no message was shown for the unusable embedded data (${now.rows} rows, the chooser is ${now.chooser ? 'showing' : 'hidden'})`);
	}
	return text(page, '#load-message');
}

const headerSays = async (page) => /embedded/i.test(await text(page, '#viewer-header'));

export function embeddedChecks(check) {
	check(
		'embedded: the data shows at once, with no chooser',
		async ({ page }) => {
			// Looked at as soon as the page has loaded: no click, no choosing, nothing to wait for.
			const now = await page.evaluate(() => ({ chooserHidden: document.getElementById('chooser').hidden, viewerHidden: document.getElementById('viewer').hidden, rows: document.querySelectorAll('#list .bookmark').length }));
			assert(now.chooserHidden && !now.viewerHidden && now.rows === SMALL_ROWS, `just after loading: chooser hidden ${now.chooserHidden}, viewer hidden ${now.viewerHidden}, ${now.rows} rows (expected ${SMALL_ROWS})`);
			await assertShowing(page, SMALL_ROWS);
			assert(!(await visible(page, '#drop-zone')) && !(await visible(page, '#load-message')), 'the drop zone or a message is showing');
			const summary = await text(page, '#summary');
			const expected = `${number(SMALL_ROWS)} bookmarks · ${number(SMALL_DATA.folders.length)} ${SMALL_DATA.folders.length === 1 ? 'folder' : 'folders'} · exported 20 Dec 2026`;
			assert(summary === expected, `summary reads "${summary}", expected "${expected}"`);
			assert(!(await visible(page, '#partial-banner')), 'the partial banner is showing for a complete export');
			assert(!(await visible(page, '#example-label')), 'the data is labelled as example data');
			const ids = await page.$$eval(ROWS, (nodes) => nodes.map((node) => node.dataset.id));
			assert(JSON.stringify(ids) === JSON.stringify(expectedFor(filtersWith(), SMALL_DATA).ids), 'the rows are not the embedded bookmarks, in the order of the file');
		},
		{ open: 'embedded' },
	);

	check(
		'embedded: the header says the file is embedded',
		async ({ page }) => {
			await assertShowing(page, SMALL_ROWS);
			const label = page.locator('#embedded-label');
			assert(await label.isVisible(), 'no visible label that says the file is embedded');
			assert(/embedded/i.test(await label.textContent()), `the label reads "${await label.textContent()}"`);
			assert(await headerSays(page), `the header reads "${await text(page, '#viewer-header')}"`);
			assert(!(await visible(page, '#example-label')), 'the embedded file is labelled as example data');
		},
		{ open: 'embedded' },
	);

	check(
		'embedded: the keep-in-this-browser control is hidden',
		async ({ page }) => {
			await assertShowing(page, SMALL_ROWS);
			assert(!(await visible(page, '#keep')) && !(await visible(page, '#keep-file')), 'the keep control is showing for an embedded file');
			assert((await page.locator('#keep').getAttribute('hidden')) !== null, 'the keep control is not hidden by the hidden attribute');
		},
		{ open: 'embedded' },
	);

	check(
		'embedded: "Open another file" shows the chooser',
		async ({ page }) => {
			await assertShowing(page, SMALL_ROWS);
			await page.click('#open-another');
			await assertChooser(page, 'after "Open another file"');
			assert(!(await visible(page, '#load-message')), 'a message is showing');
			assert(await page.locator('#choose-file').evaluate((node) => node === document.activeElement), 'focus did not go to "Choose file"');
		},
		{ open: 'embedded' },
	);

	check(
		'embedded: opening another file clears the embedded state, and the keep control follows the usual rules for it',
		async ({ page, files }) => {
			await assertShowing(page, SMALL_ROWS);
			await page.click('#open-another');
			await chooseFile(page, files.big);
			await waitForRows(page, 100);
			assert(!(await headerSays(page)) && !(await visible(page, '#embedded-label')), `the header of a chosen file still says embedded: "${await text(page, '#viewer-header')}"`);
			assert(await visible(page, '#keep'), 'the keep control is hidden for a file the user chose');
			assert((await text(page, '#summary')).startsWith('1,000 bookmarks'), `summary reads "${await text(page, '#summary')}"`);
			// and the example, which has its own rules: labelled, nothing to keep
			await page.click('#open-another');
			await page.click('#example');
			await page.locator(ROWS).first().waitFor();
			assert(!(await headerSays(page)) && (await visible(page, '#example-label')), 'the example is labelled wrongly');
			assert(!(await visible(page, '#keep')), 'the keep control is showing for the example');
			// and back to a chosen file: still not embedded
			await page.click('#open-another');
			await chooseFile(page, files.small);
			await waitForRows(page, SMALL_ROWS);
			assert(!(await headerSays(page)) && (await visible(page, '#keep')), 'a file chosen after the example is treated as embedded');
		},
		{ open: 'embedded' },
	);

	check(
		'embedded: a file kept in this browser does not replace the embedded one, and the chooser still offers it',
		async ({ page, files, note }) => {
			await assertShowing(page, SMALL_ROWS);
			await page.click('#open-another');
			await chooseFile(page, files.big);
			await waitForRows(page, 100);
			await page.click('#keep-file');
			await page.waitForFunction((saved) => document.getElementById('keep-status').textContent.trim() === saved || !document.getElementById('keep-file').checked, 'Saved in this browser.', { timeout: 5000 });
			const kept = await page.locator('#keep-file').isChecked();
			note(kept ? 'the file was kept (file:// storage works here)' : 'the browser would not keep the file here, so only the first half of this check ran');
			await page.reload(); // the page again: its own data, not the kept file
			await assertShowing(page, SMALL_ROWS);
			assert((await text(page, '#summary')).startsWith(`${number(SMALL_ROWS)} bookmarks`), `after a reload the page shows "${await text(page, '#summary')}"`);
			await page.click('#open-another');
			if (kept) await page.locator('#saved-file').waitFor({ state: 'visible', timeout: 5000 });
			await assertChooser(page, 'after "Open another file" with a file kept');
		},
		{ open: 'embedded' },
	);

	check(
		'embedded: a partial embedded export shows the partial banner',
		async ({ page }) => {
			await assertShowing(page, PARTIAL_ROWS);
			const banner = page.locator('#partial-banner');
			assert(await banner.isVisible(), 'no partial banner');
			const said = await banner.textContent();
			assert(said.includes('This is a partial export. X cut it short, so some bookmarks are missing.') && said.includes(PARTIAL_MESSAGE), `banner reads "${said}"`);
			assert(await headerSays(page), 'the header does not say the partial file is embedded');
		},
		{ open: 'embeddedPartial' },
	);

	check(
		'embedded: hostile text in the data stays text: the page loads and shows exactly that text, runs nothing',
		async ({ page }) => {
			await assertShowing(page, 3);
			const row = (id) => page.locator(`#list .bookmark[data-id="${id}"] .post-text`).first();
			const first = await row('h1').textContent();
			assert(first === HOSTILE_TEXT, `the first post reads ${JSON.stringify(first)}, expected ${JSON.stringify(HOSTILE_TEXT)}`);
			const second = await row('h2').textContent();
			assert(second === HOSTILE_SECOND_TEXT, `the second post reads ${JSON.stringify(second)}, expected ${JSON.stringify(HOSTILE_SECOND_TEXT)}`);
			assert((await row('h3').textContent()) === 'An ordinary post after the hostile ones.', 'the post after the hostile ones is damaged');
			const folders = (await optionRows(page, 'folder')).map((option) => option.label);
			assert(folders.includes(HOSTILE_FOLDER), `the folder list shows ${JSON.stringify(folders)}, expected it to hold ${JSON.stringify(HOSTILE_FOLDER)}`);
			// the data survived the HTML parser whole, and no element was made from it
			const dom = await page.evaluate(() => ({
				data: JSON.parse(document.getElementById('embedded-export').textContent).bookmarks[0].fullText,
				dataScripts: document.querySelectorAll('script[type="application/json"]').length,
				onerror: document.querySelectorAll('[onerror]').length,
				imgs: document.querySelectorAll('img[src="x"], img[onerror]').length,
				newTags: document.querySelectorAll('#list b, #list i, #list script, #list img[src="x"], #viewer script').length,
				title: document.title,
			}));
			assert(dom.data === HOSTILE_TEXT, `the embedded script holds ${JSON.stringify(dom.data)}`);
			assert(dom.dataScripts === 1, `${dom.dataScripts} data scripts on the page`);
			assert(dom.onerror === 0 && dom.imgs === 0, `${dom.onerror} elements with onerror, ${dom.imgs} images made from the text`);
			assert(dom.newTags === 0, `${dom.newTags} elements were made from the text of a post`);
			assert(dom.title === 'Bookmarks viewer', `the title is ${JSON.stringify(dom.title)}`);
			// An image made from the text would have failed to load by now and run its onerror (a dialog, which fails every check).
			await page.waitForTimeout(300);
		},
		{ open: 'embeddedHostile' },
	);

	check(
		'embedded: data that is not valid JSON shows the chooser with a message, and nothing fails',
		async ({ page, files }) => {
			const message = await refusalMessage(page);
			assert(/not valid JSON/i.test(message) && /embedded/i.test(message), `message reads "${message}"`);
			await assertChooser(page, 'after bad embedded data');
			assert(!(await visible(page, '#embedded-label')), 'the label that says "embedded" is showing');
			assert((await page.evaluate(() => document.body.innerText.trim().length)) > 50, 'the page is blank');
			// the page still works: a chosen file opens, and the message is gone
			await chooseFile(page, files.small);
			await waitForRows(page, SMALL_ROWS);
			assert(!(await visible(page, '#load-message')) && !(await headerSays(page)), 'the page is not back to normal after choosing a file');
			assert(await visible(page, '#keep'), 'the keep control is hidden for a chosen file');
		},
		{ open: 'embeddedBroken' },
	);

	check(
		'embedded: data that is valid JSON but no export is refused with the message a chosen file gets',
		async ({ page, files }) => {
			const embeddedMessage = await refusalMessage(page);
			await assertChooser(page, 'after embedded data that is no export');
			await chooseFile(page, files.notExport); // the same content, chosen
			await page.waitForFunction(() => document.getElementById('load-message').textContent !== '', null, { timeout: 5000 });
			const chosenMessage = await text(page, '#load-message');
			assert(embeddedMessage === chosenMessage && embeddedMessage.length > 0, `embedded data is refused with "${embeddedMessage}", a chosen file with "${chosenMessage}"`);
		},
		{ open: 'embeddedNotExport' },
	);

	for (const via of ['http', 'file']) {
		const tag = via === 'file' ? 'file://: ' : '';
		check(
			`${tag}embedded: a page with no embedded data opens the chooser, as before`,
			async ({ page, files }) => {
				assert((await page.locator('#embedded-export').count()) === 0, 'the plain viewer page has embedded data');
				await assertChooser(page, 'the plain page');
				assert(!(await visible(page, '#load-message')) && !(await visible(page, '#embedded-label')), 'a message or the embedded label is showing');
				await chooseFile(page, files.small);
				await waitForRows(page, SMALL_ROWS);
				assert(!(await headerSays(page)) && (await visible(page, '#keep')), 'a chosen file is treated as embedded');
			},
			{ via },
		);
	}
}
