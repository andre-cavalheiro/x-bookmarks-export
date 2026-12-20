// Helpers that drive and read the page: waiting for rows, reading the list, the filter panel, the group and sort controls,
// and forcing a failure inside BookmarkLogic.
import { BIG_DATA } from './fixtures.mjs';
import { assert, number, sameList, expectedFor, BATCH } from './expectations.mjs';

export const ROWS = '#list .bookmark';
export const rowCount = (page) => page.locator(ROWS).count();
export const visible = (page, selector) => page.locator(selector).isVisible();
export const text = (page, selector) => page.locator(selector).innerText();

// A new window size; media-query listeners run with the next frame, before it is painted, so this waits for two.
export async function resize(page, width, height = 900) {
	await page.setViewportSize({ width, height });
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

export async function chooseFile(page, path) {
	await page.setInputFiles('#file-input', path);
}

export async function waitForRows(page, count) {
	await page.waitForFunction((n) => document.querySelectorAll('#list .bookmark').length === n, count, { timeout: 10000 });
}

export async function waitForMessage(page) {
	await page.locator('#load-message').waitFor({ state: 'visible', timeout: 10000 });
	return text(page, '#load-message');
}

export async function waitForResultLine(page, shown, total) {
	const wanted = `${number(shown)} of ${number(total)} ${total === 1 ? 'bookmark' : 'bookmarks'}`;
	try {
		await page.waitForFunction((line) => document.getElementById('result-count').textContent === line, wanted, { timeout: 10000 });
	} catch {
		throw new Error(`the result line reads "${await text(page, '#result-count')}", expected "${wanted}"`);
	}
}

export const rowIds = (page) => page.$$eval(ROWS, (nodes) => nodes.map((node) => node.dataset.id));

export async function optionRows(page, group) {
	return page.$$eval(`#${group}-options .option`, (nodes) =>
		nodes.map((node) => {
			const input = node.querySelector('input');
			return { value: input.value, label: node.querySelector('.option-text').textContent, count: node.querySelector('.option-count')?.textContent ?? null, dimmed: node.classList.contains('is-empty'), disabled: input.disabled };
		}),
	);
}

export const FACET_GROUPS = [['folder', 'folders'], ['kind', 'kinds'], ['media', 'media'], ['language', 'languages']];

// Every option shows the count facetCounts gives, and is dimmed exactly when that count is 0 (never disabled).
async function assertCounts(page, facets) {
	for (const [group, key] of FACET_GROUPS) {
		const rows = await optionRows(page, group);
		assert(rows.length > 0, `no ${group} options`);
		for (const row of rows) {
			assert(!row.disabled, `the ${group} option "${row.label}" is disabled`);
			if (row.count === null) continue; // the folder "All"
			const expected = Object.hasOwn(facets[key], row.value) ? facets[key][row.value] : 0;
			assert(row.count === number(expected), `${group} "${row.label}" shows ${row.count}, expected ${expected}`);
			assert(row.dimmed === (expected === 0), `${group} "${row.label}" has ${expected} results and is ${row.dimmed ? '' : 'not '}dimmed`);
		}
	}
	const authors = await optionRows(page, 'author');
	const expectedAuthors = new Map(facets.authors.map((author) => [author.handle, author.count]));
	for (const row of authors) {
		assert(row.count === number(expectedAuthors.get(row.value)), `author "${row.label}" shows ${row.count}, expected ${expectedAuthors.get(row.value)}`);
		assert(row.dimmed === (expectedAuthors.get(row.value) === 0) && !row.disabled, `author "${row.label}" is dimmed or disabled wrongly`);
	}
}

// The result line, the rows and every option count agree with what logic.js says for these filters.
export async function assertResults(page, filters, data = BIG_DATA) {
	const want = expectedFor(filters, data);
	await waitForResultLine(page, want.shown, want.total);
	const ids = await rowIds(page);
	assert(JSON.stringify(ids.slice(0, 100)) === JSON.stringify(want.ids), `the rows are not the expected first ${want.ids.length} of ${want.shown}`);
	if (want.shown < 100) assert(ids.length === want.shown, `${ids.length} rows shown, expected ${want.shown}`);
	await assertCounts(page, want.facets);
	return want;
}

// The panel's controls show exactly these filters.
export async function assertControls(page, filters) {
	const ui = await page.evaluate(() => {
		const checked = (name) => [...document.querySelectorAll(`#filters input[name="${name}"]:checked`)].map((input) => input.value);
		const value = (id) => document.getElementById(id).value;
		return { search: value('search'), folder: checked('folder'), authors: checked('author'), kinds: checked('kind'), media: checked('media'), languages: checked('language'), hasLinks: document.getElementById('has-links').checked, from: value('date-from'), to: value('date-to') };
	});
	assert(ui.search === filters.search, `the search box holds "${ui.search}", expected "${filters.search}"`);
	assert(sameList(ui.folder, [filters.folder ?? '']), `folder selection is ${JSON.stringify(ui.folder)}, expected ${JSON.stringify(filters.folder ?? '')}`);
	for (const [key, value] of [['authors', ui.authors], ['kinds', ui.kinds], ['media', ui.media], ['languages', ui.languages]]) assert(sameList(value, filters[key]), `${key} checked: ${JSON.stringify(value)}, expected ${JSON.stringify(filters[key])}`);
	assert(ui.hasLinks === filters.hasLinks, `has links is ${ui.hasLinks}`);
	assert(ui.from === (filters.from ?? '') && ui.to === (filters.to ?? ''), `dates are "${ui.from}" to "${ui.to}"`);
}

export const chipNames = (page) => page.locator('#chips .filter-chip').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));

