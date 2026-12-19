// Checks at scale: a 5,000-bookmark file (thousands of authors, posts up to 20,000 characters) must load, filter, group,
// scroll and take typing without freezing, and one post made to be slow to read must not hold the page up. Each check measures in
// the page (timing.mjs) and asserts a generous guard; the measured numbers are printed under the result line.
import { SCALE_DATA, SCALE_COUNT, PATHOLOGICAL_ID, PATHOLOGICAL_TEXT } from './fixtures.mjs';
import { assert, number, filtersWith, expectedGroups, BATCH } from './expectations.mjs';
import { ROWS, rowCount, chooseFile, waitForRows, waitForResultLine, assertResults, loadBig, setGroup } from './ui.mjs';
import { installProbe, timeAction, armLoadTimer, loadTimes, timeTyping, scrollToEnd, batchCosts, mean, ms } from './timing.mjs';

const SCALE_LINE = `${number(SCALE_COUNT)} of ${number(SCALE_COUNT)} bookmarks`;
const FILTER_GUARD_MS = 500; // a filter change, from the event to the frame painted
const DEBOUNCE_MS = 150; // SEARCH_DELAY_MS in app.js
const GROUP_GUARD_MS = 1500; // Collapse all and Expand all over thousands of groups
// The longest gap between two frames while the page works. The tightest use is "Collapse all" over thousands of author groups:
// its gap was measured at 217 to 334 ms, so 500 ms leaves a margin of about 1.9x. If that check ever flakes, the fix is to draw
// the group headers in batches (as the rows are), not to raise this guard.
const FREEZE_MS = 500;
const LONG_TASK_MS = 300; // the longest single task while scrolling in batches
const ROW_GUARD_MS = 300; // one row made from the slowest text

async function loadScale(page, files) {
	await installProbe(page);
	await chooseFile(page, files.scale);
	await waitForRows(page, BATCH);
	await waitForResultLine(page, SCALE_COUNT, SCALE_COUNT);
}

