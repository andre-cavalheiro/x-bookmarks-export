// Checks for a file that cannot be trusted (one received from someone else, or edited by hand): the only addresses the page turns
// into a link or a picture, and post text as X writes it (&amp; &lt; &gt;), which must read as the characters and stay text.
import {
	UNTRUSTED_COUNT,
	UNTRUSTED_IDS,
	UNTRUSTED_URLS,
	UNTRUSTED_SHOWN,
	UNTRUSTED_QUOTED_SHOWN,
	UNTRUSTED_LINK,
	UNTRUSTED_AVATAR_HOST,
} from './fixtures.mjs';
import { assert } from './expectations.mjs';
import { ROWS, rowIds, chooseFile, waitForRows, waitForResultLine, optionRows } from './ui.mjs';

const rowOf = (page, id) => page.locator(`#list .bookmark[data-id="${id}"]`);
const bodyOf = (row) => row.locator(':scope > .card > .card-main > .post-body > .post-text');

// Waits for the search to be applied (it waits for a pause in typing) and the matches to read as `wanted`.
async function waitForMarks(page, selector, wanted, what) {
	try {
		await page.waitForFunction(([css, expected]) => JSON.stringify([...document.querySelectorAll(css)].map((node) => node.textContent)) === JSON.stringify(expected), [selector, wanted], { timeout: 5000 });
	} catch {
		const seen = await page.$$eval(selector, (nodes) => nodes.map((node) => node.textContent));
		throw new Error(`${what}: the marks are ${JSON.stringify(seen)}, expected ${JSON.stringify(wanted)}`);
	}
}

async function loadUntrusted(page, files) {
	await chooseFile(page, files.untrusted);
	await waitForRows(page, UNTRUSTED_COUNT);
}