export async function assertFocus(page, selector, after) {
	const ok = await page.locator(selector).evaluate((node) => node === document.activeElement);
	if (!ok) throw new Error(`focus left ${selector} after ${after} (now on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)})`);
}

export async function loadBig(page, files) {
	await chooseFile(page, files.big);
	await waitForRows(page, 100);
	await waitForResultLine(page, 1000, 1000);
}

// After a forced failure: the plain message, the chooser reachable, nothing half-built, a page that is not blank, and the
// error logged once (and removed from `problems`, since it is expected).
export async function assertFailureHandled(page, problems, what) {
	const message = await waitForMessage(page);
	assert(message === 'Something went wrong showing this file. Try another file, or reload the page.', `${what}: message reads "${message}"`);
	assert((await visible(page, '#drop-zone')) && (await page.locator('#choose-file').isEnabled()), `${what}: the chooser is not reachable after the failure`);
	assert(!(await visible(page, '#viewer')) && (await rowCount(page)) === 0, `${what}: a half-built list is left on the page`);
	assert((await page.evaluate(() => document.body.innerText.trim().length)) > 50, `${what}: the page is blank`);
	const logged = problems.filter((problem) => problem.startsWith('console error:') && problem.includes('forced failure for the check'));
	assert(logged.length === 1, `${what}: expected the error to be logged once as a console error, found ${logged.length}`);
	problems.splice(0, problems.length, ...problems.filter((problem) => !logged.includes(problem))); // expected, so it does not fail the check
}

// Makes BookmarkLogic[name] throw, until restored; returns nothing. The page calls BookmarkLogic.* at the moment it needs it.
export const breakLogic = (page, name) =>
	page.evaluate((fn) => {
		window.__original = { fn, original: BookmarkLogic[fn] };
		BookmarkLogic[fn] = () => {
			throw new Error('forced failure for the check');
		};
	}, name);

const restoreLogic = (page) =>
	page.evaluate(() => {
		BookmarkLogic[window.__original.fn] = window.__original.original;
	});

export async function assertWorksAgain(page, what) {
	await restoreLogic(page);
	await page.click('#example'); // and the page still works once the cause is gone
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
	assert((await visible(page, '#viewer')) && !(await visible(page, '#load-message')), `${what}: the example did not open after the failure`);
}

// The list as it is in the page: one entry per group section, with its header (if any) and the ids of its rows.
export const listShape = (page) =>
	page.$$eval('#list > .group', (sections) =>
		sections.map((section) => {
			const toggle = section.querySelector(':scope > h2 > button');
			return {
				label: toggle?.querySelector('.group-label')?.textContent ?? null,
				count: toggle?.querySelector('.group-count')?.textContent ?? null,
				text: toggle?.textContent ?? null,
				expanded: toggle?.getAttribute('aria-expanded') ?? null,
				ids: [...section.querySelectorAll('.bookmark')].map((row) => row.dataset.id),
			};
		}),
	);

export function assertShape(shape, expected, what) {
	const brief = (value) => JSON.stringify(value).slice(0, 360);
	const seen = shape.map(({ label, count, expanded }) => ({ label, count, expanded: expanded === 'true' }));
	const want = expected.headers.map(({ label, count, expanded }) => ({ label, count: number(count), expanded }));
	assert(JSON.stringify(seen) === JSON.stringify(want), `${what}: the headers are ${brief(seen)}, expected ${brief(want)}`);
	shape.forEach((section, i) => {
		assert(section.text === `${section.label} · ${section.count}`, `${what}: the header of "${section.label}" reads "${section.text}"`);
		assert(JSON.stringify(section.ids) === JSON.stringify(expected.rows[i]), `${what}: the rows of "${section.label}" are ${brief(section.ids)}, expected ${brief(expected.rows[i])}`);
	});
}

// Waits until the page holds as many rows as expected (the next batch may arrive from scrolling), then compares.
export async function assertListIs(page, expected, what) {
	try {
		await page.waitForFunction((n) => document.querySelectorAll('#list .bookmark').length === n, expected.total, { timeout: 10000 });
	} catch {
		throw new Error(`${what}: ${await rowCount(page)} rows are shown, expected ${expected.total}`);
	}
	assertShape(await listShape(page), expected, what);
}

// Asks for more rows until there are none left (the page's own button, clicked from the page so a batch that arrives
// meanwhile from scrolling cannot make the click miss).
export async function loadAllRows(page) {
	for (let batches = 0; batches < 200; batches += 1) {
		if (await page.evaluate(() => document.getElementById('list-end').hidden)) return;
		await page.evaluate(() => document.getElementById('show-more').click());
	}
	throw new Error('rows keep coming');
}

export const setGroup = (page, key) => page.selectOption('#group-by', key);
export const setSort = (page, key) => page.selectOption('#sort-by', key);
export const groupHeader = (page, index) => page.locator('#list h2 > button').nth(index);

// The first rows are the ungrouped order logic.js gives, in one section with no header.
export async function assertUngrouped(page, ids, what) {
	const shape = await listShape(page);
	assert(shape.length === 1 && shape[0].label === null, `${what}: expected one section without a header, found ${shape.length} sections (${shape.map((s) => s.label)})`);
	assert(JSON.stringify(shape[0].ids.slice(0, BATCH)) === JSON.stringify(ids.slice(0, BATCH)), `${what}: the first rows are not in the expected order`);
}
