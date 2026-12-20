// Checks for keeping the file in the browser (store.js and the keep control).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VIEWER_DIR } from './browser.mjs';
import { BIG_DATA } from './fixtures.mjs';
import { logic, assert, filtersWith, BIG_SUMMARY, SMALL_SUMMARY } from './expectations.mjs';
import { ROWS, rowCount, visible, text, chooseFile, waitForRows, waitForResultLine, assertFocus, loadBig, setGroup, setSort } from './ui.mjs';
import { KEEP_LABEL, SAVED_STATUS, SAVED_LINE, keepUi, assertKeepUi, keepIt, storedText, storedShape, databaseNames, deleteDatabase, waitForStored, seedStored, settleRestore, slowStore, delayOpenAnswers, holdStore, breakIndexedDb } from './storage.mjs';

export function keepChecks(check) {
	// ---- keeping the file in the browser --------------------------------------------------------------------------------
	// IndexedDB lasts across reloads inside one Playwright context, and every check gets a fresh context, so each check
	// starts with nothing stored.

	check('keep: the control sits in the viewer header, off by default, with its note; nothing is stored unasked; the example has none', async ({ page, files }) => {
		assert(!(await visible(page, '#saved-file')), 'the chooser offers a saved file when nothing was saved');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		const box = page.getByLabel(KEEP_LABEL);
		assert(await box.isVisible(), `no checkbox labelled "${KEEP_LABEL}"`);
		assert((await page.locator('#viewer-header #keep-file').count()) === 1, 'the control is not in the viewer header');
		assert((await box.getAttribute('type')) === 'checkbox', 'the control is not a checkbox');
		assert((await text(page, '#keep')).includes('Stored only in this browser.'), `the note is missing: "${await text(page, '#keep')}"`);
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'a file just opened');
		assert((await storedText(page)) === null, 'a file was stored without being asked');
		await page.reload();
		await settleRestore(page);
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file that was never kept');
		await page.click('#example');
		await page.locator(ROWS).first().waitFor();
		assert(!(await visible(page, '#keep')) && !(await visible(page, '#keep-file')), 'the example offers to be kept');
	});

	check('keep: ticking saves the file ("Saved in this browser." and Forget); a reload restores the same export with filters, sort and grouping at their defaults', async ({ page, files }) => {
		await loadBig(page, files);
		await page.fill('#search', 'cafe');
		await waitForResultLine(page, logic.applyFilters(BIG_DATA.items, filtersWith({ search: 'cafe' })).length, 1000);
		await setSort(page, 'likes');
		await setGroup(page, 'author');
		await keepIt(page);
		await assertKeepUi(page, { control: true, checked: true, status: SAVED_STATUS, forget: true }, 'after keeping');
		assert((await storedText(page)) === readFileSync(files.big, 'utf8'), 'the stored text is not the file as it was chosen');
		await page.reload();
		await waitForRows(page, 100);
		await waitForResultLine(page, 1000, 1000);
		assert((await text(page, '#summary')) === BIG_SUMMARY, `the restored header reads "${await text(page, '#summary')}"`);
		assert(!(await visible(page, '#chooser')) && !(await visible(page, '#load-message')), 'the chooser or a message shows next to the restored file');
		await assertKeepUi(page, { control: true, checked: true, status: SAVED_STATUS, forget: true }, 'after a reload');
		const arrangement = await page.evaluate(() => ({ search: document.getElementById('search').value, sort: document.getElementById('sort-by').value, group: document.getElementById('group-by').value }));
		assert(arrangement.search === '' && arrangement.sort === 'bookmarked' && arrangement.group === 'none', `the restored file did not start from the defaults: ${JSON.stringify(arrangement)}`);
		assert(!(await visible(page, '#example-label')), 'a restored file is labelled as example data');
	});

	check('keep: a restored file goes through the usual path: the partial banner and the schema warning come back', async ({ page, files }) => {
		await chooseFile(page, files.partial);
		await waitForRows(page, 40);
		await keepIt(page);
		await page.reload();
		await waitForRows(page, 40);
		const said = await text(page, '#partial-banner');
		assert(said.includes('This is a partial export.') && said.includes('Rate limited by X after 40 bookmarks.'), `the restored partial export shows "${said}"`);
		await page.click('#open-another');
		await chooseFile(page, files.newer);
		await waitForRows(page, 30);
		await keepIt(page);
		await page.reload();
		await waitForRows(page, 30);
		assert((await text(page, '#notices')).includes('export format version 2'), `the restored file shows notices "${await text(page, '#notices')}"`);
	});

	check('keep: a file that is not ticked is not restored; opening and leaving a file stores nothing', async ({ page, files }) => {
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await page.reload();
		await settleRestore(page);
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')) && !(await visible(page, '#load-message')), 'a reload did not show the plain chooser');
		assert((await storedText(page)) === null, 'a file was stored without being kept');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await page.click('#keep-file');
		await page.click('#keep-file'); // ticked, then unticked again
		await page.waitForTimeout(300);
		await page.reload();
		await settleRestore(page);
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a file that was unticked again was restored');
		await waitForStored(page, null, 'after ticking and unticking');
	});

	check('keep: "Forget" and unticking clear the stored file, untick the box, hide the status, and a reload shows the chooser', async ({ page, files }) => {
		const small = readFileSync(files.small, 'utf8');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await keepIt(page);
		await page.click('#forget-file');
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after Forget');
		await assertFocus(page, '#keep-file', 'Forget');
		await waitForStored(page, null, 'after Forget');
		assert((await rowCount(page)) === 30, 'forgetting closed the file that is open');
		await page.reload();
		await settleRestore(page);
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file that was forgotten');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await keepIt(page); // keeping again works after forgetting
		await waitForStored(page, small, 'after keeping again');
		await page.click('#keep-file'); // unticking does the same as Forget
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after unticking');
		await assertFocus(page, '#keep-file', 'unticking');
		await waitForStored(page, null, 'after unticking');
		await page.reload();
		await settleRestore(page);
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file that was unticked');
	});

	check('keep: opening a different file unticks the box while the old file stays stored, until the new one is kept', async ({ page, files }) => {
		const small = readFileSync(files.small, 'utf8');
		const big = readFileSync(files.big, 'utf8');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await keepIt(page);
		await page.click('#open-another');
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'a different file opened');
		assert((await storedText(page)) === small, 'opening another file changed what is stored');
		await page.reload();
		await waitForRows(page, 30);
		assert((await text(page, '#summary')) === SMALL_SUMMARY, 'a reload did not restore the file that was kept');
		await assertKeepUi(page, { control: true, checked: true, status: SAVED_STATUS, forget: true }, 'the old file restored');
		await page.click('#open-another');
		await page.click('#example');
		await page.locator(ROWS).first().waitFor();
		assert(!(await visible(page, '#keep')), 'the example offers to be kept');
		assert((await storedText(page)) === small, 'opening the example changed what is stored');
		await page.click('#open-another');
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'the example left');
		await keepIt(page);
		assert((await storedText(page)) === big, 'keeping the new file did not replace the old one');
		await page.reload();
		await waitForRows(page, 100);
		assert((await text(page, '#summary')) === BIG_SUMMARY, 'a reload did not restore the file that was kept last');
	});

	check('keep: on the chooser, a saved file is offered with "Open it" and "Forget"', async ({ page, files }) => {
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await keepIt(page);
		await page.click('#open-another');
		assert((await text(page, '#saved-file')).includes(SAVED_LINE), `the chooser line reads "${await text(page, '#saved-file')}"`);
		assert((await page.locator('#saved-file button').allInnerTexts()).join('|') === 'Open it|Forget', 'the saved file line lacks its "Open it" and "Forget" buttons');
		assert((await page.locator('#drop-zone ~ #saved-file').count()) === 1, 'the saved file line is not under the drop zone');
		await page.click('#open-saved');
		await waitForRows(page, 30);
		await assertKeepUi(page, { control: true, checked: true, status: SAVED_STATUS, forget: true }, 'opened from the chooser');
		assert(!(await visible(page, '#saved-file')), 'the saved line is still showing next to the open file');
		await page.click('#open-another');
		await page.click('#forget-saved');
		assert(!(await visible(page, '#saved-file')), 'the saved line stays after Forget');
		await assertFocus(page, '#choose-file', 'Forget on the chooser');
		await waitForStored(page, null, 'Forget on the chooser');
		await page.reload();
		await settleRestore(page);
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file that was forgotten on the chooser');
	});

	check('keep: stored text that is not JSON, or not an export, is forgotten silently and the chooser shows', async ({ page }) => {
		const notExports = [
			['{"bookmarks": [ {"id": "1", ', 'cut-off JSON'],
			['', 'an empty string'],
			['null', 'null'],
			['"just a string"', 'a JSON string'],
			['[]', 'an array'],
			['{"hello":"world","items":[1,2,3]}', 'an object that is not an export'],
			['{"schemaVersion":1,"complete":true,"bookmarks":[1,"two",{"fullText":"no id"}]}', 'an export whose entries are all unreadable'],
		];
		for (const [value, what] of notExports) {
			await seedStored(page, value);
			await page.reload();
			await waitForStored(page, null, what);
			assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), `${what}: the chooser is not showing`);
			assert(!(await visible(page, '#load-message')) && (await text(page, '#load-message')) === '', `${what}: a message was shown`);
			assert(!(await visible(page, '#saved-file')), `${what}: the chooser still offers a saved file`);
		}
	});

	check('keep: a restore that finishes late does not replace a file chosen, or the example opened, meanwhile; the chooser is not delayed', async ({ page, files }) => {
		const small = readFileSync(files.small, 'utf8');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await keepIt(page);
		await slowStore(page, { load: 1500 });
		await page.reload({ waitUntil: 'domcontentloaded' });
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'the chooser is not showing while the restore is pending');
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		await page.waitForTimeout(2200); // the restore finishes about 1.5 s after the page started
		assert((await text(page, '#summary')) === BIG_SUMMARY, `a late restore replaced the chosen file: the header reads "${await text(page, '#summary')}"`);
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after the late restore');
		assert((await storedText(page)) === small, 'the stored file changed');
		await page.click('#open-another');
		assert(await visible(page, '#saved-file'), 'the file found by the late restore is not offered on the chooser');
		await page.reload({ waitUntil: 'domcontentloaded' });
		await page.click('#example');
		await page.locator(ROWS).first().waitFor();
		await page.waitForTimeout(2200);
		assert((await visible(page, '#example-label')) && !(await visible(page, '#keep')), 'a late restore replaced the example');
		await page.reload({ waitUntil: 'domcontentloaded' }); // and with nothing in its way, the restore does switch to the file
		assert(await visible(page, '#drop-zone'), 'the chooser is not showing while the restore is pending');
		await waitForRows(page, 30);
		assert((await text(page, '#summary')) === SMALL_SUMMARY, 'the restore did not open the kept file');
	});

	check('keep: a save that finishes after another file was opened, or after the box was unticked, does not mark what is on screen as kept', async ({ page, files }) => {
		const big = readFileSync(files.big, 'utf8');
		await slowStore(page, { save: 1000 });
		await page.reload();
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		await page.click('#keep-file'); // the save takes a second
		await page.click('#open-another');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await page.waitForTimeout(1500);
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'the save of the previous file finished');
		assert((await text(page, '#summary')) === SMALL_SUMMARY, 'the file on screen changed');
		assert((await storedText(page)) === big, 'the save of the previous file did not complete');
		await page.click('#keep-file');
		await page.click('#keep-file'); // unticked before the save finished
		await page.waitForTimeout(1500);
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'the box was unticked before the save finished');
	});

	for (const mode of ['no-indexeddb', 'throws', 'open-error', 'blocked', 'never', 'quota-throws', 'quota-aborts']) {
		check(`keep: when storage fails (${mode}), loading still works, nothing is shown, the box ends unticked, and the store never rejects`, async ({ page, files, problems }) => {
			await breakIndexedDb(page, mode);
			await page.reload({ waitUntil: 'domcontentloaded' });
			assert((await visible(page, '#drop-zone')) && !(await visible(page, '#load-message')) && !(await visible(page, '#saved-file')), 'the chooser is not showing at once, or shows a message');
			const started = Date.now();
			await chooseFile(page, files.small);
			await waitForRows(page, 30);
			assert(Date.now() - started < 2000, `opening a file took ${Date.now() - started} ms: it waited for storage`);
			assert(!(await visible(page, '#load-message')) && (await text(page, '#notices')) === '', 'something was shown about storage when a file opened');
			await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'a file just opened');
			const ticked = Date.now();
			await page.click('#keep-file');
			if (mode === 'never') {
				await assertKeepUi(page, { checked: true, status: '' }, 'a save that has not answered yet');
				assert(!(await visible(page, '#load-message')), 'a message shows while the save is pending');
			}
			await page.waitForFunction(() => !document.getElementById('keep-file').checked, null, { timeout: 4500 });
			const took = Date.now() - ticked;
			assert(mode !== 'never' || took > 1500, `the box was unticked after ${took} ms, before the store could have given up waiting`);
			assert(took < 4200, `the box was unticked only after ${took} ms`);
			await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after the failed save');
			assert(!(await visible(page, '#load-message')) && (await text(page, '#notices')) === '' && (await rowCount(page)) === 30, 'the failed save showed a message or disturbed the file');
			const direct = await page.evaluate(() => {
				const outcome = (name, call) => call().then((value) => [name, value === undefined ? 'undefined' : value], (error) => [`${name} rejected`, String(error)]);
				return Promise.all([outcome('save', () => BookmarkStore.save('text')), outcome('load', () => BookmarkStore.load()), outcome('forget', () => BookmarkStore.forget())]);
			});
			assert(JSON.stringify(direct) === JSON.stringify([['save', false], ['load', null], ['forget', 'undefined']]), `the store answered ${JSON.stringify(direct)}`);
			assert(problems.length === 0, `problems: ${problems.join('; ')}`);
		});
	}

	check('keep: without BookmarkStore the page works as before and offers no keep control', async ({ page, files }) => {
		await page.route('**/store.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
		await page.reload();
		assert((await page.evaluate(() => typeof BookmarkStore)) === 'undefined', 'BookmarkStore is still defined');
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#load-message')), 'the chooser is not showing');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		assert(!(await visible(page, '#keep')), 'the keep control shows with no storage behind it');
		await page.click('#open-another');
		assert(!(await visible(page, '#saved-file')), 'the saved file line shows with no storage behind it');
		await page.click('#example');
		await page.locator(ROWS).first().waitFor();
	});

	check('keep: BookmarkStore saves one text under one key, replaces it, never rejects, closes its connection, and uses no other storage', async ({ page }) => {
		const run = await page.evaluate(async () => {
			const out = {};
			out.first = await BookmarkStore.save('first');
			out.loaded = await BookmarkStore.load();
			out.second = await BookmarkStore.save('second');
			out.replaced = await BookmarkStore.load();
			out.notText = await BookmarkStore.save(42);
			out.still = await BookmarkStore.load();
			out.forgot = (await BookmarkStore.forget()) === undefined;
			out.gone = await BookmarkStore.load();
			out.forgotAgain = (await BookmarkStore.forget()) === undefined;
			return out;
		});
		assert(JSON.stringify(run) === JSON.stringify({ first: true, loaded: 'first', second: true, replaced: 'second', notText: false, still: 'second', forgot: true, gone: null, forgotAgain: true }), `the store answered ${JSON.stringify(run)}`);
		await page.evaluate(() => BookmarkStore.save('kept text'));
		assert((await storedText(page)) === 'kept text', 'the text is not stored under the key "last-export" in the "files" store of "x-bookmarks-viewer"');
		const shape = await page.evaluate(async () => {
			const databases = await indexedDB.databases();
			const db = await new Promise((resolve) => {
				const open = indexedDB.open('x-bookmarks-viewer');
				open.onsuccess = () => resolve(open.result);
			});
			const stores = [...db.objectStoreNames];
			const keys = await new Promise((resolve) => {
				const request = db.transaction('files').objectStore('files').getAllKeys();
				request.onsuccess = () => resolve(request.result);
			});
			db.close();
			const deleted = await new Promise((resolve) => {
				const request = indexedDB.deleteDatabase('x-bookmarks-viewer'); // "blocked" means a connection was left open
				request.onblocked = () => resolve(true);
				request.onsuccess = () => resolve(false);
				request.onerror = () => resolve('error');
			});
			return { databases: databases.map((entry) => `${entry.name}@${entry.version}`), stores, keys, blocked: deleted, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie, caches: await caches.keys() };
		});
		assert(JSON.stringify(shape) === JSON.stringify({ databases: ['x-bookmarks-viewer@1'], stores: ['files'], keys: ['last-export'], blocked: false, local: 0, session: 0, cookie: '', caches: [] }), `the storage looks like ${JSON.stringify(shape)} (blocked: true means a connection was left open)`);
	});

	// The one use of localStorage is the theme choice (a value from a short list, under its own key), so a page that may not use
	// storage still works; the file text goes nowhere but IndexedDB. store.js uses none of these at all.
	check('keep: the source keeps only the file text, in IndexedDB: no localStorage (bar the colour choice), sessionStorage, cookies or cache storage', async () => {
		const storage = /localStorage|sessionStorage|document\.cookie|caches\.|cookieStore|navigator\.storage/g;
		const store = readFileSync(join(VIEWER_DIR, 'store.js'), 'utf8').match(storage);
		assert(store === null, `store.js uses ${store?.join(', ')}`);
		const app = readFileSync(join(VIEWER_DIR, 'app.js'), 'utf8');
		const themeUse = /window\.localStorage\.(?:getItem\(THEME_KEY\)|removeItem\(THEME_KEY\)|setItem\(THEME_KEY, choice\))/g;
		assert((app.match(themeUse) ?? []).length === 3, `app.js should read, write and remove only the theme choice in localStorage, once each: ${(app.match(themeUse) ?? []).join(' | ')}`);
		assert(app.includes("const THEME_KEY = 'bookmarks-viewer-theme';"), 'the key of the theme choice is not "bookmarks-viewer-theme"');
		const others = app.replace(themeUse, '').match(storage);
		assert(others === null, `app.js uses ${others?.join(', ')}`);
	});

	// The store's three limits: it creates the database only when asked to save, a save that gives up waiting leaves nothing
	// behind, and an answer that comes late is ignored. TIMEOUT is 3 s in store.js, so "about 3 s" is asserted as 1.5 to 4.2 s.

	check('keep: for a visitor who never ticks the box no database is created, not by the startup restore, a load or Forget', async ({ page, files }) => {
		const noDatabase = async (when) => assert(JSON.stringify(await databaseNames(page)) === '[]', `${when}: the browser has the databases ${JSON.stringify(await databaseNames(page))}`);
		await settleRestore(page); // the restore at startup has run, and so has one more load
		await noDatabase('after the first visit');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		assert((await page.evaluate(() => BookmarkStore.forget())) === undefined, 'Forget did not settle with undefined');
		assert((await page.evaluate(() => BookmarkStore.load())) === null, 'load did not settle with null');
		await noDatabase('after a file was opened and the store asked to forget and to load');
		await page.reload();
		await settleRestore(page);
		await noDatabase('after a reload');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await keepIt(page); // ticking the box is what makes it
		assert(JSON.stringify(await databaseNames(page)) === JSON.stringify(['x-bookmarks-viewer@1']), `after ticking the box the databases are ${JSON.stringify(await databaseNames(page))}`);
	});

	check('keep: after Forget the database may remain, but it holds no key and no connection is left open', async ({ page, files }) => {
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await keepIt(page);
		const kept = await storedShape(page);
		assert(JSON.stringify(kept) === JSON.stringify({ stores: ['files'], keys: ['last-export'] }), `the database holds ${JSON.stringify(kept)} after keeping`);
		await page.click('#forget-file');
		await waitForStored(page, null, 'after Forget');
		const left = await storedShape(page);
		assert(left === null || (JSON.stringify(left.stores) === JSON.stringify(['files']) && left.keys.length === 0), `after Forget the database holds ${JSON.stringify(left)}`);
		assert((await deleteDatabase(page)) === false, 'a connection to the database was left open');
	});

	check('keep: an answer that comes after the timeout is ignored and its connection closed; the page is unaffected and a later save works', async ({ page, files, problems }) => {
		const small = readFileSync(files.small, 'utf8');
		await delayOpenAnswers(page);
		await page.reload({ waitUntil: 'domcontentloaded' });
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await page.evaluate(() => { window.__openDelay = 3500; }); // from now on the page hears about a database that opened only after the store gave up
		const ticked = Date.now();
		await page.click('#keep-file');
		await page.waitForFunction(() => !document.getElementById('keep-file').checked, null, { timeout: 4500 });
		const took = Date.now() - ticked;
		assert(took > 1500 && took < 4200, `the box was unticked after ${took} ms, expected about 3 s`);
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after the save gave up');
		assert(!(await visible(page, '#load-message')) && (await rowCount(page)) === 30, 'giving up on the save showed a message or disturbed the file');
		await page.waitForFunction(() => window.__lateAnswers === 1, null, { timeout: 4000 }); // the late answer has now reached the store
		await page.waitForTimeout(200);
		assert((await storedText(page)) === null, 'the late answer stored the file');
		assert((await deleteDatabase(page)) === false, 'the late answer left its connection to the database open');
		await page.evaluate(() => { window.__openDelay = 0; });
		await keepIt(page); // a later save works (and has to make the database again)
		assert((await storedText(page)) === small, 'a later save did not store the file');
		assert(problems.length === 0, `problems: ${problems.join('; ')}`);
	});

	check('keep: a save that gives up waiting leaves nothing stored, and a reload shows the chooser', async ({ page, files }) => {
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await holdStore(page, 6000); // another connection keeps the store busy, well past the save's 3 s, so the save is queued behind it
		const ticked = Date.now();
		await page.click('#keep-file');
		await page.waitForFunction(() => !document.getElementById('keep-file').checked, null, { timeout: 4500 });
		const took = Date.now() - ticked;
		assert(took > 1500 && took < 4200, `the box was unticked after ${took} ms, expected about 3 s`);
		await page.evaluate(() => window.__released); // the other connection lets go: a save still waiting would be written now
		await page.waitForTimeout(500);
		assert((await storedText(page)) === null, 'the save said it failed, and the file was stored all the same');
		await page.reload();
		await settleRestore(page);
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file whose save had given up');
	});

	check('keep: a Forget that gives up waiting does not take its delete back: the stored file is gone once the store is free', async ({ page, files }) => {
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await keepIt(page);
		assert((await storedText(page)) !== null, 'the setup did not store the file');
		await holdStore(page, 6000); // another connection keeps the store busy, well past the 3 s that Forget waits, so its delete queues behind it
		const forgot = await page.evaluate(async () => {
			const start = performance.now();
			const value = await BookmarkStore.forget();
			return { ms: performance.now() - start, value: value === undefined ? 'undefined' : value };
		});
		assert(forgot.value === 'undefined' && forgot.ms > 1500 && forgot.ms < 4200, `Forget answered ${JSON.stringify(forgot)}, expected nothing after about 3 s`);
		await page.evaluate(() => window.__released); // the other connection lets go: a delete still waiting runs now
		await waitForStored(page, null, 'a Forget that timed out');
		await page.reload();
		await settleRestore(page);
		assert((await visible(page, '#drop-zone')) && !(await visible(page, '#viewer')), 'a reload restored a file that Forget had removed');
	});

	check('keep: load and Forget that never get an answer settle in about 3 seconds, as a save does', async ({ page }) => {
		await breakIndexedDb(page, 'never');
		await page.reload({ waitUntil: 'domcontentloaded' });
		const times = await page.evaluate(async () => {
			const timed = async (call) => {
				const start = performance.now();
				const value = await call();
				return { ms: performance.now() - start, value: value === undefined ? 'undefined' : value };
			};
			return Promise.all([timed(() => BookmarkStore.load()), timed(() => BookmarkStore.forget()), timed(() => BookmarkStore.save('text'))]);
		});
		for (const [name, { ms }] of [['load', times[0]], ['forget', times[1]], ['save', times[2]]]) assert(ms > 1500 && ms < 4200, `${name} settled after ${Math.round(ms)} ms, expected about 3 s`);
		assert(JSON.stringify(times.map((entry) => entry.value)) === JSON.stringify([null, 'undefined', false]), `the answers were ${JSON.stringify(times.map((entry) => entry.value))}`);
	});

	check('keep: an error while creating the database is silent and leaves no half-built database; a later save works', async ({ page, files, problems }) => {
		const small = readFileSync(files.small, 'utf8');
		await deleteDatabase(page); // a database the first visit made would hide the failure: the next open must have to make one
		await breakIndexedDb(page, 'create-throws');
		await page.reload({ waitUntil: 'domcontentloaded' });
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await page.click('#keep-file');
		await page.waitForFunction(() => !document.getElementById('keep-file').checked, null, { timeout: 4500 });
		await assertKeepUi(page, { control: true, checked: false, status: '', forget: false }, 'after the save failed');
		assert(!(await visible(page, '#load-message')) && (await text(page, '#notices')) === '' && (await rowCount(page)) === 30, 'the failed save showed a message or disturbed the file');
		assert(JSON.stringify(await databaseNames(page)) === '[]', `a half-built database was left behind: ${JSON.stringify(await databaseNames(page))}`);
		await page.evaluate(() => { IDBDatabase.prototype.createObjectStore = window.__createObjectStore; }); // the cause is gone
		await keepIt(page);
		assert((await storedText(page)) === small, 'a save after the failure did not store the file');
		assert(problems.length === 0, `problems: ${problems.join('; ')}`);
	});

	check('keep: at 400px the keep row and the chooser\'s saved-file line fit without sideways scrolling', async ({ page, files }) => {
		await page.setViewportSize({ width: 400, height: 900 });
		const sideways = (selector) =>
			page.evaluate((root) => {
				const nodes = [...document.querySelectorAll(`${root}, ${root} *`)].filter((node) => node.checkVisibility());
				const wide = nodes.filter((node) => node.getBoundingClientRect().width > innerWidth || node.getBoundingClientRect().right > innerWidth + 0.5 || node.getBoundingClientRect().left < -0.5);
				return { shown: nodes.length, wide: wide.map((node) => node.id || node.className || node.tagName), page: document.documentElement.scrollWidth, width: innerWidth };
			}, selector);
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await keepIt(page); // ticked: the status and "Forget" show too, the widest the row gets
		let fit = await sideways('#keep');
		assert(fit.shown >= 5, `only ${fit.shown} visible elements in the keep row`);
		assert(fit.wide.length === 0 && fit.page <= fit.width, `at 400px the keep row has ${fit.wide} past the screen (page ${fit.page}px wide of ${fit.width}px)`);
		await page.click('#open-another');
		fit = await sideways('#saved-file');
		assert(fit.shown >= 3, `only ${fit.shown} visible elements in the saved-file line`);
		assert(fit.wide.length === 0 && fit.page <= fit.width, `at 400px the saved-file line has ${fit.wide} past the screen (page ${fit.page}px wide of ${fit.width}px)`);
	});

	check(
		'file://: keep: keeping works or fails silently; the page loads and nothing fails',
		async ({ page, files }) => {
			await chooseFile(page, files.small);
			await waitForRows(page, 30);
			await page.click('#keep-file');
			await page.waitForFunction((saved) => document.getElementById('keep-status').textContent.trim() === saved || !document.getElementById('keep-file').checked, SAVED_STATUS, { timeout: 5000 });
			const ui = await keepUi(page);
			assert(ui.checked ? ui.status === SAVED_STATUS && ui.forget : ui.status === '' && !ui.forget, `the keep control shows ${JSON.stringify(ui)}`);
			assert(!(await visible(page, '#load-message')), 'a message was shown');
			await page.reload();
			if (ui.checked) await waitForRows(page, 30);
			else await settleRestore(page);
			assert(ui.checked ? (await rowCount(page)) === 30 : await visible(page, '#drop-zone'), `after a reload the page shows neither the kept file nor the chooser (kept: ${ui.checked})`);
		},
		{ via: 'file' },
	);
}
