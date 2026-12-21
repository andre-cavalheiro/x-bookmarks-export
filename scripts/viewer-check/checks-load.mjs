// Checks for the first screen, loading files and the plain list: messages, banners, batches, the text clamp, avatars and network.
import { readFileSync } from 'node:fs';
import { OWN_FILES } from './browser.mjs';
import { assert } from './expectations.mjs';
import { ROWS, rowCount, visible, text, chooseFile, waitForRows, waitForMessage } from './ui.mjs';

export function loadChecks(check) {
	for (const via of ['http', 'file']) {
		const tag = via === 'file' ? 'file://: ' : '';

		check(
			`${tag}first screen shows the drop zone, Choose file and See an example`,
			async ({ page }) => {
				assert(await visible(page, '#drop-zone'), 'drop zone not visible');
				assert((await page.locator('#choose-file').innerText()).includes('Choose file'), 'no "Choose file" control');
				assert((await page.locator('#file-input').getAttribute('accept'))?.includes('.json'), 'file input does not accept .json');
				assert((await page.locator('#example').innerText()).includes('See an example'), 'no "See an example" button');
				assert(!(await visible(page, '#viewer')), 'the bookmark view is showing before anything is loaded');
				assert((await page.title()) === 'Bookmarks viewer', `title is "${await page.title()}"`);
				const search = await page.locator('meta[name="claude:search"]').getAttribute('content');
				assert(search && search.length < 600, 'claude:search meta missing or too long');
			},
			{ via },
		);

		check(
			`${tag}the example loads, is labelled as example data and shows rows`,
			async ({ page }) => {
				await page.click('#example');
				await page.locator(ROWS).first().waitFor({ timeout: 10000 });
				assert(await visible(page, '#viewer'), 'bookmark view not visible');
				assert(!(await visible(page, '#chooser')), 'chooser still visible');
				const label = page.locator('#example-label');
				assert((await label.isVisible()) && (await label.textContent()) === 'Example data', 'no visible "Example data" label');
				const rows = await rowCount(page);
				assert(rows >= 10 && rows <= 16, `expected about a dozen example rows, got ${rows}`);
				assert(/\d+ bookmarks · 3 folders · exported \d+ [A-Z][a-z]{2} \d{4}/.test(await text(page, '#summary')), `summary reads "${await text(page, '#summary')}"`);
				assert((await page.locator('#list .repost-label').count()) >= 1, 'no repost shown with a "Reposted" label');
				assert((await page.locator('#list .quoted').count()) >= 1, 'no quoted post shown');
				const badges = await page.locator('#list .badge').allInnerTexts();
				for (const wanted of [/^\d+ photos?$/, /^\d+ videos?$/, /^\d+ GIFs?$/]) assert(badges.some((badge) => wanted.test(badge)), `no media badge like ${wanted}`);
				assert((await page.locator('#list .folder-chip').count()) >= 1, 'no folder chips');
				assert((await page.locator('#list .text-toggle:visible').count()) >= 1, 'no "Show more" on the long example post');
			},
			{ via },
		);

		check(
			`${tag}a 1,000-bookmark file fills the header and shows 100 rows, more after scrolling`,
			async ({ page, files }) => {
				await chooseFile(page, files.big);
				await waitForRows(page, 100);
				const summary = await text(page, '#summary');
				assert(summary === '1,000 bookmarks · 5 folders · exported 20 Dec 2026', `summary reads "${summary}"`);
				assert(!(await visible(page, '#example-label')), 'a real file is labelled as example data');
				assert(!(await visible(page, '#partial-banner')), 'partial banner shown for a complete export');
				await page.waitForTimeout(300);
				assert((await rowCount(page)) === 100, `expected exactly 100 rows before scrolling, got ${await rowCount(page)}`);
				await page.locator('#list-end').scrollIntoViewIfNeeded();
				await waitForRows(page, 200);
			},
			{ via },
		);

		check(
			`${tag}invalid JSON shows a message`,
			async ({ page, files }) => {
				await chooseFile(page, files.invalidJson);
				const message = await waitForMessage(page);
				assert(/not valid JSON/i.test(message), `message reads "${message}"`);
				assert(await visible(page, '#drop-zone'), 'chooser not offered again');
			},
			{ via },
		);

		check(
			`${tag}post text with markup stays text; no element is created from file text`,
			async ({ page, files }) => {
				await chooseFile(page, files.big);
				await waitForRows(page, 100);
				const hostile = page.locator('#list .post-text', { hasText: '<img src=x onerror=alert(1)>' });
				assert((await hostile.count()) >= 1, 'the bookmark with <img onerror> markup is not shown as text');
				const counts = await page.evaluate(() => ({
					onerror: document.querySelectorAll('img[onerror], [onerror]').length,
					scripts: document.querySelectorAll('#list script').length,
					jsLinks: document.querySelectorAll('a[href^="javascript:" i]').length,
					badLinks: [...document.querySelectorAll('#list a')].filter((a) => !a.getAttribute('href').startsWith('https://') || a.target !== '_blank' || a.rel !== 'noopener noreferrer').length,
					links: document.querySelectorAll('#list a').length,
				}));
				assert(counts.onerror === 0, `${counts.onerror} elements with onerror`);
				assert(counts.scripts === 0, `${counts.scripts} script elements in the list`);
				assert(counts.jsLinks === 0, `${counts.jsLinks} javascript: links`);
				assert(counts.links > 0 && counts.badLinks === 0, `${counts.badLinks} of ${counts.links} links are not https with target _blank and rel noopener noreferrer`);
				assert((await page.locator('#list .post-text', { hasText: 'javascript:alert(1)' }).count()) >= 1, 'the javascript: text is not shown as text');
			},
			{ via },
		);
	}

	check('a file that is not an export shows a message', async ({ page, files }) => {
		await chooseFile(page, files.notExport);
		const message = await waitForMessage(page);
		assert(message.includes("doesn't look like an export from x-bookmarks-export"), `message reads "${message}"`);
		assert(!(await visible(page, '#viewer')), 'bookmark view shown for a non-export');
	});

	check('a file whose entries are all unreadable shows a message', async ({ page, files }) => {
		await chooseFile(page, files.allInvalid);
		const message = await waitForMessage(page);
		assert(message.includes("None of the 3 entries in this file could be read, so it doesn't look like an export from x-bookmarks-export"), `message reads "${message}"`);
		assert(message.includes('3 entries in the file could not be read as a bookmark'), 'the warning text is missing from the message');
	});

	check('an export with no bookmarks shows an empty state', async ({ page, files }) => {
		await chooseFile(page, files.empty);
		await page.locator('#empty').waitFor({ state: 'visible', timeout: 10000 });
		assert((await text(page, '#empty')).includes('This export has no bookmarks'), `empty state reads "${await text(page, '#empty')}"`);
		assert((await text(page, '#summary')).startsWith('0 bookmarks · 0 folders'), `summary reads "${await text(page, '#summary')}"`);
		assert((await rowCount(page)) === 0, 'rows shown for an empty export');
		assert(!(await visible(page, '#filters')) && !(await visible(page, '#no-results')), 'filter panel or "no results" message shown for an empty export');
	});

	check('a partial export shows the partial banner', async ({ page, files }) => {
		await chooseFile(page, files.partial);
		await page.locator(ROWS).first().waitFor({ timeout: 10000 });
		const banner = page.locator('#partial-banner');
		assert(await banner.isVisible(), 'no partial banner');
		assert((await banner.getAttribute('role')) === 'alert', 'banner is not role="alert"');
		const said = await banner.innerText();
		assert(said.includes('This is a partial export. X cut it short, so some bookmarks are missing.'), `banner reads "${said}"`);
		assert(said.includes('Rate limited by X after 40 bookmarks.'), 'banner does not include the first error message');
	});

	check('a schemaVersion 2 file shows a warning and still loads', async ({ page, files }) => {
		await chooseFile(page, files.newer);
		await waitForRows(page, 30);
		const notices = await text(page, '#notices');
		assert(notices.includes('export format version 2'), `notices read "${notices}"`);
	});

	check('"Open another file" returns to the chooser', async ({ page, files }) => {
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		await page.click('#open-another');
		assert(await visible(page, '#drop-zone'), 'drop zone not shown');
		assert(!(await visible(page, '#viewer')), 'bookmark view still visible');
		assert((await rowCount(page)) === 0, 'old rows still in the page');
		await page.click('#example');
		await page.locator(ROWS).first().waitFor({ timeout: 10000 });
		assert(await visible(page, '#example-label'), 'example loads after going back');
	});

	check('the "Show more bookmarks" button loads the next batch', async ({ page, files }) => {
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		await page.click('#show-more');
		await waitForRows(page, 200);
	});

	check('dropping a file on the page loads it', async ({ page, files }) => {
		const content = readFileSync(files.small, 'utf8');
		await page.evaluate((json) => {
			const transfer = new DataTransfer();
			transfer.items.add(new File([json], 'bookmarks.json', { type: 'application/json' }));
			document.body.dispatchEvent(new DragEvent('dragover', { dataTransfer: transfer, bubbles: true, cancelable: true }));
			document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
		}, content);
		await waitForRows(page, 30);
	});

	check('long text is clamped with "Show more" / "Show less"; short text has no toggle', async ({ page, files }) => {
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		const long = page.locator('#list .bookmark[data-id="1790000000000000987"]'); // position 13: about 20,000 characters
		const toggle = long.locator('.text-toggle').first();
		assert(await toggle.isVisible(), 'no "Show more" on a 20,000-character post');
		const before = await long.locator('.post-text').first().evaluate((node) => node.clientHeight);
		await toggle.click();
		assert((await toggle.innerText()) === 'Show less', 'toggle does not change to "Show less"');
		assert((await toggle.getAttribute('aria-expanded')) === 'true', 'toggle aria-expanded not true');
		const after = await long.locator('.post-text').first().evaluate((node) => node.clientHeight);
		assert(after > before * 5, `text did not expand (${before}px -> ${after}px)`);
		const shortTexts = await page.evaluate(() =>
			[...document.querySelectorAll('#list .bookmark > .card > .card-main > .post-body > .post-text')]
				.filter((node) => node.textContent.length < 80)
				.map((node) => node.parentElement.querySelector(':scope > .text-toggle')?.checkVisibility() ?? false),
		);
		assert(shortTexts.length > 5, `expected short posts in the first batch, found ${shortTexts.length}`);
		assert(shortTexts.every((shown) => !shown), '"Show more" shown on a short post');
	});

	check('blocked avatars fall back to initials; after 5 failures no more <img> are created', async ({ page, files, blocked }) => {
		await chooseFile(page, files.big);
		await waitForRows(page, 100);
		await page.waitForFunction(() => document.querySelectorAll('#list img').length === 0, null, { timeout: 10000 });
		assert(blocked.some((entry) => entry.type === 'image'), 'no avatar image was even tried');
		const firstBatch = await page.evaluate(() => window.__imgAdded);
		assert(firstBatch > 5, `expected avatar images in the first batch, got ${firstBatch}`);
		const initials = await page.locator('#list .bookmark > .card > .avatar').allTextContents(); // one for each card (a quoted post has its own, small one); textContent: rows off screen are not rendered
		assert(initials.length === 100 && initials.every((value) => /^\S{1,2}$/.test(value)), 'some rows lost their initials');
		await page.click('#show-more');
		await waitForRows(page, 200);
		await page.waitForTimeout(300);
		const later = await page.evaluate(() => window.__imgAdded);
		assert(later === firstBatch, `${later - firstBatch} new <img> elements created after repeated failures`);
	});

	check('the example page makes no requests besides its own files', async ({ page, ownRequests, blocked, origin }) => {
		await page.click('#example');
		await page.locator(ROWS).first().waitFor({ timeout: 10000 });
		await page.click('#open-another');
		assert(blocked.length === 0, `the example page tried ${blocked.length} external request(s): ${blocked.map((entry) => `${entry.type} ${entry.url}`).join(', ')}`);
		const paths = ownRequests.map((url) => url.slice(origin.length));
		for (const name of OWN_FILES.slice(1)) assert(paths.includes('/' + name), `${name} was not loaded`);
	});
}