export function untrustedChecks(check) {
	check('"Open on X" goes only to x.com or twitter.com: an address elsewhere is replaced by the id-based address, or no link', async ({ page, files }) => {
		await loadUntrusted(page, files);
		const links = await page.$$eval(ROWS, (rows) =>
			Object.fromEntries(
				rows.map((row) => {
					const open = row.querySelector('.open-link');
					return [row.dataset.id, open === null ? null : { href: open.getAttribute('href'), target: open.target, rel: open.rel, text: open.textContent }];
				}),
			),
		);
		const byId = (id) => `https://x.com/i/status/${id}`;
		const want = {
			[UNTRUSTED_IDS.phish]: byId(UNTRUSTED_IDS.phish), // https://evil.example/phish
			[UNTRUSTED_IDS.lookalike]: byId(UNTRUSTED_IDS.lookalike), // https://x.com.evil.example/...
			[UNTRUSTED_IDS.noId]: null, // http://x.com/..., and the id is not all digits: no link at all
			...UNTRUSTED_URLS, // https://x.com/... and https://mobile.twitter.com/... are kept as they are
		};
		for (const [id, href] of Object.entries(want)) {
			const found = links[id];
			if (href === null) assert(found === null, `the post with id "${id}" has an "Open on X" link to ${found?.href}, expected none`);
			else {
				assert(found !== null && found.href === href, `the post ${id} opens ${found?.href ?? 'nothing'}, expected ${href}`);
				assert(found.text === 'Open on X' && found.target === '_blank' && found.rel === 'noopener noreferrer', `the link of post ${id} reads "${found.text}" (target ${found.target}, rel ${found.rel})`);
			}
		}
		const hosts = Object.values(links).filter((link) => link !== null).map((link) => new URL(link.href).hostname);
		assert(hosts.every((host) => /^(?:[a-z0-9-]+\.)*(?:x|twitter)\.com$/.test(host)), `a link leads to ${hosts.join(', ')}`);
	});

	check('a picture address is requested only when it is on twimg.com: a hand-edited file cannot make the page contact another host', async ({ page, files, blocked }) => {
		await loadUntrusted(page, files);
		for (let waited = 0; !blocked.some((entry) => new URL(entry.url).hostname === UNTRUSTED_AVATAR_HOST) && waited < 5000; waited += 50) await page.waitForTimeout(50);
		await page.waitForFunction(() => document.querySelectorAll('#list img').length === 0, null, { timeout: 10000 }); // every request has been answered
		await page.waitForTimeout(300);
		const hosts = [...new Set(blocked.map((entry) => new URL(entry.url).hostname))];
		assert(hosts.includes(UNTRUSTED_AVATAR_HOST), `no request went to ${UNTRUSTED_AVATAR_HOST}, so this check cannot tell (requests: ${hosts.join(', ') || 'none'})`);
		const elsewhere = hosts.filter((host) => host !== 'twimg.com' && !host.endsWith('.twimg.com'));
		assert(elsewhere.length === 0, `the page made requests to ${elsewhere.join(', ')}`);
		assert(!blocked.some((entry) => entry.url.includes('evil.example')), 'the page requested a picture from evil.example');
		const initials = await page.locator('#list .bookmark > .card > .avatar').allTextContents(); // one for each card (a quoted post has its own, small one)
		assert(initials.length === UNTRUSTED_COUNT && initials.every((value) => /^\S{1,2}$/.test(value)), 'some rows lost their initials');
	});

	check('post text as X writes it ("&amp;", "&lt;", "&gt;") reads as the characters, as text, with no element made from it', async ({ page, files }) => {
		await loadUntrusted(page, files);
		const entities = rowOf(page, UNTRUSTED_IDS.entities);
		const post = bodyOf(entities);
		assert((await post.textContent()) === UNTRUSTED_SHOWN, `the post reads "${await post.textContent()}", expected "${UNTRUSTED_SHOWN}"`);
		assert((await post.evaluate((node) => node.childElementCount)) === 0, 'an element was made inside the post text');
		const quoted = entities.locator('.quoted .post-text');
		assert((await quoted.textContent()) === UNTRUSTED_QUOTED_SHOWN, `the quoted post reads "${await quoted.textContent()}", expected "${UNTRUSTED_QUOTED_SHOWN}"`);
		assert((await quoted.evaluate((node) => node.childElementCount)) === 0, 'an element was made inside the quoted text');
		const made = await page.evaluate(() => document.querySelectorAll('#list b, #list i, #list strong, #list em, #list img[src=""]').length);
		assert(made === 0, `${made} elements in the list were made from the text of posts`);

		const double = await bodyOf(rowOf(page, UNTRUSTED_IDS.double)).textContent(); // "&amp;lt;" is the text "&lt;", never "<"
		assert(double === 'Double &lt;b&gt; stays text', `the post with doubled entities reads "${double}"`);

		const withLink = rowOf(page, UNTRUSTED_IDS.link);
		const link = withLink.locator('.post-text a.text-link');
		assert((await link.count()) === 1, 'the post with an address in its text has no link');
		assert((await link.getAttribute('href')) === UNTRUSTED_LINK && (await link.textContent()) === UNTRUSTED_LINK, `the link is "${await link.getAttribute('href')}", expected "${UNTRUSTED_LINK}"`);
		assert((await bodyOf(withLink).textContent()) === `Read ${UNTRUSTED_LINK} here`, `the post with a link reads "${await bodyOf(withLink).textContent()}"`);
	});

	check('a search matches and highlights inside the decoded text', async ({ page, files }) => {
		await loadUntrusted(page, files);
		const entities = rowOf(page, UNTRUSTED_IDS.entities);
		const post = bodyOf(entities);
		const marksIn = `#list .bookmark[data-id="${UNTRUSTED_IDS.entities}"]`;

		await page.fill('#search', 'chips');
		await waitForMarks(page, `${marksIn} > .card > .card-main > .post-body > .post-text mark`, ['chips'], 'searching "chips"');
		await waitForResultLine(page, 1, UNTRUSTED_COUNT);
		assert((await post.textContent()) === UNTRUSTED_SHOWN, `marking changed the text to "${await post.textContent()}"`);

		await page.fill('#search', 'fish & chips');
		await waitForMarks(page, `${marksIn} > .card > .card-main > .post-body > .post-text mark`, ['Fish', '&', 'chips'], 'searching "fish & chips"');
		await waitForResultLine(page, 1, UNTRUSTED_COUNT);
		assert((await post.textContent()) === UNTRUSTED_SHOWN, `marking changed the text to "${await post.textContent()}"`);

		await page.fill('#search', 'tea & cake'); // the quoted post's text is searched, and marked, decoded too
		await waitForMarks(page, `${marksIn} .quoted mark`, ['Tea', '&', 'cake'], 'searching "tea & cake"');
		await waitForResultLine(page, 1, UNTRUSTED_COUNT);
		assert((await entities.locator('.quoted .post-text').textContent()) === UNTRUSTED_QUOTED_SHOWN, 'marking changed the quoted text');

		await page.fill('#search', '&amp;'); // only the file spelled "&" that way: the page has no "&amp;" to find (the doubled entities show "&lt;")
		await waitForResultLine(page, 0, UNTRUSTED_COUNT);
	});

	check('the language filter names X\'s pseudo-codes: "Media only" for qme, "Undetermined" for und', async ({ page, files }) => {
		await loadUntrusted(page, files);
		const labels = (await optionRows(page, 'language')).map((row) => row.label);
		assert(labels.includes('Media only'), `the language options are ${JSON.stringify(labels)}, none is "Media only"`);
		assert(labels.includes('Undetermined') && labels.includes('English'), `the language options are ${JSON.stringify(labels)}`);
		assert(!labels.includes('qme'), 'the raw code "qme" is shown');
		await page.locator('#language-options input[value="qme"]').check();
		await waitForResultLine(page, 1, UNTRUSTED_COUNT);
		assert(JSON.stringify(await rowIds(page)) === JSON.stringify([UNTRUSTED_IDS.entities]), 'choosing "Media only" does not show the post with that code');
		assert((await page.locator('#chips').innerText()).includes('Media only'), 'the chip does not say "Media only"');
	});

	check('searching "@handle" finds the posts by that author', async ({ page, files }) => {
		await loadUntrusted(page, files);
		await page.fill('#search', '@mallory');
		await waitForResultLine(page, 3, UNTRUSTED_COUNT);
		assert(JSON.stringify(await rowIds(page)) === JSON.stringify([UNTRUSTED_IDS.phish, UNTRUSTED_IDS.lookalike, UNTRUSTED_IDS.noId]), 'the posts found are not the three by mallory');
		assert((await page.locator('#list .handle mark').first().textContent()) === '@mallory', 'the handle in the card header is not marked');
	});

	// The example's own addresses are on example.com, not on X, so its "Open on X" links are the id-based ones (which also keep an
	// invented handle out of an address on X).
	check('the example\'s "Open on X" links are id-based x.com addresses, since its own addresses are not on X', async ({ page }) => {
		await page.click('#example');
		await page.locator(ROWS).first().waitFor({ timeout: 10000 });
		const hrefs = await page.$$eval('#list .open-link', (links) => links.map((link) => link.getAttribute('href')));
		assert(hrefs.length >= 10, `${hrefs.length} "Open on X" links in the example, expected about a dozen`);
		const odd = hrefs.filter((href) => !/^https:\/\/x\.com\/i\/status\/\d+$/.test(href));
		assert(odd.length === 0, `these example links are not https://x.com/i/status/<id>: ${odd.join(', ')}`);
	});
}
