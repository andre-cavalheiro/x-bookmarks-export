// Checks for phones and narrow windows: the "Filters" button and the panel behind it, no sideways scrolling, the header
// summary wrapping between its parts, and touch targets of at least 44px.
import { assert, filtersWith } from './expectations.mjs';
import { ROWS, text, chooseFile, waitForRows, waitForResultLine, loadBig, setGroup, resize, assertResults, assertFocus, chipNames } from './ui.mjs';
import { keepIt } from './storage.mjs';
import { installMeasure } from './measure.mjs';

const BREAKPOINT = 880; // at this width and below the filter panel sits behind the "Filters" button

async function openExample(page) {
	await page.click('#example');
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
}

// What the "Filters" button and the panel show now.
const panelState = (page) =>
	page.evaluate(() => {
		const toggle = document.getElementById('filters-toggle');
		const panel = document.getElementById('filters');
		const search = document.getElementById('search');
		const before = document.activeElement;
		search.focus({ preventScroll: true }); // a control behind a collapsed panel must not take focus
		const focusable = document.activeElement === search;
		if (before !== null && before !== document.body) before.focus({ preventScroll: true });
		else search.blur();
		const box = (node) => node.getBoundingClientRect().toJSON();
		return {
			toggleShown: toggle?.checkVisibility() ?? false,
			label: toggle?.textContent ?? null,
			expanded: toggle?.getAttribute('aria-expanded') ?? null,
			controls: toggle?.getAttribute('aria-controls') ?? null,
			panelHidden: panel.hidden,
			panelShown: panel.checkVisibility(),
			focusable,
			position: getComputedStyle(panel).position,
			toggle: toggle ? box(toggle) : null,
			panel: box(panel),
			count: box(document.getElementById('result-count')),
			results: box(document.getElementById('results')),
			header: box(document.getElementById('viewer-header')),
		};
	});

