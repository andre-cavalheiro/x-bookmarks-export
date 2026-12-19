// Checks for the six-line clamp on post text: "Show more" is decided by measuring the text at the width it is shown at,
// and a search match hidden by the clamp opens the post.
import { assert } from './expectations.mjs';
import { chooseFile, waitForRows, waitForResultLine } from './ui.mjs';
import { CLAMP_IDS } from './fixtures.mjs';

// For each row: whether its text really needs more than six lines here (measured on an unclamped copy of the paragraph),
// and what the page shows: the toggle's text when it is shown, and whether the text is clamped.
const clampState = (page, ids) =>
	page.evaluate(
		(wanted) =>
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
					overflows: height > 6 * parseFloat(getComputedStyle(paragraph).lineHeight) + 1,
					toggle: toggle !== null && !toggle.hidden && toggle.checkVisibility() ? toggle.textContent : null,
					clamped: paragraph.classList.contains('clamped'),
				};
			}),
		ids,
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
	check('clamp: a long post whose only match is past the sixth line opens to show it and can be closed by hand; a match in view leaves it closed', async ({ page, files }) => {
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
		post = await waitForLongPost(page, 'Show more');
		await page.waitForTimeout(300);
		post = await longPost(page);
		assert(post.toggle === 'Show more' && post.clamped && post.markInView === true, `with the match in the first line the post is ${JSON.stringify(post)}, expected it left closed`);
	});

	check('clamp: at 320px a short Japanese post shows "Show more" exactly when it overflows six lines; widening the screen removes a toggle no longer needed', async ({ page, files }) => {
		const ids = Object.values(CLAMP_IDS);
		await page.setViewportSize({ width: 320, height: 800 });
		await chooseFile(page, files.clamp);
		await waitForRows(page, 4);
		const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row]));

		let rows = byId(await settledClamps(page, ids));
		assert(rows[CLAMP_IDS.tallJapanese].overflows && !rows[CLAMP_IDS.shortJapanese].overflows, `the fixture does not give one Japanese post over six lines and one under at 320px: ${JSON.stringify(rows)}`);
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
