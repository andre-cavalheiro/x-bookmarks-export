// Checks for the filter panel, search, chips, highlighting and the guarded draw paths.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VIEWER_DIR } from './browser.mjs';
import { BIG, BIG_DATA, SMALL_DATA, AUTHORS_DATA, AUTHORS_TOTAL, writerHandle } from './fixtures.mjs';
import { logic, assert, number, filtersWith, fold, handleOf, postTime, sameList, expectedFor } from './expectations.mjs';
import { ROWS, rowCount, visible, text, chooseFile, waitForRows, waitForResultLine, rowIds, optionRows, FACET_GROUPS, assertResults, assertControls, chipNames, assertFocus, loadBig, assertFailureHandled, breakLogic, assertWorksAgain } from './ui.mjs';

export function filterChecks(check) {
	// ---- filter checks ------------------------------------------------------------------------------------------------

	check('the source never puts markup on the page (no innerHTML, outerHTML, insertAdjacentHTML or document.write)', async () => {
		for (const name of ['app.js', 'logic.js', 'store.js']) {
			const found = readFileSync(join(VIEWER_DIR, name), 'utf8').match(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/g);
			assert(found === null, `${name} uses ${found?.join(', ')}`);
		}
	});

	for (const via of ['http', 'file']) {
		const tag = via === 'file' ? 'file://: ' : '';
		check(
			`${tag}searching narrows the result line and rows; "Clear all filters" restores them`,
			async ({ page, files }) => {
				await loadBig(page, files);
				await page.fill('#search', 'cafe');
				const want = await assertResults(page, filtersWith({ search: 'cafe' }));
				assert(want.shown > 100 && want.shown < 1000, `the search should narrow 1,000 to a few hundred, got ${want.shown}`);
				assert((await page.locator('#list mark').count()) > 0, 'no highlighted words');
				await page.click('#clear-filters');
				await assertResults(page, filtersWith());
				assert((await page.inputValue('#search')) === '', 'the search box was not emptied');
			},
			{ via },
		);
	}

	check('filter panel: labelled controls in order, a column beside the list when wide, stacked when narrow', async ({ page, files }) => {
		await loadBig(page, files);
		assert(await visible(page, '#filters'), 'no filter panel');
		const order = ['#search', '#filter-folder', '#filter-author', '#filter-kind', '#filter-media', '#has-links', '#filter-language', '#filter-date', '#clear-filters'];
		const tops = await Promise.all(order.map((selector) => page.locator(selector).evaluate((node) => node.getBoundingClientRect().top)));
		assert(tops.every((top, i) => i === 0 || top > tops[i - 1]), `controls are not in the order Search, Folder, Author, Type, Media, Has links, Language, Posted, Clear: ${tops.map(Math.round)}`);
		const legends = await page.locator('#filters fieldset > legend').allTextContents();
		assert(JSON.stringify(legends) === JSON.stringify(['Folder', 'Author', 'Type', 'Media', 'Language', 'Posted']), `legends are ${JSON.stringify(legends)}`);
		assert((await page.locator('label[for="search"]').textContent()) === 'Search bookmarks' && (await page.getAttribute('#search', 'type')) === 'search', 'search box is not a labelled type=search');
		assert((await page.locator('label[for="author-find"]').textContent()) === 'Find an author', 'no "Find an author" label');
		assert((await page.getAttribute('#date-from', 'type')) === 'date' && (await page.getAttribute('#date-to', 'type')) === 'date', 'dates are not date inputs');
		const unlabelled = await page.$$eval('#filters input, #filters button', (nodes) =>
			nodes.filter((node) => !(node.labels?.length > 0 || node.getAttribute('aria-label') || (node.tagName === 'BUTTON' && node.textContent.trim() !== ''))).map((node) => node.id || node.name),
		);
		assert(unlabelled.length === 0, `controls without a label: ${unlabelled.join(', ')}`);
		const folderLabels = (await optionRows(page, 'folder')).map((row) => row.label);
		assert(JSON.stringify(folderLabels) === JSON.stringify(['All', ...BIG.folders.map((folder) => folder.name), 'No folder']), `folder options are ${JSON.stringify(folderLabels)}`);
		const typeLabels = (await optionRows(page, 'kind')).map((row) => row.label);
		assert(JSON.stringify(typeLabels) === JSON.stringify(['Original posts', 'Replies', 'Quotes', 'Reposts']), `type options are ${JSON.stringify(typeLabels)}`);
		const mediaLabels = (await optionRows(page, 'media')).map((row) => row.label);
		assert(JSON.stringify(mediaLabels) === JSON.stringify(['Photo', 'Video', 'GIF']), `media options are ${JSON.stringify(mediaLabels)}`);
		const languageLabels = (await optionRows(page, 'language')).map((row) => row.label);
		assert(languageLabels.includes('English') && languageLabels.includes('Spanish'), `language options are ${JSON.stringify(languageLabels)}`);
		assert((await page.locator('label:has(#has-links) .option-count').count()) === 0, '"Has links" shows a count');
		assert(await page.locator('#clear-filters').isDisabled(), '"Clear all filters" is enabled with no filter active');
		assert(!(await visible(page, '#chips')) && !(await visible(page, '#no-results')), 'chips or "no results" shown with no filter active');
		await assertResults(page, filtersWith());

		const boxes = () => page.evaluate(() => {
			const box = (id) => document.getElementById(id).getBoundingClientRect();
			return { filters: box('filters'), results: box('results'), width: window.innerWidth, inputs: [...document.querySelectorAll('#filters input, #filters button')].map((node) => node.getBoundingClientRect().right) };
		});
		const wide = await boxes();
		assert(wide.filters.right <= wide.results.left + 1 && Math.abs(wide.filters.top - wide.results.top) < 40, 'at 1200px the filters are not a column beside the list');
		// Narrow, the panel folds behind "Filters" (checks-phone.mjs): open it, so its box is really there to measure.
		const openPanel = async (width) => {
			await page.setViewportSize({ width, height: 900 });
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))); // media-query listeners run
			if ((await page.getAttribute('#filters-toggle', 'aria-expanded')) !== 'true') await page.click('#filters-toggle');
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			const measured = await boxes();
			assert(measured.filters.height > 100 && measured.filters.width > 100, `at ${width}px the opened filter panel is ${Math.round(measured.filters.width)}x${Math.round(measured.filters.height)}px`);
			return measured;
		};
		const narrow = await openPanel(800);
		assert(narrow.filters.bottom <= narrow.results.top + 1, 'at 800px the filters are not stacked above the list');
		const phone = await openPanel(400);
		assert(phone.filters.right <= phone.width && phone.inputs.every((right) => right <= phone.width), 'at 400px the filter panel is wider than the screen');
	});

	check('search is debounced: one update for a burst of typing, about 150 ms after the last key', async ({ page, files }) => {
		await loadBig(page, files);
		const seen = await page.evaluate(
			() =>
				new Promise((resolve) => {
					const line = document.getElementById('result-count');
					const updates = [];
					new MutationObserver(() => updates.push({ text: line.textContent, at: performance.now() })).observe(line, { childList: true, characterData: true, subtree: true });
					const search = document.getElementById('search');
					let lastKey = 0;
					let sameTask = null;
					for (const value of ['c', 'ca', 'caf', 'cafe']) {
						search.value = value;
						search.dispatchEvent(new Event('input', { bubbles: true }));
						lastKey = performance.now();
						sameTask = line.textContent; // read in the same task as the last keystroke
					}
					setTimeout(() => resolve({ sameTask, updates, lastKey }), 900);
				}),
		);
		assert(seen.sameTask === '1,000 of 1,000 bookmarks', `the result line changed at once, to "${seen.sameTask}"`);
		assert(seen.updates.length === 1, `${seen.updates.length} updates for one burst of typing: ${JSON.stringify(seen.updates)}`);
		const waited = seen.updates[0].at - seen.lastKey;
		assert(waited >= 140 && waited < 800, `the list updated ${Math.round(waited)} ms after the last key, expected about 150 ms`);
		await assertResults(page, filtersWith({ search: 'cafe' }));
	});

	check('typing in search highlights only the matching words, changes no text, and keeps focus and caret', async ({ page, files }) => {
		await loadBig(page, files);
		const search = page.locator('#search');
		await search.click();
		await search.pressSequentially('cafe', { delay: 220 }); // slower than the 150 ms debounce, so the list is rebuilt between keys
		await assertResults(page, filtersWith({ search: 'cafe' }));
		const caret = () => page.evaluate(() => ({ active: document.activeElement.id, value: document.activeElement.value, start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd }));
		let at = await caret();
		assert(at.active === 'search' && at.value === 'cafe' && at.start === 4 && at.end === 4, `after typing: ${JSON.stringify(at)}`);

		const rows = await page.$$eval('#list .bookmark > .card > .card-main > .post-body > .post-text', (nodes) => nodes.map((node) => ({ id: node.closest('.bookmark').dataset.id, text: node.textContent, marks: [...node.querySelectorAll('mark')].map((mark) => ({ text: mark.textContent, children: mark.childElementCount })) })));
		const source = new Map(BIG_DATA.items.map((item) => [String(item.id), item.x.text]));
		assert(rows.length === 100, `expected 100 rows, got ${rows.length}`);
		let withMarks = 0;
		for (const row of rows) {
			assert(row.text === source.get(row.id), `the text of ${row.id} changed`);
			assert((row.marks.length > 0) === fold(row.text).includes('cafe'), `row ${row.id}: ${row.marks.length} marks but the text ${fold(row.text).includes('cafe') ? 'has' : 'lacks'} "cafe"`);
			for (const mark of row.marks) assert(mark.children === 0 && /^(cafe)+$/.test(fold(mark.text)), `a mark holds "${mark.text}" with ${mark.children} child elements`);
			if (row.marks.length > 0) withMarks += 1;
		}
		assert(withMarks > 10, `only ${withMarks} rows have a highlight`);

		await page.evaluate(() => document.getElementById('search').setSelectionRange(0, 0));
		await page.keyboard.type('x'); // "xcafe" matches nothing, so the list is rebuilt again
		await waitForResultLine(page, 0, 1000);
		at = await caret();
		assert(at.active === 'search' && at.value === 'xcafe' && at.start === 1 && at.end === 1, `after typing in the middle: ${JSON.stringify(at)}`);
	});

	check('highlights sit inside links and quoted posts, split at link edges, and file text never becomes markup', async ({ page, files }) => {
		await chooseFile(page, files.links);
		await waitForRows(page, 7);
		await waitForResultLine(page, 7, 7);
		const search = async (query, wantIds) => {
			await page.fill('#search', query);
			await page.waitForFunction((words) => document.querySelector('#chips .filter-chip')?.textContent.startsWith(`Search: ${words}`), query, { timeout: 10000 }); // the result line alone cannot tell "c++" from "(" here
			await waitForResultLine(page, wantIds.length, 7);
			const ids = await rowIds(page);
			assert(JSON.stringify(ids) === JSON.stringify(wantIds), `searching "${query}" shows ${JSON.stringify(ids)}, expected ${JSON.stringify(wantIds)}`);
		};
		const shape = (id) =>
			page.locator(`${ROWS}[data-id="${id}"] > .card > .card-main > .post-body > .post-text`).evaluate((paragraph) => {
				const describe = (node) => (node.nodeType === 3 ? { text: node.textContent } : { tag: node.tagName, href: node.getAttribute('href'), kids: [...node.childNodes].map(describe) });
				return { text: paragraph.textContent, nodes: [...paragraph.childNodes].map(describe) };
			});

		await search('example', ['l1', 'l2']);
		let l1 = await shape('l1');
		assert(l1.text === 'See https://example.com/path?q=cafe for the details.', `l1 text is "${l1.text}"`);
		assert(JSON.stringify(l1.nodes) === JSON.stringify([{ text: 'See ' }, { tag: 'A', href: 'https://example.com/path?q=cafe', kids: [{ text: 'https://' }, { tag: 'MARK', href: null, kids: [{ text: 'example' }] }, { text: '.com/path?q=cafe' }] }, { text: ' for the details.' }]), `l1 is built as ${JSON.stringify(l1.nodes)}`);

		await search('visit:https', ['l2']); // one match that starts in plain text and ends inside the link
		const l2 = await shape('l2');
		assert(l2.text === 'visit:https://example.com/x now', `l2 text is "${l2.text}"`);
		assert(JSON.stringify(l2.nodes) === JSON.stringify([{ tag: 'MARK', href: null, kids: [{ text: 'visit:' }] }, { tag: 'A', href: 'https://example.com/x', kids: [{ tag: 'MARK', href: null, kids: [{ text: 'https' }] }, { text: '://example.com/x' }] }, { text: ' now' }]), `l2 is built as ${JSON.stringify(l2.nodes)}`);

		await search('cafe', ['l1', 'l3', 'l5']);
		const l3 = await page.locator(`${ROWS}[data-id="l3"]`).evaluate((row) => ({
			post: [...row.querySelectorAll(':scope > .card > .card-main > .post-body mark')].map((mark) => mark.textContent),
			quoted: [...row.querySelectorAll('.quoted mark')].map((mark) => mark.textContent),
			author: [...row.querySelectorAll('.card-head .author-name mark')].map((mark) => mark.textContent),
		}));
		assert(JSON.stringify(l3) === JSON.stringify({ post: ['Café', 'CAFÉ'], quoted: ['CAFÉ'], author: ['Café'] }), `l3 highlights: ${JSON.stringify(l3)}`);
		const l5 = await shape('l5');
		assert(l5.text === 'Hostile <img src=x onerror=alert(1)> cafe', `l5 text is "${l5.text}"`);
		assert(JSON.stringify(l5.nodes) === JSON.stringify([{ text: 'Hostile <img src=x onerror=alert(1)> ' }, { tag: 'MARK', href: null, kids: [{ text: 'cafe' }] }]), `l5 is built as ${JSON.stringify(l5.nodes)}`);
		assert((await page.locator('#list img, #list [onerror]').count()) === 0, 'an element was made from hostile text');

		await search('<img/src=x/onerror=document.title=1>', ['l7']); // the matched word is itself a whole tag: it must stay text
		const l7 = await shape('l7');
		assert(JSON.stringify(l7.nodes) === JSON.stringify([{ text: 'Sneaky ' }, { tag: 'MARK', href: null, kids: [{ text: '<img/src=x/onerror=document.title=1>' }] }, { text: ' payload' }]), `l7 is built as ${JSON.stringify(l7.nodes)}`);
		assert((await page.locator('#list img, #list [onerror]').count()) === 0 && (await page.title()) === 'Bookmarks viewer', 'a tag in the matched text became an element');

		await search('c++', ['l4']); // regular expression characters match literally
		assert(JSON.stringify((await shape('l4')).nodes.filter((node) => node.tag === 'MARK').map((node) => node.kids[0].text)) === JSON.stringify(['c++']), 'c++ is not highlighted as literal text');
		await search('(', ['l4', 'l5']); // l5 has one in "alert(1)"
		const l4 = await shape('l4');
		assert(l4.nodes.find((node) => node.tag === 'A').href === 'https://en.wikipedia.org/wiki/Foo_(bar)', 'the link changed when a "(" inside it was highlighted');
		assert((await page.locator('#list mark').allTextContents()).join('') === '((((', `expected four highlighted "(", found ${await page.locator('#list mark').allTextContents()}`);
		await page.fill('#search', '   '); // only whitespace: no filter
		await page.waitForTimeout(400);
		assert((await text(page, '#result-count')) === '7 of 7 bookmarks' && !(await visible(page, '#chips')) && (await page.locator('#list mark').count()) === 0, 'a whitespace-only search filtered or highlighted');
	});

	check('choosing a folder filters the list; "No folder" and "All" work too', async ({ page, files }) => {
		await loadBig(page, files);
		const folder = BIG.folders[0];
		await page.getByRole('radio', { name: folder.name }).check();
		const want = await assertResults(page, filtersWith({ folder: folder.id }));
		assert(want.shown === BIG.bookmarks.filter((bookmark) => (bookmark.folderIds ?? []).includes(folder.id)).length, 'logic.js and the raw file disagree on the folder count');
		assert(want.shown > 50 && want.shown < 400, `folder count ${want.shown} looks wrong`);
		assert((await chipNames(page)).join('|') === `Remove filter: Folder ${folder.name}`, `chips: ${await chipNames(page)}`);
		assert((await text(page, '#chips .filter-chip')).includes(`Folder: ${folder.name}`), 'chip text does not name the folder');
		await page.locator('#folder-options input[value="none"]').check();
		const none = await assertResults(page, filtersWith({ folder: 'none' }));
		assert(none.shown === BIG.bookmarks.filter((bookmark) => (bookmark.folderIds ?? []).length === 0).length, 'logic.js and the raw file disagree on "No folder"');
		await page.locator('#folder-options input[value=""]').check();
		await assertResults(page, filtersWith());
		assert(!(await visible(page, '#chips')), 'a chip is left after choosing All');
	});

	check('selecting two authors shows both (OR); their counts and the other options follow', async ({ page, files }) => {
		await loadBig(page, files);
		const rawCount = (...handles) => BIG.bookmarks.filter((bookmark) => handles.includes(handleOf(bookmark))).length;
		await page.locator('#author-options input[value="alice"]').check();
		const one = await assertResults(page, filtersWith({ authors: ['alice'] }));
		assert(one.shown === rawCount('alice'), 'logic.js and the raw file disagree on alice');
		await page.locator('#author-options input[value="grace"]').check();
		const two = await assertResults(page, filtersWith({ authors: ['alice', 'grace'] }));
		assert(two.shown === rawCount('alice', 'grace') && two.shown > one.shown, `two authors give ${two.shown}, one gives ${one.shown}`);
		assert((await chipNames(page)).join('|') === 'Remove filter: Author Alice Archer|Remove filter: Author Grace Ünder', `chips: ${await chipNames(page)}`);
		const handles = new Set(await page.$$eval(ROWS, (nodes) => nodes.map((node) => node.querySelector('.handle')?.textContent ?? node.querySelector('.author-name').textContent)));
		assert([...handles].every((handle) => /alice|grace|Alice|Grace/.test(handle)), `rows by other authors: ${[...handles]}`);
	});

	check('filters of different kinds AND together while choices inside one filter OR', async ({ page, files }) => {
		await loadBig(page, files);
		await page.fill('#search', 'cafe');
		const searchOnly = await assertResults(page, filtersWith({ search: 'cafe' }));
		await page.locator('#kind-options input[value="reply"]').check();
		const withReplies = await assertResults(page, filtersWith({ search: 'cafe', kinds: ['reply'] }));
		await page.locator('#media-options input[value="photo"]').check();
		const both = await assertResults(page, filtersWith({ search: 'cafe', kinds: ['reply'], media: ['photo'] }));
		const single = (changes) => logic.applyFilters(BIG_DATA.items, filtersWith(changes));
		const orIds = new Set([...single({ search: 'cafe' }), ...single({ kinds: ['reply'] }), ...single({ media: ['photo'] })].map((item) => item.id));
		assert(both.shown > 0 && both.shown < withReplies.shown && withReplies.shown < searchOnly.shown, `AND should narrow: ${searchOnly.shown} -> ${withReplies.shown} -> ${both.shown}`);
		assert(orIds.size > searchOnly.shown, 'this data cannot tell AND from OR across filters');
		assert(both.shown !== orIds.size && both.shown < Math.min(single({ kinds: ['reply'] }).length, single({ media: ['photo'] }).length), 'results look like an OR across different filters');
		await page.locator('#kind-options input[value="quote"]').check();
		const orWithin = await assertResults(page, filtersWith({ search: 'cafe', kinds: ['reply', 'quote'], media: ['photo'] }));
		assert(orWithin.shown > both.shown, `adding a second type should widen the results: ${both.shown} -> ${orWithin.shown}`);
	});

	check('has links, language and the date range filter; dates are inclusive days', async ({ page, files }) => {
		await loadBig(page, files);
		await page.fill('#date-from', '2024-01-01');
		await page.fill('#date-to', '2024-12-31');
		const dated = await assertResults(page, filtersWith({ from: '2024-01-01', to: '2024-12-31' }));
		const from = Date.UTC(2024, 0, 1);
		const until = Date.UTC(2025, 0, 1);
		assert(dated.shown === BIG.bookmarks.filter((bookmark) => postTime(bookmark) >= from && postTime(bookmark) < until).length && dated.shown > 100, `date range gives ${dated.shown}`);
		assert((await chipNames(page)).join('|') === 'Remove filter: Posted 1 Jan 2024 to 31 Dec 2024', `chips: ${await chipNames(page)}`);
		await page.locator('#has-links').check();
		const linked = await assertResults(page, filtersWith({ from: '2024-01-01', to: '2024-12-31', hasLinks: true }));
		assert(linked.shown > 0 && linked.shown < dated.shown, `has links: ${dated.shown} -> ${linked.shown}`);
		await page.locator('#language-options input[value="es"]').check();
		const spanish = await assertResults(page, filtersWith({ from: '2024-01-01', to: '2024-12-31', hasLinks: true, languages: ['es'] }));
		assert(spanish.shown > 0 && spanish.shown < linked.shown, `language: ${linked.shown} -> ${spanish.shown}`);
		await page.locator('#language-options input[value="en"]').check();
		const either = await assertResults(page, filtersWith({ from: '2024-01-01', to: '2024-12-31', hasLinks: true, languages: ['es', 'en'] }));
		assert(either.shown > spanish.shown, `a second language should widen the results: ${spanish.shown} -> ${either.shown}`);
		await page.fill('#date-from', ''); // an emptied date means no limit
		await assertResults(page, filtersWith({ to: '2024-12-31', hasLinks: true, languages: ['es', 'en'] }));
		assert((await chipNames(page)).includes('Remove filter: Posted to 31 Dec 2024'), `chips: ${await chipNames(page)}`);
	});

	check('a year of more than four digits in a date field is brought back to 9999, so the field never shows a value the filter ignores', async ({ page, files }) => {
		await loadBig(page, files);
		// What the browser's own year part leaves in the field after a fifth digit, as the field changes: { typed, shown } are the
		// value the field held when the change event began and the value it holds when the page was done with the event.
		const set = (id, value) =>
			page.evaluate(
				([field, wanted]) => {
					const input = document.getElementById(field);
					input.value = wanted;
					const typed = input.value;
					input.dispatchEvent(new Event('input', { bubbles: true }));
					input.dispatchEvent(new Event('change', { bubbles: true }));
					return { typed, shown: input.value };
				},
				[id, value],
			);
		const first = await set('date-from', '12345-06-07');
		assert(first.typed === '12345-06-07', `this browser does not keep a five-digit year in a date field (it kept "${first.typed}"), so the check cannot make the case`);
		let shown = await page.inputValue('#date-from');
		assert(shown === '9999-06-07' && first.shown === shown, `the "from" field reads "${shown}" after a five-digit year, expected 9999-06-07: the year brought back to 9999, the month and day kept`);
		await assertResults(page, filtersWith({ from: '9999-06-07' }));
		await assertControls(page, filtersWith({ from: '9999-06-07' }));
		assert((await chipNames(page)).join('|') === 'Remove filter: Posted from 7 Jun 9999', `chips: ${await chipNames(page)}`);
		await set('date-from', '');
		const last = await set('date-to', '275760-09-13'); // the latest date the field can hold
		assert(last.typed === '275760-09-13', `the field kept "${last.typed}" instead of a six-digit year`);
		shown = await page.inputValue('#date-to');
		assert(shown === '9999-09-13', `the "to" field reads "${shown}" after a six-digit year, expected 9999-09-13`);
		await assertResults(page, filtersWith({ to: '9999-09-13' }));
		await assertControls(page, filtersWith({ to: '9999-09-13' }));
		await set('date-to', '2024-02-30'); // not a day at all: the field empties itself, and the filter is empty too
		await assertResults(page, filtersWith());
		await assertControls(page, filtersWith());
	});

	check('a folder id that the file does not list is shown as the id: on the row, in the panel, in the chip and as a group', async ({ page, files }) => {
		await chooseFile(page, files.folderGap);
		await waitForRows(page, 5);
		const chips = await page.$$eval('#list .bookmark', (rows) => Object.fromEntries(rows.map((row) => [row.dataset.id, [...row.querySelectorAll('.folder-chip')].map((chip) => chip.textContent)])));
		assert(JSON.stringify(chips) === JSON.stringify({ f1: ['Listed folder'], f2: ['404'], f3: ['Listed folder', '404'], f4: [], f5: [] }), `the folder chips on the rows are ${JSON.stringify(chips)}`);
		const options = await optionRows(page, 'folder');
		assert(JSON.stringify(options.map((option) => [option.value, option.label, option.count])) === JSON.stringify([['', 'All', null], ['601', 'Listed folder', '2'], ['404', '404', '2'], ['none', 'No folder', '2']]), `the folder options are ${JSON.stringify(options.map((option) => [option.value, option.label, option.count]))}`);
		await page.locator('#folder-options input[value="404"]').check();
		await waitForResultLine(page, 2, 5);
		assert((await chipNames(page)).join('|') === 'Remove filter: Folder 404' && (await rowIds(page)).join() === 'f2,f3', `choosing the folder gives chips ${await chipNames(page)} and rows ${await rowIds(page)}`);
		await page.locator('#folder-options input[value=""]').check();
		await page.selectOption('#group-by', 'folder');
		const labels = await page.$$eval('#list h2 .group-label', (nodes) => nodes.map((node) => node.textContent));
		assert(JSON.stringify(labels) === JSON.stringify(['404', 'Listed folder', 'No folder']), `grouped by folder the groups are ${JSON.stringify(labels)}`);
	});

	check('every active filter has a chip; removing a chip removes only that filter and restores the results', async ({ page, files }) => {
		await loadBig(page, files);
		const folder = BIG.folders[0];
		let filters = filtersWith({ search: 'notes', folder: folder.id, authors: ['alice', 'grace'], kinds: ['reply'], media: ['photo'], hasLinks: true, languages: ['en'], from: '2022-01-01', to: '2025-12-31' });
		await page.fill('#search', 'notes');
		await page.locator(`#folder-options input[value="${folder.id}"]`).check();
		await page.locator('#author-options input[value="alice"]').check();
		await page.locator('#author-options input[value="grace"]').check();
		await page.locator('#kind-options input[value="reply"]').check();
		await page.locator('#media-options input[value="photo"]').check();
		await page.locator('#has-links').check();
		await page.locator('#language-options input[value="en"]').check();
		await page.fill('#date-from', '2022-01-01');
		await page.fill('#date-to', '2025-12-31');
		await assertResults(page, filters);
		await assertControls(page, filters);
		const expectedChips = [
			'Remove filter: Search notes',
			`Remove filter: Folder ${folder.name}`,
			'Remove filter: Author Alice Archer',
			'Remove filter: Author Grace Ünder',
			'Remove filter: Type Replies',
			'Remove filter: Media Photo',
			'Remove filter: Has links',
			'Remove filter: Language English',
			'Remove filter: Posted 1 Jan 2022 to 31 Dec 2025',
		];
		assert(JSON.stringify(await chipNames(page)) === JSON.stringify(expectedChips), `chips are ${JSON.stringify(await chipNames(page))}`);
		assert((await page.locator('#clear-filters').isEnabled()) && (await visible(page, '#chips-clear')), '"Clear all" is missing while filters are active');

		const removals = [
			[`Remove filter: Folder ${folder.name}`, { folder: null }],
			['Remove filter: Language English', { languages: [] }],
			['Remove filter: Search notes', { search: '' }],
			['Remove filter: Author Alice Archer', { authors: ['grace'] }],
			['Remove filter: Posted 1 Jan 2022 to 31 Dec 2025', { from: null, to: null }],
			['Remove filter: Media Photo', { media: [] }],
			['Remove filter: Has links', { hasLinks: false }],
			['Remove filter: Type Replies', { kinds: [] }],
			['Remove filter: Author Grace Ünder', { authors: [] }],
		];
		let remaining = expectedChips.length;
		for (const [name, change] of removals) {
			await page.getByRole('button', { name, exact: true }).click();
			filters = { ...filters, ...change };
			remaining -= 1;
			await assertResults(page, filters);
			await assertControls(page, filters);
			assert((await page.locator('#chips .filter-chip').count()) === remaining, `${remaining} chips expected after removing "${name}", found ${await page.locator('#chips .filter-chip').count()}`);
			assert(await page.evaluate(() => document.activeElement !== document.body), `focus was lost after removing "${name}"`);
		}
		assert(!(await visible(page, '#chips')) && (await page.locator('#clear-filters').isDisabled()), 'chips or an enabled "Clear all filters" are left');
		await waitForResultLine(page, 1000, 1000);
	});

	check('"Clear all filters" (panel and chip row) resets every control and restores all bookmarks', async ({ page, files }) => {
		await loadBig(page, files);
		const folder = BIG.folders[1];
		const apply = async () => {
			await page.fill('#search', 'cafe');
			await page.locator(`#folder-options input[value="${folder.id}"]`).check();
			await page.locator('#author-options input[value="kofi"]').check();
			await page.fill('#author-find', 'ko');
			await page.locator('#has-links').check();
			await page.fill('#date-to', '2025-06-30');
			await assertResults(page, filtersWith({ search: 'cafe', folder: folder.id, authors: ['kofi'], hasLinks: true, to: '2025-06-30' }));
		};
		for (const button of ['#clear-filters', '#chips-clear']) {
			await apply();
			await page.click(button);
			await assertResults(page, filtersWith());
			await assertControls(page, filtersWith());
			assert((await page.inputValue('#author-find')) === '', `${button} left the author finder filled`);
			assert(!(await visible(page, '#chips')) && (await page.locator('#clear-filters').isDisabled()), `${button} left chips or an enabled Clear button`);
			await assertFocus(page, '#result-count', button);
		}
	});

	check('no matches shows a message with "Clear all filters"', async ({ page, files }) => {
		await loadBig(page, files);
		await page.fill('#search', 'qqqzzzxxx');
		await waitForResultLine(page, 0, 1000);
		assert(await visible(page, '#no-results'), 'no "no results" message');
		assert((await text(page, '#no-results')).includes('No bookmarks match these filters.'), `message reads "${await text(page, '#no-results')}"`);
		assert((await rowCount(page)) === 0 && !(await visible(page, '#list-end')), 'rows or "Show more" still shown');
		assert(await visible(page, '#filters'), 'the panel went away with the results');
		await page.click('#no-results-clear');
		await waitForResultLine(page, 1000, 1000);
		await waitForRows(page, 100);
		assert(!(await visible(page, '#no-results')) && (await page.inputValue('#search')) === '', 'the message or the search text is still there');
	});

	check('changing a filter while scrolled down shows the new results from their top', async ({ page, files }) => {
		await loadBig(page, files);
		await page.evaluate(() => window.scrollTo(0, 4000));
		assert((await page.evaluate(() => window.scrollY)) > 3000, 'the page did not scroll down');
		await page.locator('#kind-options input[value="reply"]').check();
		const want = await assertResults(page, filtersWith({ kinds: ['reply'] }));
		const top = await page.locator('#results').evaluate((node) => node.getBoundingClientRect().top);
		assert(want.shown > 100 && Math.abs(top) < 2, `the results start ${Math.round(top)}px from the top of the screen`);
		await assertFocus(page, '#kind-options input[value="reply"]', 'ticking a type while scrolled down');
	});

	check('options with no results are dimmed, not removed and not disabled', async ({ page, files }) => {
		await loadBig(page, files);
		const before = {};
		for (const [group] of [...FACET_GROUPS, ['author']]) before[group] = (await optionRows(page, group)).map((row) => row.value);
		await page.fill('#search', 'ñandú'); // Spanish: the other languages should drop to 0
		const want = await assertResults(page, filtersWith({ search: 'ñandú' }));
		const zero = Object.entries(want.facets.languages).filter(([, count]) => count === 0).map(([code]) => code);
		assert(zero.length >= 2 && want.shown > 0, `this search gives ${zero.length} empty languages`);
		const languages = await optionRows(page, 'language');
		for (const code of zero) assert(languages.find((row) => row.value === code)?.dimmed === true, `the empty language "${code}" is not dimmed`);
		assert(languages.some((row) => !row.dimmed), 'every language is dimmed');
		for (const [group] of [...FACET_GROUPS, ['author']]) assert(sameList((await optionRows(page, group)).map((row) => row.value), before[group]), `${group} options were added or removed`);
		// An empty option stays usable: choosing it gives no results rather than being blocked.
		await page.locator(`#language-options input[value="${zero[0]}"]`).check();
		await waitForResultLine(page, 0, 1000);
		assert(await visible(page, '#no-results'), 'choosing an empty option did not show the "no results" message');
	});

	check('author finder: 50 at most with a note, the most bookmarks first, narrows as you type, selected first; focus stays', async ({ page, files }) => {
		await chooseFile(page, files.authors);
		await waitForRows(page, 100);
		await waitForResultLine(page, AUTHORS_TOTAL, AUTHORS_TOTAL);
		const order = logic.facetCounts(AUTHORS_DATA.items, filtersWith()).authors; // by number of bookmarks, then by name: what the list is meant to follow
		const listed = () => page.locator('#author-options input').evaluateAll((nodes) => nodes.map((node) => node.value));
		assert((await listed()).length === 50, `${(await listed()).length} authors listed, expected 50`);
		assert((await text(page, '#author-note')) === '70 more, keep typing to narrow', `note reads "${await text(page, '#author-note')}"`);
		const wanted = order.slice(0, 50).map((author) => author.handle);
		const alphabetical = Array.from({ length: 50 }, (_, i) => writerHandle(i));
		assert(JSON.stringify(wanted) !== JSON.stringify(alphabetical) && wanted.includes(writerHandle(119)) && !alphabetical.includes(writerHandle(119)), 'the file does not give a most-bookmarks order that differs from the alphabetical one beyond the first 50 authors');
		assert(JSON.stringify(await listed()) === JSON.stringify(wanted), `the 50 listed are ${JSON.stringify((await listed()).slice(0, 12))}..., expected the 50 with the most bookmarks, most first: ${JSON.stringify(wanted.slice(0, 12))}...`);
		await page.locator('#author-find').click();
		await page.keyboard.type('writer11');
		const narrowed = await listed();
		assert(JSON.stringify(narrowed) === JSON.stringify(order.filter((author) => author.handle.startsWith('writer11')).map((author) => author.handle)) && narrowed.length === 10, `narrowed list is ${JSON.stringify(narrowed)}`);
		assert(!(await visible(page, '#author-note')), 'the "more" note is still shown for 10 authors');
		await assertFocus(page, '#author-find', 'typing in the author finder');
		assert((await page.inputValue('#author-find')) === 'writer11', 'the finder lost typed text');

		const only = AUTHORS_DATA.items.filter((item) => item.x.handle === 'writer115');
		assert(only.length === 1, 'the file gives writer115 more than one bookmark');
		await page.locator('#author-options input[value="writer115"]').check();
		await waitForResultLine(page, 1, AUTHORS_TOTAL);
		await assertFocus(page, '#author-options input[value="writer115"]', 'ticking an author');
		assert((await rowIds(page)).join() === String(only[0].id), `rows: ${await rowIds(page)}`);
		await page.keyboard.press('Space'); // keyboard: untick it again
		await waitForResultLine(page, AUTHORS_TOTAL, AUTHORS_TOTAL);
		await assertFocus(page, '#author-options input[value="writer115"]', 'unticking an author with the keyboard');
		await page.keyboard.press('Space');
		await waitForResultLine(page, 1, AUTHORS_TOTAL);

		await page.fill('#author-find', ''); // every author again; the ticked one comes first, then the most bookmarks
		const first = await page.locator('#author-options input').first().evaluate((node) => ({ value: node.value, checked: node.checked }));
		assert(first.value === 'writer115' && first.checked, `first author is ${JSON.stringify(first)}, expected the selected writer115`);
		assert((await page.locator('#author-options input').count()) === 50, 'not 50 authors after clearing the finder');
		const followed = (await listed()).slice(1, 4);
		assert(JSON.stringify(followed) === JSON.stringify(wanted.slice(0, 3)), `after the selected author come ${JSON.stringify(followed)}, expected the ones with the most bookmarks ${JSON.stringify(wanted.slice(0, 3))}`);
		await page.fill('#author-find', 'nobody-has-this-name');
		assert((await visible(page, '#author-note')) && (await text(page, '#author-note')) === 'No authors match.', 'no "No authors match." note for an unmatched author search');
	});

	check('author finder: a selected author stays listed at the top when the finder no longer matches its name', async ({ page, files }) => {
		await chooseFile(page, files.authors);
		await waitForRows(page, 100);
		await page.fill('#author-find', 'writer115');
		await page.locator('#author-options input[value="writer115"]').check();
		await waitForResultLine(page, 1, AUTHORS_TOTAL);
		const state = () =>
			page.evaluate(() => ({
				values: [...document.querySelectorAll('#author-options input')].map((node) => node.value),
				checked: [...document.querySelectorAll('#author-options input:checked')].map((node) => node.value),
				note: document.getElementById('author-note').checkVisibility() ? document.getElementById('author-note').textContent : null,
				chips: [...document.querySelectorAll('#chips .filter-chip')].map((node) => node.getAttribute('aria-label')),
			}));
		await page.fill('#author-find', 'writer0'); // writer115 does not match this, and 100 others do
		let now = await state();
		assert(now.values[0] === 'writer115' && now.checked.join() === 'writer115', `with the finder on "writer0" the list starts ${JSON.stringify(now.values.slice(0, 3))} with ${JSON.stringify(now.checked)} ticked, expected the selected writer115 first`);
		assert(now.values.length === 50 && now.values.slice(1).every((value) => value.startsWith('writer0')), `the rest of the list is not the matching authors: ${JSON.stringify(now.values.slice(1, 6))}`);
		assert(now.note === '51 more, keep typing to narrow', `the note reads ${JSON.stringify(now.note)}, expected "51 more, keep typing to narrow" (100 match, 49 listed after the selected one)`);
		assert(now.chips.join() === 'Remove filter: Author Writer 115' && (await text(page, '#result-count')) === `1 of ${number(AUTHORS_TOTAL)} bookmarks`, `the chip or the results changed: ${JSON.stringify(now.chips)}`);
		await page.fill('#author-find', 'nobody-has-this-name');
		now = await state();
		assert(now.values.join() === 'writer115' && now.note === 'No authors match.', `with nothing matching the finder the list is ${JSON.stringify(now)}, expected only the selected author and the note`);
		await page.click('#author-options input[value="writer115"]'); // it can be unticked from there
		await waitForResultLine(page, AUTHORS_TOTAL, AUTHORS_TOTAL);
	});

	check('ticking, choosing and typing in the panel never moves focus away from the control', async ({ page, files }) => {
		await loadBig(page, files);
		const folder = BIG.folders[2];
		const steps = [
			[`#folder-options input[value="${folder.id}"]`, 'choosing a folder'],
			['#author-options input[value="mateo"]', 'ticking an author'],
			['#kind-options input[value="quote"]', 'ticking a type'],
			['#media-options input[value="video"]', 'ticking a media kind'],
			['#has-links', 'ticking "Has links"'],
			['#language-options input[value="en"]', 'ticking a language'],
		];
		for (const [selector, what] of steps) {
			await page.locator(selector).focus();
			await page.keyboard.press('Space');
			assert(await page.locator(selector).isChecked(), `${what} did not select it`);
			await page.waitForTimeout(60);
			await assertFocus(page, selector, what);
		}
		await page.locator('#date-from').fill('2023-01-01');
		await assertFocus(page, '#date-from', 'filling the "from" date');
		await page.locator('#date-to').fill('2025-12-31');
		await assertFocus(page, '#date-to', 'filling the "to" date');
		await page.locator('#search').click();
		await page.keyboard.type('a');
		await page.waitForTimeout(400);
		await assertFocus(page, '#search', 'typing a search');
		await assertResults(page, filtersWith({ folder: folder.id, authors: ['mateo'], kinds: ['quote'], media: ['video'], hasLinks: true, languages: ['en'], from: '2023-01-01', to: '2025-12-31', search: 'a' }));
	});

	check('opening another file resets the filters and rebuilds the panel for the new file', async ({ page, files }) => {
		await loadBig(page, files);
		await page.fill('#search', 'cafe');
		await page.locator(`#folder-options input[value="${BIG.folders[0].id}"]`).check();
		await page.locator('#author-options input[value="alice"]').check();
		await page.fill('#author-find', 'ali');
		await page.fill('#date-from', '2024-01-01');
		await waitForResultLine(page, expectedFor(filtersWith({ search: 'cafe', folder: BIG.folders[0].id, authors: ['alice'], from: '2024-01-01' })).shown, 1000);
		await page.click('#open-another');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await waitForResultLine(page, 30, 30);
		await assertControls(page, filtersWith());
		assert((await page.inputValue('#author-find')) === '' && !(await visible(page, '#chips')) && (await page.locator('#clear-filters').isDisabled()), 'filter text, chips or the Clear button survived the new file');
		const want = await assertResults(page, filtersWith(), SMALL_DATA);
		assert(JSON.stringify(want.ids) === JSON.stringify(await rowIds(page)), 'rows are not the new file');
		const languages = (await optionRows(page, 'language')).map((row) => row.value);
		assert(sameList(languages, Object.keys(logic.facetCounts(SMALL_DATA.items, filtersWith()).languages)), `language options ${JSON.stringify(languages)} are not the new file's`);
		const authors = (await optionRows(page, 'author')).map((row) => row.value);
		assert(sameList(authors, logic.facetCounts(SMALL_DATA.items, filtersWith()).authors.map((author) => author.handle)), 'author options are not the new file\'s');
		// A pending search from the old file must not be applied to the new one.
		await page.fill('#search', 'cafe');
		await page.click('#open-another');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await page.waitForTimeout(400);
		assert((await text(page, '#result-count')) === '30 of 30 bookmarks' && (await page.inputValue('#search')) === '', 'a search typed before opening another file was applied to it');
	});

	check('a failure while showing a file gives a plain message, keeps the chooser reachable and the page usable', async ({ page, files, problems }) => {
		await breakLogic(page, 'groupItems');
		await chooseFile(page, files.small);
		await assertFailureHandled(page, problems, 'opening a file');
		await assertWorksAgain(page, 'opening a file');
	});

	check('a failure after a filter change gives the same plain message and keeps the chooser reachable', async ({ page, files, problems }) => {
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await breakLogic(page, 'applyFilters');
		await page.locator('#kind-options input[value="reply"]').check();
		await assertFailureHandled(page, problems, 'a filter change');
		await assertWorksAgain(page, 'a filter change');
	});

	check('a failure after a grouping change gives the same plain message and keeps the chooser reachable', async ({ page, files, problems }) => {
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await breakLogic(page, 'groupItems');
		await page.selectOption('#group-by', 'author');
		await assertFailureHandled(page, problems, 'a grouping change');
		await assertWorksAgain(page, 'a grouping change');
	});

	check('a failure while loading more rows ("Show more bookmarks") gives the same plain message', async ({ page, files, problems }) => {
		await loadBig(page, files);
		await breakLogic(page, 'linkify'); // used for every row's text, so the next batch fails
		await page.click('#show-more');
		await assertFailureHandled(page, problems, 'loading more rows');
		await assertWorksAgain(page, 'loading more rows');
	});

	check('a failure while opening or closing a long text ("Show more") gives the same plain message', async ({ page, files, problems }) => {
		await loadBig(page, files);
		await page.locator('#list .text-toggle:visible').first().waitFor();
		await page.evaluate(() => {
			window.__getAttribute = Element.prototype.getAttribute;
			Element.prototype.getAttribute = function (name) {
				if (name === 'aria-expanded') throw new Error('forced failure for the check');
				return window.__getAttribute.call(this, name);
			};
		});
		await page.locator('#list .text-toggle:visible').first().click();
		await assertFailureHandled(page, problems, 'opening a text');
		await page.evaluate(() => (Element.prototype.getAttribute = window.__getAttribute));
		await page.click('#example'); // and the page still works once the cause is gone
		await page.locator(ROWS).first().waitFor();
		assert(await visible(page, '#viewer'), 'the example did not open after the failure');
	});

	// The two ways a draw can start without a click or a change event: the observer that asks for the next batch while the list is
	// scrolled, and the timer that applies the search after typing pauses. Each handler body must run guarded.
	check('a failure while scrolling in more rows (the observer) gives the same plain message and keeps the chooser reachable', async ({ page, files, problems }) => {
		await loadBig(page, files);
		await breakLogic(page, 'linkify'); // used for every row's text, so the next batch fails
		await page.locator('#list-end').scrollIntoViewIfNeeded(); // no button: the observer sees the end of the list and asks for the next batch
		await assertFailureHandled(page, problems, 'scrolling to the end of the list');
		await assertWorksAgain(page, 'scrolling to the end of the list');
	});

	check('a failure when typing pauses (the search timer) gives the same plain message and keeps the chooser reachable', async ({ page, files, problems }) => {
		await loadBig(page, files);
		await breakLogic(page, 'applyFilters');
		await page.fill('#search', 'cafe'); // one input event: the filters are applied after the pause
		await page.waitForTimeout(400); // well past the 150 ms pause
		await assertFailureHandled(page, problems, 'a search');
		await assertWorksAgain(page, 'a search');
	});
}
