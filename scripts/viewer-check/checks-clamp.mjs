// Checks for the eight-line clamp on post text: "Show more" is decided by measuring the text at the width it is shown at,
// and a search match hidden by the clamp opens the post.
import { assert } from './expectations.mjs';
import { chooseFile, waitForRows, waitForResultLine } from './ui.mjs';
import { CLAMP_IDS, CLAMP_FAR_ID, CLAMP_WIDE_IDS } from './fixtures.mjs';

const LINES = 8; // the post text folds at eight lines (styles.css, .post-text.clamped)

// For each row: whether its text really needs more than eight lines here (measured on an unclamped copy of the paragraph),
// and what the page shows: the toggle's text when it is shown, and whether the text is clamped.
const clampState = (page, ids) =>
	page.evaluate(
		([wanted, lines]) =>
			wanted.map((id) => {
				const row = document.querySelector(`#list .bookmark[data-id="${id}"]`);
				const paragraph = row.querySelector('.post-text');
				const copy = paragraph.cloneNode(true);
				copy.classList.remove('clamped');
				copy.style.visibility = 'hidden';
				paragraph.after(copy);
				const height = copy.getBoundingClientRect().height;
				copy.remove();
				const toggle = row.querySelector('.text-toggle');
				return {
					id,
					overflows: height > lines * parseFloat(getComputedStyle(paragraph).lineHeight) + 1,
					toggle: toggle !== null && !toggle.hidden && toggle.checkVisibility() ? toggle.textContent : null,
					clamped: paragraph.classList.contains('clamped'),
				};
			}),
		[ids, LINES],
	);

// Waits (up to 2 s, the page measures after a pause) until every row shows a toggle exactly when its text overflows.
async function settledClamps(page, ids) {
	let rows = [];
	for (let tries = 0; tries < 20; tries += 1) {
		rows = await clampState(page, ids);
		if (rows.every((row) => (row.toggle !== null) === row.overflows && row.clamped === (row.overflows && row.toggle === 'Show more'))) return rows;
		await page.waitForTimeout(100);
	}
	return rows;
}

// The long post: its toggle, whether it is clamped, and whether its highlighted word is inside the visible part.
const longPost = (page) =>
	page.locator(`#list .bookmark[data-id="${CLAMP_IDS.long}"]`).evaluate((row) => {
		const paragraph = row.querySelector('.post-text');
		const toggle = row.querySelector('.text-toggle');
		const mark = paragraph.querySelector('mark')?.getBoundingClientRect();
		const box = paragraph.getBoundingClientRect();
		return {
			toggle: toggle && !toggle.hidden ? toggle.textContent : null,
			expanded: toggle?.getAttribute('aria-expanded') ?? null,
			clamped: paragraph.classList.contains('clamped'),
			markInView: mark ? mark.top >= box.top - 0.5 && mark.bottom <= box.top + paragraph.clientHeight + 0.5 : null,
		};
	});

// Waits until the first highlighted word in the list reads `word`: the list was drawn again for the search just made, and
// the text clamps near the screen were measured as part of that.
const waitForMark = (page, word) =>
	page.waitForFunction((wanted) => document.querySelector('#list mark')?.textContent === wanted, word, { timeout: 5000 });

async function waitForLongPost(page, toggleText) {
	await page.waitForFunction(
		([id, wanted]) => {
			const toggle = document.querySelector(`#list .bookmark[data-id="${id}"] .text-toggle`);
			return toggle !== null && !toggle.hidden && toggle.textContent === wanted;
		},
		[CLAMP_IDS.long, toggleText],
		{ timeout: 3000 },
	).catch(() => {});
	return longPost(page);
}