export function phoneChecks(check) {
	check('phone: at 880px and below the filters sit behind a "Filters" button above the result line; wider, the panel always shows', async ({ page, files }) => {
		await loadBig(page, files);
		let ui = await panelState(page);
		assert(!ui.toggleShown && ui.panelShown && !ui.panelHidden && ui.focusable, `at 1200px: ${JSON.stringify({ toggle: ui.toggleShown, panel: ui.panelShown })}, expected the panel without a "Filters" button`);

		await resize(page, BREAKPOINT, 900);
		ui = await panelState(page);
		assert(ui.toggleShown && ui.label === 'Filters' && ui.expanded === 'false' && ui.controls === 'filters', `at ${BREAKPOINT}px the button is ${JSON.stringify({ shown: ui.toggleShown, label: ui.label, expanded: ui.expanded, controls: ui.controls })}`);
		assert(ui.panelHidden && !ui.panelShown && !ui.focusable, `at ${BREAKPOINT}px the panel is not collapsed with hidden (hidden: ${ui.panelHidden}, shown: ${ui.panelShown}, focusable: ${ui.focusable})`);
		assert(ui.toggle.top >= ui.header.bottom && ui.toggle.bottom <= ui.count.top, 'the "Filters" button is not between the header and the result line');

		await page.click('#filters-toggle');
		ui = await panelState(page);
		assert(ui.expanded === 'true' && !ui.panelHidden && ui.panelShown && ui.focusable, `after a click the panel is ${JSON.stringify({ expanded: ui.expanded, hidden: ui.panelHidden, shown: ui.panelShown })}`);
		assert(ui.position === 'static' && ui.panel.top >= ui.toggle.bottom && ui.panel.bottom <= ui.results.top + 1, `the open panel is not an ordinary block between the button and the list (position ${ui.position})`);
		const unreachable = await page.evaluate(() =>
			[...document.querySelectorAll('#filters input, #filters button')]
				.filter((node) => node.type !== 'radio' && node.type !== 'checkbox' ? !node.checkVisibility() : !node.closest('label').checkVisibility())
				.map((node) => node.id || node.value),
		);
		assert(unreachable.length === 0, `controls of the open panel are not shown: ${unreachable.join(', ')}`);

		// The label counts the active filters; chips and "Clear all filters" work as before.
		await page.locator('#kind-options input[value="reply"]').check();
		await page.fill('#search', 'cafe');
		await page.waitForFunction(() => document.getElementById('filters-toggle').textContent === 'Filters (2)', null, { timeout: 2000 }).catch(() => {});
		assert((await text(page, '#filters-toggle')) === 'Filters (2)', `with two filters the button reads "${await text(page, '#filters-toggle')}"`);
		await page.locator('#chips .filter-chip').first().click();
		assert((await text(page, '#filters-toggle')) === 'Filters (1)', `after removing a chip the button reads "${await text(page, '#filters-toggle')}"`);
		await page.click('#clear-filters');
		await waitForResultLine(page, 1000, 1000);
		assert((await text(page, '#filters-toggle')) === 'Filters', `after "Clear all filters" the button reads "${await text(page, '#filters-toggle')}"`);
		assert(!(await panelState(page)).panelHidden, 'clearing the filters closed the panel');

		await page.click('#filters-toggle');
		ui = await panelState(page);
		assert(ui.expanded === 'false' && ui.panelHidden && !ui.focusable, 'a second click did not collapse the panel');

		// Crossing the breakpoint (a resize or a rotation): wide always shows the panel; narrow again shows it as it was left.
		const wideShowsPanel = async (width) => {
			await resize(page, width);
			const wide = await panelState(page);
			assert(!wide.toggleShown && !wide.panelHidden && wide.panelShown && wide.focusable, `at ${width}px the panel is hidden or the button shows (${JSON.stringify({ toggle: wide.toggleShown, hidden: wide.panelHidden })})`);
		};
		const narrowShows = async (width, open) => {
			await resize(page, width);
			const narrow = await panelState(page);
			assert(narrow.toggleShown && narrow.expanded === String(open) && narrow.panelHidden === !open && narrow.focusable === open, `back at ${width}px the panel should be ${open ? 'open' : 'closed'}: ${JSON.stringify({ expanded: narrow.expanded, hidden: narrow.panelHidden })}`);
		};
		await wideShowsPanel(1200);
		await narrowShows(800, false);
		await page.click('#filters-toggle');
		await wideShowsPanel(1000);
		await narrowShows(390, true);
	});

	check('phone: with the panel folded away the filters show as chips that can be removed, "Clear all" works, and another file opens with the panel folded', async ({ page, files }) => {
		await resize(page, 390, 844);
		await loadBig(page, files);
		await page.click('#filters-toggle');
		await page.locator('#kind-options input[value="reply"]').check();
		await page.locator('#media-options input[value="photo"]').check();
		await page.fill('#search', 'cafe');
		const all = filtersWith({ search: 'cafe', kinds: ['reply'], media: ['photo'] });
		await assertResults(page, all);
		await page.click('#filters-toggle'); // fold the panel away with three filters set
		let ui = await panelState(page);
		assert(ui.panelHidden && !ui.panelShown && ui.expanded === 'false' && ui.label === 'Filters (3)', `with the panel folded the button is ${JSON.stringify({ hidden: ui.panelHidden, label: ui.label })}`);
		assert((await chipNames(page)).join('|') === 'Remove filter: Search cafe|Remove filter: Type Replies|Remove filter: Media Photo', `the chips are ${await chipNames(page)}`);
		const reachable = await page.evaluate(() => [...document.querySelectorAll('#chips button')].map((button) => button.checkVisibility() && button.getBoundingClientRect().height >= 43.5));
		assert(reachable.length === 4 && reachable.every(Boolean), `the chips and "Clear all" are not all shown and 44px tall: ${JSON.stringify(reachable)}`);

		await page.locator('#chips .filter-chip').first().click(); // removes the search while the panel is folded
		await assertResults(page, filtersWith({ kinds: ['reply'], media: ['photo'] }));
		ui = await panelState(page);
		assert(ui.panelHidden && ui.label === 'Filters (2)' && (await page.inputValue('#search')) === '', `after removing a chip the panel is ${ui.panelHidden ? 'folded' : 'open'}, the button reads "${ui.label}", the search box holds "${await page.inputValue('#search')}"`);
		await assertFocus(page, '#chips .filter-chip >> nth=0', 'removing a chip while the panel is folded');

		await page.click('#chips-clear'); // and "Clear all" from the chip row
		await assertResults(page, filtersWith());
		ui = await panelState(page);
		assert(ui.panelHidden && ui.label === 'Filters' && !(await page.locator('#kind-options input[value="reply"]').isChecked()), `after "Clear all" the panel is ${ui.panelHidden ? 'folded' : 'open'}, the button reads "${ui.label}"`);
		await assertFocus(page, '#result-count', 'clearing all filters while the panel is folded');

		await page.click('#filters-toggle'); // another file with the panel open: the new file starts with it folded
		assert((await panelState(page)).expanded === 'true', 'the panel did not open');
		await page.click('#open-another');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		ui = await panelState(page);
		assert(ui.panelHidden && !ui.panelShown && ui.expanded === 'false' && ui.label === 'Filters', `the new file shows the panel ${JSON.stringify({ hidden: ui.panelHidden, expanded: ui.expanded, label: ui.label })}, expected it folded`);
	});

	check('phone: no sideways scrolling at 320, 390 and 880px; the header summary wraps between its parts, never inside one', async ({ page, files }) => {
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		await installMeasure(page);
		await resize(page, 380, 900);
		const summary = await text(page, '#summary');
		assert(summary === '1,000 bookmarks · 5 folders · exported 20 Dec 2026', `the summary reads "${summary}"`);
		for (const width of [380, 320]) {
			await resize(page, width);
			const lines = await page.evaluate(() => ['1,000 bookmarks', '5 folders', 'exported 20 Dec 2026'].map((part) => [part, window.__measure.linesOf(document.getElementById('summary'), part)]));
			const split = lines.filter(([, count]) => count !== 1);
			assert(split.length === 0, `at ${width}px the summary splits ${split.map(([part, count]) => `"${part}" over ${count} lines`).join(', ')}`);
		}

		await page.click('#open-another');
		await openExample(page);
		await installMeasure(page);
		await setGroup(page, 'folder');
		for (const width of [320, 390, 880]) {
			await resize(page, width);
			if ((await page.getAttribute('#filters-toggle', 'aria-expanded')) === 'false') await page.click('#filters-toggle');
			if (!(await page.locator('#media-options input[value="photo"]').isChecked())) await page.locator('#media-options input[value="photo"]').check(); // a chip row too
			const fit = await page.evaluate(() => ({ wide: window.__measure.pastEdges(), page: document.documentElement.scrollWidth, width: innerWidth }));
			assert(fit.wide.length === 0 && fit.page <= fit.width, `at ${width}px the page is ${fit.page}px wide and these reach past the screen: ${fit.wide.slice(0, 8).join('; ')}`);
		}
	});

	check('phone: at 390px every control is at least 44px tall to tap; desktop keeps its density', async ({ page, files }) => {
		await installMeasure(page);
		const small = async (what) => {
			const found = await page.evaluate(() =>
				window.__measure
					.tabStops()
					.filter((node) => !node.matches('.text-link')) // links inside a sentence are exempt (WCAG 2.5.8)
					.flatMap((node) => (node.type === 'radio' ? [...document.getElementsByName(node.name)] : [node]))
					.filter((node) => (node.closest('label') ?? node).checkVisibility())
					.map((node) => window.__measure.target(node)),
			);
			assert(found.length > 0, `${what}: no controls found`);
			const under = found.filter((entry) => entry.height < 43.5);
			assert(under.length === 0, `${what}: ${under.length} of ${found.length} controls are under 44px tall: ${under.slice(0, 10).map((entry) => `${entry.element} ${Math.round(entry.height)}px`).join('; ')}`);
			return found.length;
		};
		await resize(page, 390, 844);
		await small('the chooser');

		await openExample(page);
		await setGroup(page, 'folder');
		await page.click('#filters-toggle');
		await page.locator('#media-options input[value="photo"]').check();
		assert((await page.locator('#list .text-toggle:visible').count()) >= 1, 'no "Show more" to measure');
		const counted = await small('the example, grouped, with the filters open and a filter active');
		assert(counted > 40, `only ${counted} controls were measured`);

		await page.click('#open-another');
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		await keepIt(page); // the keep row with "Forget"
		await small('a file of 1,000 bookmarks, kept, with "Show more bookmarks"');

		await resize(page, 1200, 900);
		const desk = await page.evaluate(() => ({ option: document.querySelector('#kind-options .option').getBoundingClientRect().height, button: document.getElementById('open-another').getBoundingClientRect().height }));
		assert(desk.option < 34 && desk.button < 40, `at 1200px the controls grew: an option row is ${Math.round(desk.option)}px, a button ${Math.round(desk.button)}px`);
	});
}