export function scaleChecks(check) {
	check('scale: a 5,000-bookmark file shows its first rows and "5,000 of 5,000 bookmarks" within 5 seconds', async ({ page, files, note }) => {
		await installProbe(page);
		await armLoadTimer(page, SCALE_LINE);
		await chooseFile(page, files.scale);
		const times = await loadTimes(page);
		note(`from the file chosen: first rows ${ms(times.rows)}, "${SCALE_LINE}" ${ms(times.line)}, rows painted ${ms(times.painted)}`);
		assert(times.painted < 5000, `the first rows were painted ${Math.round(times.painted)} ms after the file was chosen, over 5 s`);
		assert(times.line < 5000, `the result line read "${SCALE_LINE}" ${Math.round(times.line)} ms after the file was chosen, over 5 s`);
		assert((await rowCount(page)) === BATCH, `${await rowCount(page)} rows after loading, expected ${BATCH}`);
	});

	check('scale: a folder, an author, a type or a link filter changes the results within 500 ms, measured in the page', async ({ page, files, note }) => {
		await loadScale(page, files);
		const folder = SCALE_DATA.folders[1].id;
		const author = (await page.locator('#author-options input').first().getAttribute('value')); // the author with the most bookmarks
		const steps = [
			['a folder', { click: `#folder-options input[value="${folder}"]` }, filtersWith({ folder })],
			['an author', { click: `#author-options input[value="${author}"]` }, filtersWith({ folder, authors: [author] })],
			['"Has links"', { click: '#has-links' }, filtersWith({ folder, authors: [author], hasLinks: true })],
			['the folder cleared', { click: '#folder-options input[value=""]' }, filtersWith({ authors: [author], hasLinks: true })],
			['the author cleared', { click: `#author-options input[value="${author}"]` }, filtersWith({ hasLinks: true })],
			['original posts only', { click: '#kind-options input[value="post"]' }, filtersWith({ hasLinks: true, kinds: ['post'] })],
		];
		const seen = [];
		for (const [what, action, filters] of steps) {
			const took = await timeAction(page, action);
			const want = await assertResults(page, filters, SCALE_DATA);
			seen.push(`${what} ${ms(took.frame)} (${number(want.shown)} results)`);
			assert(took.frame < FILTER_GUARD_MS, `choosing ${what} took ${Math.round(took.frame)} ms from the event to the next painted frame (the handlers returned after ${Math.round(took.sync)} ms), over ${FILTER_GUARD_MS} ms`);
			assert(took.gap < FREEZE_MS, `choosing ${what} left the page with no frame for ${Math.round(took.gap)} ms`);
		}
		note(`event to painted frame: ${seen.join('; ')}`);
	});

	check('scale: typing a search word updates the list within 500 ms of each pause in typing', async ({ page, files, note }) => {
		await loadScale(page, files);
		const word = 'cafe';
		const keys = await timeTyping(page, word, 450);
		assert(keys.length === word.length && keys.every((key) => key !== null), `${keys.filter((key) => key !== null).length} of ${word.length} keystrokes were followed by an update`);
		const after = keys.map((key) => key.painted - DEBOUNCE_MS); // the time after the page's own wait for typing to pause
		note(`per keystroke, input event to painted frame, less the ${DEBOUNCE_MS} ms debounce: ${keys.map((key, i) => `"${word.slice(0, i + 1)}" ${ms(after[i])}`).join(', ')}`);
		after.forEach((took, i) => assert(took < FILTER_GUARD_MS, `after typing "${word.slice(0, i + 1)}" the list was painted ${Math.round(took)} ms after the debounce, over ${FILTER_GUARD_MS} ms`));
		await assertResults(page, filtersWith({ search: word }), SCALE_DATA);
	});

	check('scale: grouping by author gives thousands of groups; "Collapse all" and "Expand all" each finish in 1.5 s and the page keeps answering', async ({ page, files, note }) => {
		await loadScale(page, files);
		const groups = expectedGroups({ group: 'author', data: SCALE_DATA });
		assert(groups.length > 3000, `the scale file gives only ${groups.length} author groups`);
		const grouped = await timeAction(page, { select: '#group-by', value: 'author' });
		const collapsed = await timeAction(page, { click: '#collapse-all' });
		const headers = await page.locator('#list h2').count();
		const expanded = await timeAction(page, { click: '#expand-all' });
		note(`${number(groups.length)} author groups; choosing the grouping ${ms(grouped.frame)} (longest gap between frames ${ms(grouped.gap)}); Collapse all ${ms(collapsed.frame)} (gap ${ms(collapsed.gap)}, ${number(headers)} headers drawn); Expand all ${ms(expanded.frame)} (gap ${ms(expanded.gap)})`);
		for (const [what, took] of [['choosing the grouping', grouped], ['Collapse all', collapsed], ['Expand all', expanded]]) {
			assert(took.frame < GROUP_GUARD_MS, `${what} took ${Math.round(took.frame)} ms from the click to the next painted frame, over ${GROUP_GUARD_MS} ms`);
			assert(took.gap < FREEZE_MS, `${what} left the page with no frame for ${Math.round(took.gap)} ms`); // Collapse all: 217 to 334 ms measured, guard 500 ms (see FREEZE_MS)
		}
		assert(headers === groups.length, `Collapse all drew ${headers} headers of ${groups.length}`);
		assert((await rowCount(page)) === BATCH, `${await rowCount(page)} rows after Expand all, expected ${BATCH}`);
	});

	check('scale: scrolling to the end of an ungrouped list loads every batch with no task over 300 ms', async ({ page, files, note }) => {
		await loadScale(page, files);
		const run = await scrollToEnd(page);
		note(`${run.batches} batches (${number(run.rows)} rows) in ${ms(run.ms)}; longest task the browser reported ${run.tasks === 0 ? 'none over 50 ms' : ms(run.longest)} (${run.tasks} over 50 ms); longest gap between frames ${ms(run.gap)}`);
		assert(run.rows === SCALE_COUNT, `${run.rows} rows after scrolling to the end, expected ${SCALE_COUNT}`);
		assert(run.longest < LONG_TASK_MS, `a task of ${Math.round(run.longest)} ms ran while scrolling, over ${LONG_TASK_MS} ms`);
		assert(run.gap < FREEZE_MS, `the page showed no frame for ${Math.round(run.gap)} ms while scrolling`);
	});

	check('scale: one batch of 100 rows, built and added or built with its clamps measured near the screen, costs well under a long task', async ({ page, files, note }) => {
		await loadScale(page, files);
		const far = await batchCosts(page); // the rows land far below the screen: built, not measured
		assert(far.rows === SCALE_COUNT && far.costs.length === SCALE_COUNT / BATCH - 1, `${far.costs.length} more batches gave ${far.rows} rows`);
		await page.reload();
		await loadScale(page, files);
		const near = await batchCosts(page, { atEnd: true }); // the rows land at the screen: built and measured
		assert(near.rows === SCALE_COUNT && near.costs.length === SCALE_COUNT / BATCH - 1, `${near.costs.length} more batches gave ${near.rows} rows`);
		const [farSync, farLayout, nearSync, nearLayout] = [far.costs.map((cost) => cost.sync), far.costs.map((cost) => cost.layout), near.costs.map((cost) => cost.sync), near.costs.map((cost) => cost.layout)];
		note(`${near.costs.length} batches of ${BATCH}: rows far from the screen: handler mean ${ms(mean(farSync))}, worst ${ms(Math.max(...farSync))} (with layout mean ${ms(mean(farLayout))}, worst ${ms(Math.max(...farLayout))}); rows at the screen, clamps measured: handler mean ${ms(mean(nearSync))}, worst ${ms(Math.max(...nearSync))} (with layout mean ${ms(mean(nearLayout))}, worst ${ms(Math.max(...nearLayout))}); ${number(near.measured)} of ${number(near.rows)} texts measured`);
		assert(Math.max(...farLayout) < LONG_TASK_MS && Math.max(...nearLayout) < LONG_TASK_MS, `a batch took ${Math.round(Math.max(...farLayout, ...nearLayout))} ms with its layout, over ${LONG_TASK_MS} ms`);
		assert(near.measured < near.rows * 0.5, `${near.measured} of ${near.rows} texts were measured while loading the list a batch at a time at its end: rows far from the screen are being measured too`);
	});

	check('loading a file counts the facets once, not once for the panel and again for the results', async ({ page, files, note }) => {
		await page.evaluate(() => {
			window.__facetCalls = 0;
			const original = BookmarkLogic.facetCounts;
			BookmarkLogic.facetCounts = (...args) => {
				window.__facetCalls += 1;
				return original(...args);
			};
		});
		await chooseFile(page, files.scale);
		await waitForRows(page, BATCH);
		await waitForResultLine(page, SCALE_COUNT, SCALE_COUNT);
		const calls = await page.evaluate(() => window.__facetCalls);
		note(`facetCounts calls while loading ${number(SCALE_COUNT)} bookmarks: ${calls}`);
		assert(calls === 1, `facetCounts was called ${calls} times while loading a file, expected 1`);
	});

	// The page's observer of the list end is called here with an entry of the check's own, as the browser would call it with one
	// that is a frame old.
	async function watchObservers(page, files) {
		await page.addInitScript(() => {
			// Remembers every IntersectionObserver the page makes, so the check can call an observer's callback itself.
			const Real = window.IntersectionObserver;
			window.__observers = [];
			window.IntersectionObserver = class extends Real {
				constructor(callback, options) {
					super(callback, options);
					window.__observers.push({ callback, observer: this, options });
				}
			};
		});
		await page.reload();
		await loadBig(page, files);
		await page.waitForTimeout(300);
		assert((await rowCount(page)) === BATCH, `${await rowCount(page)} rows before the check began`);
	}
	const STALE_ENTRY = () => {
		const mine = window.__observers.find((entry) => entry.options?.rootMargin === '0px 0px 600px 0px'); // the one watching the list end
		mine.callback([{ isIntersecting: true, target: document.getElementById('list-end'), intersectionRatio: 1 }], mine.observer);
	};

	check('the list end loads a batch only while it is really near the screen, whatever an observer entry says', async ({ page, files }) => {
		await watchObservers(page, files);
		const far = await page.evaluate(() => document.getElementById('list-end').getBoundingClientRect().top - innerHeight);
		assert(far > 1500, `the end of the list is only ${Math.round(far)}px below the screen`);
		await page.evaluate(STALE_ENTRY); // says "intersecting", and the list end is far below the screen
		await page.waitForTimeout(300);
		assert((await rowCount(page)) === BATCH, `a stale "intersecting" entry added a batch: ${await rowCount(page)} rows, expected ${BATCH}`);
		await page.locator('#list-end').scrollIntoViewIfNeeded(); // and with the list end really near, the observer still loads the next batch
		await waitForRows(page, 2 * BATCH);
	});

	check('a group closed and opened again in one frame gets no extra batch from the observer entry made while it was closed', async ({ page, files }) => {
		await watchObservers(page, files);
		await setGroup(page, 'folder');
		assert((await rowCount(page)) === BATCH, `${await rowCount(page)} rows after grouping, expected ${BATCH}`);
		await page.evaluate(() => {
			const header = document.querySelector('#list h2 > button');
			header.click(); // closed: the list is short, and its end is on the screen
			header.click(); // opened: the first 100 rows are back, and the end is far below again
		});
		await page.evaluate(STALE_ENTRY); // the entry from the moment between, reaching the page now
		await page.waitForTimeout(300);
		assert((await rowCount(page)) === BATCH, `an entry from before the group was opened again added a batch: ${await rowCount(page)} rows, expected ${BATCH}`);
	});

	check('scale: a post made of thousands of "https://[" renders its row in under 300 ms', async ({ page, files, note }) => {
		await installProbe(page);
		await armLoadTimer(page, '2 of 2 bookmarks');
		await chooseFile(page, files.pathological);
		const times = await loadTimes(page);
		const linkify = await page.evaluate((text) => {
			const start = performance.now();
			const segments = BookmarkLogic.linkify(text);
			return { ms: performance.now() - start, segments: segments.length };
		}, PATHOLOGICAL_TEXT);
		note(`${number(PATHOLOGICAL_TEXT.length)} characters: file chosen to rows painted ${ms(times.painted)}; linkify alone ${ms(linkify.ms)}`);
		const row = page.locator(`${ROWS}[data-id="${PATHOLOGICAL_ID}"] .post-text`);
		assert((await row.textContent()) === PATHOLOGICAL_TEXT && (await row.locator('a').count()) === 0, 'the post is not shown as plain text, in full');
		assert(linkify.segments === 1, `linkify gave ${linkify.segments} segments for a text with no address`);
		assert(times.painted < ROW_GUARD_MS, `the file with the post was painted ${Math.round(times.painted)} ms after it was chosen, over ${ROW_GUARD_MS} ms`);
		assert(linkify.ms < ROW_GUARD_MS, `linkify took ${Math.round(linkify.ms)} ms on the post, over ${ROW_GUARD_MS} ms`);
	});
}