export function clampChecks(check) {
	check('clamp: a long post whose only match is past the eighth line opens to show it and can be closed by hand; a match in view leaves it closed', async ({ page, files }) => {
		await chooseFile(page, files.clamp);
		await waitForRows(page, 4);
		let post = await waitForLongPost(page, 'Show more');
		assert(post.toggle === 'Show more' && post.clamped, `before searching the long post is ${JSON.stringify(post)}`);

		await page.fill('#search', 'zebrafinch');
		await waitForResultLine(page, 1, 4);
		post = await waitForLongPost(page, 'Show less');
		assert(post.toggle === 'Show less' && post.expanded === 'true' && !post.clamped && post.markInView === true, `with the only match past the clamp the post is ${JSON.stringify(post)}, expected it opened with the match in view`);

		await page.click(`#list .bookmark[data-id="${CLAMP_IDS.long}"] .text-toggle`);
		post = await longPost(page);
		assert(post.toggle === 'Show more' && post.clamped && post.markInView === false, `closing it by hand gives ${JSON.stringify(post)}`);
		await page.setViewportSize({ width: 1000, height: 900 }); // measured again at the new width: the hand's choice stays
		await page.waitForTimeout(500);
		post = await longPost(page);
		assert(post.toggle === 'Show more' && post.clamped, `after a resize the post closed by hand is ${JSON.stringify(post)}`);

		await page.fill('#search', 'aardvark');
		await waitForResultLine(page, 1, 4);
		await waitForMark(page, 'Aardvark'); // the list is drawn again for the new search; the measuring happens as part of that
		post = await longPost(page);
		assert(post.toggle === 'Show more' && post.clamped && post.markInView === true, `with the match in the first line the post is ${JSON.stringify(post)}, expected it left closed`);
	});

	check('clamp: with several matches the post opens only when none of them is in its first eight lines', async ({ page, files }) => {
		await chooseFile(page, files.clamp);
		await waitForRows(page, 4);
		await waitForLongPost(page, 'Show more');
		await page.fill('#search', 'keeps going'); // in all 40 lines of the long post: seven of them within the first eight lines, the rest below
		await waitForResultLine(page, 1, 4);
		await waitForMark(page, 'keeps');
		const marks = await page.locator(`#list .bookmark[data-id="${CLAMP_IDS.long}"] mark`).count();
		assert(marks >= 40, `the search should mark the phrase in every line of the long post, found ${marks} marks`);
		let post = await longPost(page);
		assert(post.toggle === 'Show more' && post.expanded === 'false' && post.clamped && post.markInView === true, `with matches both in view and below the post is ${JSON.stringify(post)}, expected it left closed`);

		await page.fill('#search', 'zebrafinch last word'); // three matches, all in the last line, all below the clamp
		await waitForResultLine(page, 1, 4);
		await waitForMark(page, 'last');
		post = await longPost(page);
		assert(post.toggle === 'Show less' && post.expanded === 'true' && !post.clamped && post.markInView === true, `with every match below the clamp the post is ${JSON.stringify(post)}, expected it opened with the matches in view`);
	});

	check('clamp: a long post far down the list gets its "Show more" when the list is scrolled to it', async ({ page, files }) => {
		await chooseFile(page, files.clampFar);
		await waitForRows(page, 60);
		const row = page.locator(`#list .bookmark[data-id="${CLAMP_FAR_ID}"]`);
		const { top, screen } = await row.evaluate((node) => ({ top: node.getBoundingClientRect().top + scrollY, screen: innerHeight }));
		assert(top > 4 * screen, `the long post starts ${Math.round(top)}px down, not beyond four screens of ${screen}px: the check cannot show that it is measured when it comes near`);
		await row.scrollIntoViewIfNeeded();
		await row.locator('.text-toggle').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
		const post = await row.evaluate((node) => ({ toggle: node.querySelector('.text-toggle').checkVisibility() ? node.querySelector('.text-toggle').textContent : null, clamped: node.querySelector('.post-text').classList.contains('clamped') }));
		assert(post.toggle === 'Show more' && post.clamped, `after scrolling to it the long post is ${JSON.stringify(post)}, expected a "Show more" and eight clamped lines`);
	});

	check('clamp: a text that had no layout when it was measured is measured again later, not taken for one that fits', async ({ page, files }) => {
		const hidden = await page.addStyleTag({ content: '#list .post-text { display: none; }' }); // no layout for any text
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		const long = page.locator('#list .bookmark[data-id="1790000000000000987"]'); // position 13: about 20,000 characters, within reach of the screen at first
		const toggle = long.locator('.text-toggle').first();
		const top = await long.evaluate((node) => node.getBoundingClientRect().top + scrollY);
		assert(top < 3000, `the long post starts ${Math.round(top)}px down, not within reach of the screen`);
		assert(!(await toggle.isVisible()), 'the long post has a "Show more" while its text has no layout');
		await hidden.evaluate((node) => node.remove()); // the text is laid out now, but nothing has happened to measure it again
		await page.evaluate(() => window.scrollTo(0, 9000)); // the long post is far above the screen: out of reach
		await page.waitForTimeout(300);
		await page.evaluate(() => window.scrollTo(0, 0)); // and back in reach (the page measures the texts near the screen again when it comes back, or when the list changes width)
		await toggle.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
		assert(await toggle.isVisible(), 'the long post has no "Show more" after it came near again: it was taken for a text that fits when it had no layout');
	});

	check('clamp: a short text that wraps to more than eight lines at a large text size gets its "Show more", whatever its length', async ({ page, files }) => {
		await page.setViewportSize({ width: 320, height: 800 });
		await page.addStyleTag({ content: 'html { font-size: 400%; }' }); // text enlarged, as a reader with low vision would
		await chooseFile(page, files.clampWide);
		await waitForRows(page, 2);
		await page.locator('#results').scrollIntoViewIfNeeded(); // at this size the header and the panel fill several screens: bring the list near
		const ids = Object.values(CLAMP_WIDE_IDS);
		const rows = Object.fromEntries((await settledClamps(page, ids)).map((row) => [row.id, row]));
		assert(rows[CLAMP_WIDE_IDS.wide].overflows && !rows[CLAMP_WIDE_IDS.plain].overflows, `the fixture does not give one short text over eight lines and one under at this size: ${JSON.stringify(rows)}`);
		assert(rows[CLAMP_WIDE_IDS.wide].toggle === 'Show more' && rows[CLAMP_WIDE_IDS.wide].clamped, `the 30-letter post over eight lines is ${JSON.stringify(rows[CLAMP_WIDE_IDS.wide])}`);
		assert(rows[CLAMP_WIDE_IDS.plain].toggle === null && !rows[CLAMP_WIDE_IDS.plain].clamped, `the short post that fits is ${JSON.stringify(rows[CLAMP_WIDE_IDS.plain])}`);
	});

	check('clamp: at 320px a short Japanese post shows "Show more" exactly when it overflows eight lines; widening the screen removes a toggle no longer needed', async ({ page, files }) => {
		const ids = Object.values(CLAMP_IDS);
		await page.setViewportSize({ width: 320, height: 800 });
		await chooseFile(page, files.clamp);
		await waitForRows(page, 4);
		const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row]));

		let rows = byId(await settledClamps(page, ids));
		assert(rows[CLAMP_IDS.tallJapanese].overflows && !rows[CLAMP_IDS.shortJapanese].overflows, `the fixture does not give one Japanese post over eight lines and one under at 320px: ${JSON.stringify(rows)}`);
		for (const row of Object.values(rows)) assert((row.toggle !== null) === row.overflows, `at 320px post ${row.id} ${row.overflows ? 'overflows' : 'fits'} and its toggle is ${JSON.stringify(row.toggle)}`);
		assert(rows[CLAMP_IDS.tallJapanese].clamped && rows[CLAMP_IDS.tallJapanese].toggle === 'Show more', 'the tall Japanese post is not clamped');
		assert(!rows[CLAMP_IDS.shortJapanese].clamped, 'the short Japanese post is clamped although it fits');

		await page.setViewportSize({ width: 1200, height: 800 });
		rows = byId(await settledClamps(page, ids));
		assert(!rows[CLAMP_IDS.tallJapanese].overflows, `at 1200px the tall Japanese post still overflows: ${JSON.stringify(rows[CLAMP_IDS.tallJapanese])}`);
		for (const row of Object.values(rows)) assert((row.toggle !== null) === row.overflows && row.clamped === (row.toggle === 'Show more'), `after widening, post ${row.id} ${row.overflows ? 'overflows' : 'fits'}: ${JSON.stringify(row)}`);

		await page.setViewportSize({ width: 320, height: 800 }); // and narrowing again brings it back
		rows = byId(await settledClamps(page, ids));
		assert(rows[CLAMP_IDS.tallJapanese].toggle === 'Show more' && rows[CLAMP_IDS.tallJapanese].clamped, `back at 320px the tall Japanese post is ${JSON.stringify(rows[CLAMP_IDS.tallJapanese])}`);
	});
}
