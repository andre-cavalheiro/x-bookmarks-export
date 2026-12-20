// Checks for grouping, sorting and collapsing groups.
import { BIG_DATA, SMALL_DATA, EXACT, EXACT_DATA, authorSortExport, groupsExport } from './fixtures.mjs';
import { logic, assert, number, filtersWith, expectedFor, GROUP_LABELS, SORT_LABELS, DIRECTION_LABELS, FOLDER_NOTE, BATCH, expectedGroups, expectedBatch } from './expectations.mjs';
import { ROWS, rowCount, visible, text, chooseFile, waitForRows, waitForResultLine, rowIds, optionRows, FACET_GROUPS, chipNames, assertFocus, loadBig, listShape, assertShape, assertListIs, loadAllRows, setGroup, setSort, groupHeader, assertUngrouped } from './ui.mjs';

export function groupingChecks(check) {
	// ---- grouping and sorting checks ----------------------------------------------------------------------------------

	for (const via of ['http', 'file']) {
		const tag = via === 'file' ? 'file://: ' : '';

		check(
			`${tag}group and sort controls: labelled, one option per key, a direction button, defaults, beside the result line`,
			async ({ page, files }) => {
				await loadBig(page, files);
				const ui = await page.evaluate(() => {
					const options = (id) => [...document.querySelectorAll(`#${id} option`)].map((option) => [option.value, option.textContent]);
					const box = (selector) => document.querySelector(selector).getBoundingClientRect();
					const reverse = document.getElementById('sort-reverse');
					return {
						group: options('group-by'),
						sort: options('sort-by'),
						groupValue: document.getElementById('group-by').value,
						sortValue: document.getElementById('sort-by').value,
						groupLabel: document.querySelector('label[for="group-by"]')?.textContent,
						sortLabel: document.querySelector('label[for="sort-by"]')?.textContent,
						reverse: { tag: reverse.tagName, type: reverse.type, text: reverse.textContent, pressed: reverse.getAttribute('aria-pressed') },
						count: box('#result-count'),
						toolbar: box('#toolbar'),
						inFilters: document.querySelectorAll('#filters #group-by, #filters #sort-by, #filters #sort-reverse').length,
					};
				});
				assert(JSON.stringify(ui.group) === JSON.stringify(GROUP_LABELS) && JSON.stringify(ui.group.map(([key]) => key)) === JSON.stringify(logic.GROUP_KEYS), `Group by options are ${JSON.stringify(ui.group)}`);
				assert(JSON.stringify(ui.sort) === JSON.stringify(SORT_LABELS) && JSON.stringify(ui.sort.map(([key]) => key)) === JSON.stringify(logic.SORT_KEYS), `Sort by options are ${JSON.stringify(ui.sort)}`);
				assert(ui.groupLabel === 'Group by' && ui.sortLabel === 'Sort by', `select labels are "${ui.groupLabel}" and "${ui.sortLabel}"`);
				assert(ui.groupValue === 'none' && ui.sortValue === 'bookmarked', `defaults are group "${ui.groupValue}" and sort "${ui.sortValue}"`);
				assert(ui.reverse.tag === 'BUTTON' && ui.reverse.type === 'button' && ui.reverse.text === 'Newest first' && ui.reverse.pressed === null, `the direction button is ${JSON.stringify(ui.reverse)}`);
				assert(ui.inFilters === 0, 'the controls are inside the filter panel');
				assert(ui.count.top < ui.toolbar.bottom && ui.toolbar.top < ui.count.bottom && ui.toolbar.left > ui.count.left, 'the controls are not on the same row as the result line');
				assert((await page.getByLabel('Group by').evaluate((node) => node.id)) === 'group-by' && (await page.getByLabel('Sort by').evaluate((node) => node.id)) === 'sort-by', 'the selects are not reachable by their labels');
				assert(!(await visible(page, '#collapse-all')) && !(await visible(page, '#expand-all')) && !(await visible(page, '#group-note')), '"Collapse all", "Expand all" or the folder note show with no grouping');
				assert((await page.locator('#list h2').count()) === 0, 'a group header shows with no grouping');

				await setGroup(page, 'folder');
				assert((await visible(page, '#collapse-all')) && (await visible(page, '#expand-all')), '"Collapse all" and "Expand all" are missing while grouped');
				assert((await text(page, '#collapse-all')) === 'Collapse all' && (await text(page, '#expand-all')) === 'Expand all', 'the buttons are not named "Collapse all" and "Expand all"');
				await setGroup(page, 'author');
				assert((await visible(page, '#collapse-all')) && (await visible(page, '#expand-all')), '"Collapse all" and "Expand all" are missing while grouped by author');
				await setGroup(page, 'none');
				assert(!(await visible(page, '#collapse-all')) && !(await visible(page, '#expand-all')), '"Collapse all" and "Expand all" stay after grouping is turned off');

				await setGroup(page, 'folder'); // a phone: the controls wrap under the result line and stay on screen
				await page.setViewportSize({ width: 400, height: 900 });
				const phone = await page.evaluate(() => {
					const box = (selector) => document.querySelector(selector).getBoundingClientRect();
					const reach = [...document.querySelectorAll('#toolbar select, #toolbar button')].map((node) => node.getBoundingClientRect()).reduce((most, rect) => Math.max(most, rect.right), 0);
					return { count: box('#result-count'), toolbar: box('#toolbar'), reach, width: window.innerWidth, scroll: document.documentElement.scrollWidth };
				});
				assert(phone.toolbar.top >= phone.count.bottom - 1, 'at 400px the controls do not wrap under the result line');
				assert(phone.reach <= phone.width && phone.scroll <= phone.width, `at 400px the controls reach ${Math.round(phone.reach)}px of ${phone.width}px (page ${phone.scroll}px wide)`);
			},
			{ via },
		);
	}

	check('every grouping shows the groups, counts, order and rows logic.js gives; every header is reachable; the folder note only for Folder', async ({ page, files }) => {
		await loadBig(page, files);
		await setSort(page, 'likes'); // not the file's order, so a grouping that skips the sort is caught
		for (const key of logic.GROUP_KEYS) {
			await setGroup(page, key);
			const groups = expectedGroups({ group: key, sort: 'likes' });
			assert((await visible(page, '#group-note')) === (key === 'folder'), `the folder note is ${key === 'folder' ? 'missing' : 'shown'} when grouping by ${key}`);
			if (key === 'folder') assert((await text(page, '#group-note')) === FOLDER_NOTE, `the note reads "${await text(page, '#group-note')}"`);
			if (key === 'none') {
				await assertUngrouped(page, groups[0].ids, 'no grouping');
				continue;
			}
			assert(groups.length >= 3, `grouping by ${key} gives only ${groups.length} groups in this file`);
			assertShape(await listShape(page), expectedBatch(groups), `${key}: first 100 rows`);
			await loadAllRows(page);
			const all = expectedBatch(groups, { budget: Infinity });
			assertShape(await listShape(page), all, `${key}: every row`);
			assert(all.headers.length === groups.length, `${key}: not every group got a header`);
		}
	});

	check('sorting by each key, both directions: the order logic.js gives, and the direction button says which way', async ({ page, files }) => {
		await loadBig(page, files);
		const all = BIG_DATA.items;
		for (const [key, label] of SORT_LABELS) {
			await setSort(page, key); // the previous round ended reversed, so this also shows that a new key starts at its own default direction
			const [forward, backward] = DIRECTION_LABELS[key];
			let button = await page.locator('#sort-reverse').evaluate((node) => ({ text: node.textContent, pressed: node.getAttribute('aria-pressed') }));
			assert(button.text === forward && button.pressed === null, `sorting by ${label}: the button reads ${JSON.stringify(button)}, expected "${forward}" and no aria-pressed (the text says the direction)`);
			await assertUngrouped(page, logic.sortItems(all, key, false).map((item) => String(item.id)), `sort ${key}`);
			await page.click('#sort-reverse');
			button = await page.locator('#sort-reverse').evaluate((node) => ({ text: node.textContent, pressed: node.getAttribute('aria-pressed') }));
			assert(button.text === backward && button.pressed === null, `sorting by ${label} reversed: the button reads ${JSON.stringify(button)}, expected "${backward}" and no aria-pressed`);
			await assertUngrouped(page, logic.sortItems(all, key, true).map((item) => String(item.id)), `sort ${key} reversed`);
			assert(await page.locator('#sort-reverse').evaluate((node) => node === document.activeElement), `focus left the direction button after reversing ${label}`);
			if (key === 'author') {
				await page.click('#sort-reverse'); // and back again
				await assertUngrouped(page, logic.sortItems(all, key, false).map((item) => String(item.id)), 'sort author, reversed twice');
				assert((await text(page, '#sort-reverse')) === 'A to Z', 'the button did not go back to "A to Z"');
			}
		}
		assert(JSON.stringify(logic.sortItems(all, 'likes', false).map((i) => i.id)) !== JSON.stringify(logic.sortItems(all, 'likes', true).map((i) => i.id)), 'reversing makes no difference in this data');
	});

	check('a reversed sort puts bookmarks without the value last, in every sort, across all 1,000 rows', async ({ page, files }) => {
		await loadBig(page, files);
		const hasValue = {
			bookmarked: (item) => Number.isFinite(item.position),
			date: (item) => item.x.ts !== null,
			likes: (item) => Number.isFinite(item.x.post.likeCount),
			views: (item) => Number.isFinite(item.x.post.viewCount),
			author: (item) => item.x.authorName !== '',
		};
		for (const [key] of SORT_LABELS) {
			const missing = BIG_DATA.items.filter((item) => !hasValue[key](item)).length;
			if (key !== 'author') assert(missing > 20 && missing < 500, `${key}: this file has ${missing} bookmarks without the value, which cannot show where they sort`); // every author here has a name
			await setSort(page, key);
			for (const reversed of [false, true]) {
				if (reversed) await page.click('#sort-reverse');
				await loadAllRows(page);
				const ids = await rowIds(page);
				const want = logic.sortItems(BIG_DATA.items, key, reversed);
				assert(ids.length === 1000 && JSON.stringify(ids) === JSON.stringify(want.map((item) => String(item.id))), `${key}${reversed ? ' reversed' : ''}: the 1,000 rows are not in the order logic.js gives`);
				const tail = missing === 0 ? [] : want.slice(-missing);
				assert(tail.every((item) => !hasValue[key](item)) && want.slice(0, 1000 - missing).every((item) => hasValue[key](item)), `${key}${reversed ? ' reversed' : ''}: logic.js does not put the ${missing} bookmarks without a value last`);
			}
		}
	});

	check('sorting by author puts bookmarks with no author name last in both directions; an author with only a handle sorts by it', async ({ page, files }) => {
		const exported = authorSortExport();
		const data = logic.loadExport(exported).data;
		const nameless = exported.bookmarks.filter((bookmark) => !((bookmark.tweetBy?.fullName ?? '').trim() || bookmark.tweetBy?.userName)).map((bookmark) => bookmark.id);
		assert(JSON.stringify(nameless) === JSON.stringify(['s1', 's5']), `the file has these bookmarks without an author name: ${nameless}`);
		await chooseFile(page, files.authorSort);
		await waitForRows(page, 7);
		await setSort(page, 'author');
		const literal = { false: ['s3', 's4', 's6', 's2', 's7', 's1', 's5'], true: ['s7', 's2', 's6', 's4', 's3', 's1', 's5'] }; // Alice, bob, dave, zed, Zoe; then the two with no name, in file order
		for (const reversed of [false, true]) {
			const what = `author${reversed ? ' reversed' : ''}`;
			if (reversed) await page.click('#sort-reverse');
			const want = logic.sortItems(data.items, 'author', reversed).map((item) => String(item.id));
			const ids = await rowIds(page);
			assert(JSON.stringify(ids) === JSON.stringify(want), `${what}: the rows are ${ids}, logic.js gives ${want}`);
			assert(JSON.stringify(want) === JSON.stringify(literal[reversed]), `${what}: logic.js gives ${want}, expected ${literal[reversed]}`);
			assert(JSON.stringify(ids.slice(-nameless.length)) === JSON.stringify(nameless), `${what}: the bookmarks with no author name are not last (${ids})`);
			const names = await page.$$eval('#list .card-head .author-name', (nodes) => nodes.map((node) => node.textContent));
			assert(names.length === ids.length, `${what}: ${names.length} author names for ${ids.length} rows`); // one per card: the selector still finds them
			assert(names.slice(-nameless.length).every((name) => name === 'Unknown author') && names.slice(0, -nameless.length).every((name) => name !== 'Unknown author'), `${what}: the author names shown are ${JSON.stringify(names)}`);
		}
	});

	for (const via of ['http', 'file']) {
		const tag = via === 'file' ? 'file://: ' : '';

		check(
			`${tag}group headers collapse and expand their rows; Collapse all / Expand all; Enter and Space work; state survives a filter and ends with a new grouping`,
			async ({ page, files }) => {
				await loadBig(page, files);
				await setGroup(page, 'folder');
				const groups = expectedGroups({ group: 'folder' });
				assert(groups.length === 6 && groups[0].count >= BATCH, `folder groups are ${groups.map((g) => `${g.label} ${g.count}`)}`);
				assertShape(await listShape(page), expectedBatch(groups), 'folder grouping');
				assert((await groupHeader(page, 0).evaluate((node) => node.closest('h2') !== null && node.tagName === 'BUTTON')) === true, 'the header is not a button inside a heading');

				await groupHeader(page, 0).click(); // collapse the first group: its rows go, the next group's come
				const first = (await listShape(page))[0];
				assert(first.expanded === 'false' && first.ids.length === 0 && first.text === `${groups[0].label} · ${number(groups[0].count)}`, `the collapsed header is ${JSON.stringify(first)}`);
				await assertListIs(page, expectedBatch(groups, { collapsed: new Set([groups[0].key]) }), 'first group collapsed');
				await groupHeader(page, 0).click(); // and expand it again
				await assertListIs(page, expectedBatch(groups), 'first group expanded again');

				const heading = page.locator('#list h2 > button').first();
				await heading.focus(); // keyboard: Enter collapses, Space expands, focus stays on the header
				await page.keyboard.press('Enter');
				assert((await heading.getAttribute('aria-expanded')) === 'false' && (await listShape(page))[0].ids.length === 0, 'Enter did not collapse the group');
				assert(await heading.evaluate((node) => node === document.activeElement), 'focus left the header after Enter');
				await page.keyboard.press('Space'); // at once: the closed group left room and the observer may be about to fill it, but the page reads where the list end is now, so no batch is added once the group is open again
				assert((await heading.getAttribute('aria-expanded')) === 'true', 'Space did not expand the group');
				assert(await heading.evaluate((node) => node === document.activeElement), 'focus left the header after Space');
				await page.waitForTimeout(400); // a batch that should not come would be here by now
				assertShape(await listShape(page), expectedBatch(groups), 'after Enter and Space');

				await page.click('#collapse-all'); // every group is a header, none has rows, and no "more" is offered
				await assertListIs(page, expectedBatch(groups, { collapsed: new Set(groups.map((g) => g.key)) }), 'Collapse all');
				assert((await page.locator('#list h2').count()) === groups.length && !(await visible(page, '#list-end')), `Collapse all shows ${await page.locator('#list h2').count()} headers of ${groups.length}`);
				await groupHeader(page, 2).click(); // one group opened from the collapsed list shows its rows
				await assertListIs(page, expectedBatch(groups, { collapsed: new Set(groups.filter((g, i) => i !== 2).map((g) => g.key)) }), 'one group opened after Collapse all');
				await page.click('#expand-all');
				await assertListIs(page, expectedBatch(groups), 'Expand all');
				assert(await page.locator('#expand-all').evaluate((node) => node === document.activeElement), 'focus left "Expand all"');

				await groupHeader(page, 0).click(); // collapsed state survives a filter change...
				const replies = filtersWith({ kinds: ['reply'] });
				await page.locator('#kind-options input[value="reply"]').check();
				await waitForResultLine(page, expectedFor(replies).shown, 1000);
				const filtered = expectedGroups({ group: 'folder', filters: replies });
				assert(filtered.some((g) => g.key === groups[0].key) && filtered[0].count < groups[0].count, 'the filter should keep the collapsed group but make it smaller');
				await assertListIs(page, expectedBatch(filtered, { collapsed: new Set([groups[0].key]) }), 'a filter change with a collapsed group');
				await setGroup(page, 'author'); // ...and is gone once the grouping changes
				await setGroup(page, 'folder');
				await assertListIs(page, expectedBatch(filtered), 'back to folders after changing the grouping');
			},
			{ via },
		);
	}

	check('collapsed groups take no rows from the 100-row batch, whether a sort or a filter rebuilds the list', async ({ page, files }) => {
		await loadBig(page, files);
		await setGroup(page, 'author');
		const groups = expectedGroups({ group: 'author' });
		assert(groups[0].count + groups[1].count > BATCH && groups[1].count < BATCH, `author groups are ${groups.map((g) => g.count)}`);
		await groupHeader(page, 0).click();
		await groupHeader(page, 1).click(); // two groups, together more than a batch, are closed
		const closed = new Set([groups[0].key, groups[1].key]);
		await assertListIs(page, expectedBatch(groups, { collapsed: closed }), 'two groups collapsed');
		await setSort(page, 'likes'); // the list is rebuilt: still closed, and 100 rows from the groups after them
		const byLikes = expectedGroups({ group: 'author', sort: 'likes' });
		const wanted = expectedBatch(byLikes, { collapsed: closed });
		assert(wanted.total === BATCH, `expected a full batch, got ${wanted.total}`);
		await assertListIs(page, wanted, 'rebuilt after a sort change');
		const replies = filtersWith({ kinds: ['reply'] });
		await page.locator('#kind-options input[value="reply"]').check();
		await waitForResultLine(page, expectedFor(replies).shown, 1000);
		const filtered = expectedGroups({ group: 'author', sort: 'likes', filters: replies });
		await assertListIs(page, expectedBatch(filtered, { collapsed: closed }), 'rebuilt after a filter change');
		await loadAllRows(page);
		assertShape(await listShape(page), expectedBatch(filtered, { collapsed: closed, budget: Infinity }), 'every row, two groups collapsed');
	});

	check('expanding a small group puts its rows in place: the groups after it, their opened text and the batching are left alone', async ({ page, files }) => {
		await loadBig(page, files);
		await setGroup(page, 'author');
		const groups = expectedGroups({ group: 'author' });
		const [first, second] = groups;
		assert(first.count < BATCH && first.count + second.count > BATCH, `author groups are ${groups.map((g) => g.count)}`); // the first batch ends inside the second group
		const textLength = new Map(BIG_DATA.items.map((item) => [String(item.id), item.x.text.length]));
		const long = second.ids.slice(0, BATCH - first.count).find((id) => textLength.get(id) > 1000);
		assert(long !== undefined, 'no long post among the rows of the second group that the first batch shows');

		await groupHeader(page, 0).click(); // the first group is closed: its rows go, and the second group stays as it is
		await page.waitForTimeout(300);
		const row = page.locator(`${ROWS}[data-id="${long}"]`);
		const toggle = row.locator('.text-toggle');
		assert(await toggle.isVisible(), 'no "Show more" on the long post');
		await toggle.click();
		assert((await toggle.getAttribute('aria-expanded')) === 'true' && (await toggle.innerText()) === 'Show less', 'the long post did not open');
		await row.evaluate((node) => {
			node.dataset.kept = 'same element';
			node.closest('.group').dataset.kept = 'same section';
		});
		const before = await listShape(page);
		assert(before[0].ids.length === 0 && before[0].expanded === 'false', 'the first group did not close');

		await groupHeader(page, 0).click(); // opened again: its rows come back where they were
		const after = await listShape(page);
		assert(after[0].expanded === 'true' && JSON.stringify(after[0].ids) === JSON.stringify(first.ids), `the rows of the first group are ${JSON.stringify(after[0].ids).slice(0, 200)}`);
		assert(JSON.stringify(after.slice(1)) === JSON.stringify(before.slice(1)), 'the groups after it were redrawn: their rows are not the ones that were there');
		const kept = await row.evaluate((node) => ({ row: node.dataset.kept, section: node.closest('.group').dataset.kept }));
		assert(kept.row === 'same element' && kept.section === 'same section', `the later row or section is a new element: ${JSON.stringify(kept)}`);
		assert((await toggle.getAttribute('aria-expanded')) === 'true' && (await toggle.textContent()) === 'Show less', 'the text opened in a later group was closed'); // textContent: the row is now below the screen, where its text is not rendered
		await loadAllRows(page); // the batching carries on from where it was: every row once, none lost
		assertShape(await listShape(page), expectedBatch(groups, { budget: Infinity }), 'every row after the small group was opened in place');
	});

	check('expanding a group of exactly one batch puts its rows in place too: the group after it, its rows and the batching are left alone', async ({ page, files }) => {
		await chooseFile(page, files.exact);
		await waitForRows(page, BATCH);
		await setGroup(page, 'folder');
		const groups = expectedGroups({ group: 'folder', data: EXACT_DATA() });
		assert(groups[0].count === EXACT.firstCount && groups[0].count === BATCH && groups[1].count === EXACT.secondCount, `the folder groups are ${groups.map((g) => `${g.label} ${g.count}`)}`);
		assertShape(await listShape(page), expectedBatch(groups), 'folders, first batch: all of the first group'); // the first batch ends where the first group does

		await groupHeader(page, 0).click(); // the first group is closed: the observer fills the room with the next group's rows
		await assertListIs(page, expectedBatch(groups, { collapsed: new Set([groups[0].key]) }), 'the first group closed');
		const row = page.locator(`${ROWS}[data-id="${groups[1].ids[5]}"]`);
		await row.evaluate((node) => {
			node.dataset.kept = 'same element';
			node.closest('.group').dataset.kept = 'same section';
		});
		const before = await listShape(page);
		await groupHeader(page, 0).click(); // opened again: its 100 rows come back where they were
		await page.waitForTimeout(300); // a batch the page should not add would arrive by now
		const after = await listShape(page);
		assert(after[0].expanded === 'true' && JSON.stringify(after[0].ids) === JSON.stringify(groups[0].ids), `the rows of the first group are ${JSON.stringify(after[0].ids).slice(0, 120)}`);
		assert(JSON.stringify(after.slice(1)) === JSON.stringify(before.slice(1)), 'the group after it was redrawn: its rows are not the ones that were there');
		const kept = await row.evaluate((node) => ({ row: node.dataset.kept, section: node.closest('.group').dataset.kept }));
		assert(kept.row === 'same element' && kept.section === 'same section', `the later row or section is a new element: ${JSON.stringify(kept)}`);
		await loadAllRows(page);
		assertShape(await listShape(page), expectedBatch(groups, { budget: Infinity }), 'every row after the group was opened in place');
	});

	check('grouping works with filters: header counts follow them; changing the grouping keeps filters, chips, sort; changing a filter keeps grouping and sort', async ({ page, files }) => {
		await loadBig(page, files);
		await page.fill('#search', 'cafe');
		await setGroup(page, 'folder');
		await setSort(page, 'views');
		await page.click('#sort-reverse');
		const cafe = filtersWith({ search: 'cafe' });
		await waitForResultLine(page, expectedFor(cafe).shown, 1000);
		let groups = expectedGroups({ filters: cafe, group: 'folder', sort: 'views', reversed: true });
		await assertListIs(page, expectedBatch(groups), 'search + folders');
		await loadAllRows(page);
		const everything = expectedBatch(groups, { budget: Infinity });
		assertShape(await listShape(page), everything, 'search + folders, every row');
		const unfiltered = expectedGroups({ group: 'folder' });
		assert(groups.every((g) => g.count < unfiltered.find((u) => u.key === g.key).count), 'the header counts did not shrink with the search');
		assert(groups.reduce((sum, g) => sum + g.count, 0) > expectedFor(cafe).shown, 'this data cannot show that a bookmark is listed under each of its folders');

		await setGroup(page, 'author'); // the filter, its chip and the sort stay
		assert((await chipNames(page)).join('|') === 'Remove filter: Search cafe' && (await page.inputValue('#search')) === 'cafe', 'the search or its chip went away when the grouping changed');
		assert((await text(page, '#result-count')) === `${number(expectedFor(cafe).shown)} of 1,000 bookmarks`, `the result line reads "${await text(page, '#result-count')}"`);
		assert((await page.inputValue('#sort-by')) === 'views' && (await text(page, '#sort-reverse')) === 'Fewest first', 'the sort changed with the grouping');
		groups = expectedGroups({ filters: cafe, group: 'author', sort: 'views', reversed: true });
		await assertListIs(page, expectedBatch(groups), 'search + authors');

		await page.locator('#kind-options input[value="reply"]').check(); // a filter change keeps grouping and sort
		const both = filtersWith({ search: 'cafe', kinds: ['reply'] });
		await waitForResultLine(page, expectedFor(both).shown, 1000);
		assert((await page.inputValue('#group-by')) === 'author' && (await page.inputValue('#sort-by')) === 'views' && (await text(page, '#sort-reverse')) === 'Fewest first', 'the grouping or sort was reset by a filter change');
		await assertListIs(page, expectedBatch(expectedGroups({ filters: both, group: 'author', sort: 'views', reversed: true })), 'search + type + authors');

		await page.fill('#search', 'qqqzzzxxx'); // nothing matches: the message, no headers
		await waitForResultLine(page, 0, 1000);
		assert((await visible(page, '#no-results')) && (await page.locator('#list h2').count()) === 0 && (await rowCount(page)) === 0, 'headers or rows are shown with no match');
		assert((await page.inputValue('#group-by')) === 'author', 'the grouping was reset by an empty result');
		await page.click('#no-results-clear');
		await waitForResultLine(page, 1000, 1000);
		assert((await page.inputValue('#group-by')) === 'author' && (await listShape(page)).length > 0, 'the grouping was lost after clearing the filters');
	});

	check('grouped lists load 100 rows first and 100 more on scroll or "Show more bookmarks", and every header is reachable', async ({ page, files }) => {
		await loadBig(page, files);
		await setGroup(page, 'author');
		const groups = expectedGroups({ group: 'author' });
		await assertListIs(page, expectedBatch(groups), 'first batch');
		await page.waitForTimeout(300);
		assert((await rowCount(page)) === BATCH, `${await rowCount(page)} rows before scrolling, expected ${BATCH}`);
		assert((await page.locator('#list h2').count()) < groups.length, 'every header was drawn before the rows were');
		await page.locator('#list-end').scrollIntoViewIfNeeded();
		await assertListIs(page, expectedBatch(groups, { budget: 2 * BATCH }), 'after scrolling');
		await page.waitForTimeout(300);
		assert((await rowCount(page)) === 2 * BATCH, 'scrolling once loaded more than one batch');
		await page.evaluate(() => document.getElementById('show-more').click()); // from the page: a real click would scroll it into view and let scrolling load a batch too
		await assertListIs(page, expectedBatch(groups, { budget: 3 * BATCH }), 'after "Show more bookmarks"');
		await loadAllRows(page);
		assertShape(await listShape(page), expectedBatch(groups, { budget: Infinity }), 'every row');
		assert((await page.locator('#list h2').count()) === groups.length && !(await visible(page, '#list-end')), 'a header is missing after every row was loaded');
	});

	check('changing sort or grouping recomputes no facet counts, keeps focus on the control, and brings the results top into view', async ({ page, files }) => {
		await loadBig(page, files);
		await page.evaluate(() => {
			window.__facetCalls = 0;
			const original = BookmarkLogic.facetCounts;
			BookmarkLogic.facetCounts = (...args) => {
				window.__facetCalls += 1;
				return original(...args);
			};
		});
		const snapshot = async () => JSON.stringify([await text(page, '#result-count'), ...(await Promise.all([...FACET_GROUPS.map(([group]) => group), 'author'].map((group) => optionRows(page, group))))]);
		const before = await snapshot();
		const steps = [
			['#group-by', () => setGroup(page, 'folder'), 'choosing a grouping'],
			['#sort-by', () => setSort(page, 'likes'), 'choosing a sort'],
			['#sort-reverse', () => page.click('#sort-reverse'), 'reversing the sort'],
			['#collapse-all', () => page.click('#collapse-all'), 'Collapse all'],
			['#expand-all', () => page.click('#expand-all'), 'Expand all'],
			['#list h2 > button >> nth=0', () => groupHeader(page, 0).click(), 'collapsing a group'],
			['#group-by', () => setGroup(page, 'none'), 'turning grouping off'],
		];
		for (const [selector, act, what] of steps) {
			if (selector.endsWith('-by')) await page.focus(selector); // a person using a select has focused it; Playwright's selectOption does not
			await act();
			await assertFocus(page, selector, what);
		}
		assert((await page.evaluate(() => window.__facetCalls)) === 0, `facetCounts was called ${await page.evaluate(() => window.__facetCalls)} times by sorting and grouping`);
		assert((await snapshot()) === before, 'the option counts or the result line changed with sorting and grouping');
		await page.locator('#kind-options input[value="reply"]').check();
		await waitForResultLine(page, expectedFor(filtersWith({ kinds: ['reply'] })).shown, 1000);
		assert((await page.evaluate(() => window.__facetCalls)) >= 1, 'a filter change did not call facetCounts, so the counter above proves nothing');

		for (const [id, value] of [['group-by', 'author'], ['sort-by', 'date'], ['group-by', 'month']]) {
			await page.evaluate(() => window.scrollTo(0, 3000)); // a change arriving while the list is scrolled far down
			assert((await page.evaluate(() => window.scrollY)) > 2000, 'the page did not scroll down');
			await page.evaluate(([selectId, to]) => {
				const select = document.getElementById(selectId);
				select.value = to;
				select.dispatchEvent(new Event('change', { bubbles: true }));
			}, [id, value]);
			const top = await page.locator('#results').evaluate((node) => node.getBoundingClientRect().top);
			assert(Math.abs(top) < 2, `after changing ${id} the results start ${Math.round(top)}px from the top of the screen`);
		}
		await page.evaluate(() => window.scrollTo(0, 3000));
		await page.evaluate(() => document.getElementById('sort-reverse').click());
		assert(Math.abs(await page.locator('#results').evaluate((node) => node.getBoundingClientRect().top)) < 2, 'reversing the sort did not bring the results top into view');
	});

	check('labels: "Undetermined", "Unknown", "No folder" and "No link" last; file text in labels stays text', async ({ page, files }) => {
		await chooseFile(page, files.groups);
		await waitForRows(page, 6);
		const data = logic.loadExport(groupsExport()).data;
		const want = {
			folder: ['Read later', 'Recipes', '<img src=x onerror=alert(1)> Ideas', 'No folder'],
			author: ['Alice Archer (@alice)', '<b>Bold</b> Boris (@boris)', '@dave', 'Carla Café (@carla)'],
			month: ['March 2024', 'February 2024', 'December 2023', 'Unknown'],
			language: ['English', 'Spanish', 'Undetermined', 'Unknown'],
			domain: ['example.com', 'news.example.net', 'No link'],
		};
		for (const [key, labels] of Object.entries(want)) {
			await setGroup(page, key);
			const shape = await listShape(page);
			assert(JSON.stringify(shape.map((s) => s.label)) === JSON.stringify(labels), `grouping by ${key} gives ${JSON.stringify(shape.map((s) => s.label))}`);
			assertShape(shape, expectedBatch(expectedGroups({ group: key, data })), `${key} (small file)`);
			assert((await page.locator('#list h2 *:not(button):not(span)').count()) === 0 && (await page.locator('#list img, #list b, #list [onerror]').count()) === 0, `file text became markup in the ${key} headers`);
		}
		await setGroup(page, 'folder');
		assert((await page.locator('#list h2 >> nth=2').textContent()) === '<img src=x onerror=alert(1)> Ideas · 1', 'the folder name with markup is not shown as text');
		assert((await page.locator('#list .folder-chip', { hasText: '<img src=x onerror=alert(1)> Ideas' }).count()) >= 1, 'the folder chip of that bookmark is not text either');
	});

	check('opening another file resets sort, grouping and collapsed groups', async ({ page, files }) => {
		await loadBig(page, files);
		await setGroup(page, 'folder');
		await setSort(page, 'likes');
		await page.click('#sort-reverse');
		await groupHeader(page, 0).click();
		assert((await text(page, '#sort-reverse')) === 'Fewest first', 'the setup did not reverse the sort');
		await page.click('#open-another');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		const ui = await page.evaluate(() => ({
			group: document.getElementById('group-by').value,
			sort: document.getElementById('sort-by').value,
			button: document.getElementById('sort-reverse').textContent,
			pressed: document.getElementById('sort-reverse').getAttribute('aria-pressed'),
			headers: document.querySelectorAll('#list h2').length,
			actions: document.getElementById('collapse-all').checkVisibility() || document.getElementById('expand-all').checkVisibility(),
			note: document.getElementById('group-note').checkVisibility(),
		}));
		assert(ui.group === 'none' && ui.sort === 'bookmarked' && ui.button === 'Newest first' && ui.pressed === null && ui.headers === 0 && !ui.actions && !ui.note, `the controls after a new file: ${JSON.stringify(ui)}`);
		await assertUngrouped(page, logic.sortItems(SMALL_DATA.items, 'bookmarked').map((item) => String(item.id)), 'a new file');
		await setGroup(page, 'folder'); // the old collapsed group does not carry over
		const groups = expectedGroups({ group: 'folder', data: SMALL_DATA });
		assertShape(await listShape(page), expectedBatch(groups), 'a new file grouped by folder');
		assert((await page.locator('#list h2 > button[aria-expanded="false"]').count()) === 0, 'a group of the new file starts collapsed');
	});
}
