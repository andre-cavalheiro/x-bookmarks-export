// Checks for the card each bookmark is drawn as (X's post layout): the centred column, the avatar column, the header (name,
// check, @handle, date), the links it may make and the ones it must not, the action row's counts, the eight-line fold, folder
// chips and media badges, a bookmark with nothing in it, hostile text, narrow and printed pages, the keyboard, and the first
// screen of an embedded page. Every name here contains "cards:", so `node scripts/check-viewer.mjs card` runs exactly these.
import { CARD_IDS, CARD_FOLDER, CARD_HOSTILE_TEXT, cardsExport } from './fixtures.mjs';
import { assert, logic } from './expectations.mjs';
import { ROWS, chooseFile, waitForRows, resize } from './ui.mjs';
import { installMeasure } from './measure.mjs';

const CARDS = cardsExport();
const CARD_COUNT = CARDS.bookmarks.length;
const bookmarkOf = (id) => CARDS.bookmarks.find((bookmark) => bookmark.id === id);
const ACTION_KINDS = ['reply', 'repost', 'like', 'views', 'bookmark'];
const ACTION_FIELDS = { reply: ['replyCount', 'reply', 'replies'], repost: ['retweetCount', 'repost', 'reposts'], like: ['likeCount', 'like', 'likes'], views: ['viewCount', 'view', 'views'], bookmark: ['bookmarkCount', 'bookmark', 'bookmarks'] };

async function loadCards(page, files) {
	await chooseFile(page, files.cards);
	await waitForRows(page, CARD_COUNT);
	await installMeasure(page);
}

// What a card shows, read from the page: its header in order, its links, the action row and the parts under it.
const readCard = (page, id) =>
	page.locator(`${ROWS}[data-id="${id}"]`).evaluate((row) => {
		const card = row.querySelector(':scope > .card');
		const main = card?.querySelector(':scope > .card-main');
		const head = main?.querySelector(':scope > header.card-head');
		const name = head?.querySelector(':scope > .author-name');
		const date = head?.querySelector(':scope > .post-date');
		return {
			structure: {
				card: card !== null,
				avatar: card?.firstElementChild?.matches('span.avatar') ?? false,
				main: [...(main?.children ?? [])].map((child) => `${child.tagName.toLowerCase()}.${child.className}`),
			},
			head: [...(head?.children ?? [])].map((child) => `${child.tagName.toLowerCase()}.${child.getAttribute('class')}`),
			name: name ? { tag: name.tagName.toLowerCase(), text: name.textContent, href: name.getAttribute('href'), target: name.target ?? null, rel: name.rel ?? null } : null,
			verified: head?.querySelectorAll(':scope > svg.verified').length ?? 0,
			verifiedHidden: head?.querySelector(':scope > svg.verified')?.getAttribute('aria-hidden') ?? null,
			verifiedSaid: head?.querySelector(':scope > .visually-hidden')?.textContent ?? null,
			handle: head?.querySelector(':scope > .handle')?.textContent ?? null,
			date: date ? { tag: date.tagName.toLowerCase(), text: date.textContent, href: date.getAttribute('href'), title: date.title, target: date.target ?? null, rel: date.rel ?? null } : null,
			open: head?.querySelector(':scope > a.open-link')?.getAttribute('href') ?? null,
			mediaSlot: main?.querySelector(':scope > .media-slot')?.childNodes.length ?? -1,
			actions: main?.querySelector(':scope > ul.actions')
				? {
						label: main.querySelector(':scope > ul.actions').getAttribute('aria-label'),
						hidden: main.querySelector(':scope > ul.actions').getAttribute('aria-hidden'),
						items: [...main.querySelectorAll(':scope > ul.actions > li')].map((li) => ({
							tag: li.className,
							kind: li.dataset.kind,
							icon: li.firstElementChild?.tagName.toLowerCase() === 'svg' && li.firstElementChild.getAttribute('aria-hidden') === 'true',
							num: li.querySelector('.num')?.textContent ?? null,
							said: li.querySelector('.visually-hidden')?.textContent ?? null,
							hidden: li.getAttribute('aria-hidden'),
						})),
					}
				: null,
			chips: [...(main?.querySelectorAll(':scope > .chips > .folder-chip') ?? [])].map((chip) => chip.textContent),
			badges: [...(main?.querySelectorAll(':scope > .badges > .badge') ?? [])].map((badge) => badge.textContent),
			shownParts: [...(main?.children ?? [])].filter((child) => child.checkVisibility()).map((child) => child.className),
			avatar: card?.querySelector(':scope > .avatar')?.textContent ?? null,
		};
	});

const MAIN_PARTS = ['header.card-head', 'div.post-body', 'div.media-slot', 'div.quote-slot', 'ul.actions', 'div.chips', 'div.badges'];

export function cardChecks(check) {
	check('cards: the list is a centred column no wider than 640px, at 1200px beside the panel and at 700px under it', async ({ page, files }) => {
		await loadCards(page, files);
		for (const width of [1200, 700]) {
			await resize(page, width);
			const box = await page.evaluate(() => {
				const rect = (id) => document.getElementById(id).getBoundingClientRect();
				const layout = rect('layout');
				const filters = document.getElementById('filters');
				const stacked = getComputedStyle(document.getElementById('layout')).flexDirection === 'column';
				const start = stacked || !filters.checkVisibility() ? layout.left : filters.getBoundingClientRect().right + parseFloat(getComputedStyle(document.getElementById('layout')).columnGap);
				const list = rect('list');
				const cards = [...document.querySelectorAll('#list .bookmark')].map((row) => row.getBoundingClientRect());
				return { width: list.width, left: list.left - start, right: layout.right - list.right, cards: cards.map((card) => [card.left, card.width]) };
			});
			assert(box.width <= 640 && box.width >= 500, `at ${width}px the list is ${Math.round(box.width)}px wide, expected about 600px and at most 640px`);
			assert(Math.abs(box.left - box.right) <= 1, `at ${width}px the list is not centred in its room: ${Math.round(box.left)}px on its left, ${Math.round(box.right)}px on its right`);
			assert(box.cards.every(([left, cardWidth]) => Math.abs(cardWidth - box.width) <= 1 && Math.abs(left - box.cards[0][0]) <= 0.5), `at ${width}px the cards are not as wide as the column: ${JSON.stringify(box.cards)}`);
		}
	});

	check('cards: every card has a 40px round avatar in a column of its own, with the text beside it at the same place on every card', async ({ page, files }) => {
		await loadCards(page, files);
		const cards = await page.$$eval(`${ROWS} > .card`, (nodes) =>
			nodes.map((card) => {
				const avatar = card.querySelector(':scope > .avatar').getBoundingClientRect();
				const main = card.querySelector(':scope > .card-main').getBoundingClientRect();
				return { avatar: [avatar.left, avatar.width, avatar.height], radius: getComputedStyle(card.querySelector(':scope > .avatar')).borderRadius, main: main.left, column: getComputedStyle(card).gridTemplateColumns };
			}),
		);
		assert(cards.length === CARD_COUNT, `${cards.length} cards with an avatar and a main part, expected ${CARD_COUNT}`);
		for (const card of cards) {
			assert(card.avatar[1] === 40 && card.avatar[2] === 40 && card.radius === '50%', `an avatar is ${card.avatar[1]}x${card.avatar[2]}px with radius ${card.radius}, expected 40x40 and round`);
			assert(card.column.startsWith('40px '), `a card's columns are ${card.column}, expected a 40px avatar column first`);
			assert(Math.abs(card.avatar[0] - cards[0].avatar[0]) <= 0.5 && Math.abs(card.main - cards[0].main) <= 0.5, 'the avatars or the text do not line up from card to card');
			assert(card.main >= card.avatar[0] + 40 + 8, `the text starts ${Math.round(card.main - card.avatar[0])}px after the avatar's left edge, not beside it`);
		}
	});

	check('cards: the DOM of a card is the agreed one (avatar, then header, text, media and quote places, action row, chips, badges); a repost label sits above the card and a quoted post in its place', async ({ page, files }) => {
		await loadCards(page, files);
		for (const id of Object.values(CARD_IDS)) {
			const card = await readCard(page, id);
			assert(card.structure.card && card.structure.avatar, `card ${id}: no div.card starting with span.avatar`);
			assert(JSON.stringify(card.structure.main) === JSON.stringify(MAIN_PARTS), `card ${id}: div.card-main holds ${JSON.stringify(card.structure.main)}, expected ${JSON.stringify(MAIN_PARTS)}`);
			assert(card.mediaSlot === 0, `card ${id}: the media place is not empty`);
		}
		await page.click('#open-another');
		await page.click('#example');
		await page.locator(ROWS).first().waitFor({ timeout: 10000 });
		const example = await page.evaluate(() => ({
			repost: [...document.querySelectorAll('#list .repost-label')].map((label) => label.parentElement.matches('article.bookmark') && label.nextElementSibling?.matches('div.card') && label.textContent === 'Reposted'),
			quoted: [...document.querySelectorAll('#list .quoted')].map((quoted) => quoted.parentElement.matches('.card-main > .quote-slot')),
		}));
		assert(example.repost.length >= 1 && example.repost.every(Boolean), `the "Reposted" labels are not article.bookmark > p.repost-label before div.card: ${JSON.stringify(example.repost)}`);
		assert(example.quoted.length >= 1 && example.quoted.every(Boolean), `the quoted posts are not in .card-main > .quote-slot: ${JSON.stringify(example.quoted)}`);
	});

	check('cards: the header shows the name, @handle and the date as X writes it (UTC, no year in the current one), with the check only for a verified author', async ({ page, files }) => {
		await loadCards(page, files);
		const full = await readCard(page, CARD_IDS.full);
		const fullTime = Date.parse(bookmarkOf(CARD_IDS.full).createdAt);
		const wantFull = logic.formatCardDate(fullTime);
		assert(/^[A-Z][a-z]{2} \d{1,2}$/.test(wantFull), `formatCardDate gives "${wantFull}" for a date in the current year`);
		assert(JSON.stringify(full.head) === JSON.stringify(['a.author-name', 'svg.verified', 'span.visually-hidden', 'span.handle', 'a.post-date', 'a.open-link']), `the verified author's header is ${JSON.stringify(full.head)}`);
		assert(full.name.text === 'Alice Archer' && full.handle === '@Alice_B', `the header reads "${full.name.text}" "${full.handle}"`);
		assert(full.verified === 1 && full.verifiedHidden === 'true' && full.verifiedSaid === 'Verified account', `the check: ${full.verified} icons, aria-hidden ${full.verifiedHidden}, said "${full.verifiedSaid}"`);
		assert(full.date.text === wantFull, `the date reads "${full.date.text}", expected "${wantFull}"`);
		assert(full.date.title === `${logic.formatUtcDate(fullTime)}, 10:00 UTC`, `the date's full form is "${full.date.title}"`);

		const older = await readCard(page, CARD_IDS.older);
		const olderTime = Date.parse(bookmarkOf(CARD_IDS.older).createdAt);
		assert(older.verified === 0 && older.verifiedSaid === null, 'an author who is not verified has the check');
		assert(older.date.text === 'Dec 14, 2023' && older.date.text === logic.formatCardDate(olderTime), `the 2023 post's date reads "${older.date.text}"`);
		assert(older.date.title === '14 Dec 2023, 23:30 UTC', `the 2023 post's full date is "${older.date.title}"`);
		const hostile = await readCard(page, CARD_IDS.hostile);
		assert(hostile.verified === 0 && hostile.handle === '@x/../evil', `the unverified author with an odd handle: ${hostile.verified} checks, handle "${hostile.handle}"`);
	});

	check('cards: the name links to https://x.com/<handle> only for a handle X allows; for "x/../evil" it is plain text, and no link carries that handle', async ({ page, files }) => {
		await loadCards(page, files);
		const full = await readCard(page, CARD_IDS.full);
		assert(full.name.tag === 'a' && full.name.href === 'https://x.com/Alice_B' && full.name.target === '_blank' && full.name.rel === 'noopener noreferrer', `the name of @Alice_B is ${JSON.stringify(full.name)}`);
		assert(logic.profileUrl('Alice_B') === full.name.href, 'the page and profileUrl disagree');
		const hostile = await readCard(page, CARD_IDS.hostile);
		assert(hostile.name.tag === 'span' && hostile.name.href === null && hostile.name.text === 'Evil Person', `the name of "x/../evil" is ${JSON.stringify(hostile.name)}`);
		const minimal = await readCard(page, CARD_IDS.minimal);
		assert(minimal.name.tag === 'span' && minimal.name.text === 'Unknown author', `the name of the bookmark with no author is ${JSON.stringify(minimal.name)}`);
		const evil = await page.$$eval('#list a', (links) => links.map((link) => link.getAttribute('href')).filter((href) => href.includes('evil')));
		assert(evil.length === 0, `links carry the odd handle: ${evil.join(', ')}`);
	});

	check('cards: the date links to the post\'s allowlisted address (as "Open on X" does); with no address it is plain text, and with no date there is none', async ({ page, files }) => {
		await loadCards(page, files);
		for (const id of [CARD_IDS.full, CARD_IDS.hostile, CARD_IDS.older]) {
			const bookmark = bookmarkOf(id);
			const want = logic.openOnXUrl([bookmark.url], bookmark.id);
			const card = await readCard(page, id);
			assert(want !== null && card.date.tag === 'a' && card.date.href === want && card.open === want, `card ${id}: the date links to ${card.date.href} and "Open on X" to ${card.open}, expected ${want}`);
			assert(card.date.target === '_blank' && card.date.rel === 'noopener noreferrer', `card ${id}: the date link opens with target ${card.date.target}, rel ${card.date.rel}`);
		}
		assert((await readCard(page, CARD_IDS.full)).date.href === `https://x.com/Alice_B/status/${CARD_IDS.full}`, 'the post with its own address on x.com does not link to it');
		const unlinked = await readCard(page, CARD_IDS.eight); // a date, and an id that is not a number with no address: nothing on X to link to
		assert(unlinked.date !== null && unlinked.date.tag === 'span' && unlinked.date.href === null && unlinked.open === null && unlinked.date.text === 'Jan 2, 2024', `the post with no address on X shows its date as ${JSON.stringify(unlinked.date)} and "Open on X" ${unlinked.open}`);
		const minimal = await readCard(page, CARD_IDS.minimal);
		assert(minimal.date === null && minimal.open === null, `the bookmark with no date and no address shows ${JSON.stringify({ date: minimal.date, open: minimal.open })}`);
	});

	check('cards: the action row shows reply, repost, like, views and bookmark with X\'s short counts ("1.2K"), no number for a zero or missing one, and the exact count for a screen reader', async ({ page, files }) => {
		await loadCards(page, files);
		for (const id of [CARD_IDS.full, CARD_IDS.older]) {
			const bookmark = bookmarkOf(id);
			const card = await readCard(page, id);
			assert(card.actions.label === 'Post statistics', `card ${id}: the action row is named "${card.actions.label}"`);
			assert(JSON.stringify(card.actions.items.map((item) => item.kind)) === JSON.stringify(ACTION_KINDS) && card.actions.items.every((item) => item.tag === 'action' && item.icon), `card ${id}: the actions are ${JSON.stringify(card.actions.items)}`);
			for (const item of card.actions.items) {
				const [field, one, many] = ACTION_FIELDS[item.kind];
				const value = bookmark[field];
				const short = logic.formatCount(value);
				if (short === '') {
					assert(item.num === null && item.said === null && item.hidden === 'true', `card ${id}: ${item.kind} (${value}) shows ${JSON.stringify(item)}, expected no number`);
				} else {
					const exact = `${value.toLocaleString('en')} ${value === 1 ? one : many}`;
					assert(item.num === short && item.said === exact && item.hidden === null, `card ${id}: ${item.kind} (${value}) shows "${item.num}" and says "${item.said}", expected "${short}" and "${exact}"`);
				}
			}
		}
		const full = await readCard(page, CARD_IDS.full);
		assert(JSON.stringify(full.actions.items.map((item) => item.num)) === JSON.stringify(['87', '1.2K', null, '48.2K', null]), `the full post's numbers are ${JSON.stringify(full.actions.items.map((item) => item.num))}`);
		const older = await readCard(page, CARD_IDS.older);
		assert(older.actions.items[2].num === '3.4M' && older.actions.items[4].num === '12', `the older post's like and bookmark read ${older.actions.items[2].num} and ${older.actions.items[4].num}`);
	});

	check('cards: a bookmark with only an id (no author, handle, avatar, text, counts, media or folders) renders without an error and shows no empty numbers', async ({ page, files }) => {
		await loadCards(page, files); // a page error or console error fails this check
		const minimal = await readCard(page, CARD_IDS.minimal);
		assert(minimal.avatar === '?' && minimal.name.text === 'Unknown author' && minimal.handle === null, `the minimal card shows avatar "${minimal.avatar}", name ${JSON.stringify(minimal.name)}, handle ${minimal.handle}`);
		assert(minimal.actions.items.length === 5 && minimal.actions.items.every((item) => item.num === null && item.hidden === 'true') && minimal.actions.hidden === 'true', `the minimal card's actions are ${JSON.stringify(minimal.actions)}`);
		assert(JSON.stringify(minimal.shownParts) === JSON.stringify(['card-head', 'actions']), `the minimal card shows ${JSON.stringify(minimal.shownParts)}, expected only its header and the action row`);
		const empty = await page.$$eval('#list .num', (nums) => nums.filter((num) => num.textContent.trim() === '').length);
		assert(empty === 0, `${empty} empty numbers in the list`);
	});

	check('cards: the text folds at eight lines: eight lines show whole with no "Show more", nine fold to eight with a measured "Show more"', async ({ page, files }) => {
		await loadCards(page, files);
		const fold = (id) =>
			page.locator(`${ROWS}[data-id="${id}"] .card-main > .post-body`).evaluate((body) => {
				const paragraph = body.querySelector('.post-text');
				const toggle = body.querySelector('.text-toggle');
				return { lines: paragraph.clientHeight / parseFloat(getComputedStyle(paragraph).lineHeight), clamped: paragraph.classList.contains('clamped'), toggle: toggle.checkVisibility() ? toggle.textContent : null };
			});
		await page.waitForFunction((id) => document.querySelector(`#list .bookmark[data-id="${id}"] .text-toggle`)?.checkVisibility(), CARD_IDS.nine, { timeout: 3000 }).catch(() => {});
		const eight = await fold(CARD_IDS.eight);
		const nine = await fold(CARD_IDS.nine);
		assert(eight.toggle === null && !eight.clamped && Math.round(eight.lines) === 8, `eight lines: ${JSON.stringify(eight)}, expected all eight shown with no toggle`);
		assert(nine.toggle === 'Show more' && nine.clamped && Math.round(nine.lines) === 8, `nine lines: ${JSON.stringify(nine)}, expected eight shown and "Show more"`);
		await page.click(`${ROWS}[data-id="${CARD_IDS.nine}"] .text-toggle`);
		const open = await fold(CARD_IDS.nine);
		assert(open.toggle === 'Show less' && !open.clamped && Math.round(open.lines) === 9, `after "Show more": ${JSON.stringify(open)}`);
	});

	check('cards: the folder chips and today\'s media badges (photos, link domain) are on the card', async ({ page, files }) => {
		await loadCards(page, files);
		const full = await readCard(page, CARD_IDS.full);
		assert(JSON.stringify(full.chips) === JSON.stringify([CARD_FOLDER.name]), `the folder chips read ${JSON.stringify(full.chips)}`);
		assert(JSON.stringify(full.badges) === JSON.stringify(['2 photos', 'example.com']), `the badges read ${JSON.stringify(full.badges)}`);
		assert(full.shownParts.includes('chips') && full.shownParts.includes('badges'), `the chips or badges are not shown: ${JSON.stringify(full.shownParts)}`);
	});

	check('cards: hostile text makes no data: or javascript: link and no element; markup in it stays text', async ({ page, files }) => {
		await loadCards(page, files);
		const seen = await page.locator(`${ROWS}[data-id="${CARD_IDS.hostile}"]`).evaluate((row) => {
			const paragraph = row.querySelector('.card-main > .post-body > .post-text');
			return { text: paragraph.textContent, elements: [...paragraph.children].map((child) => `${child.tagName.toLowerCase()} ${child.getAttribute('href')}`) };
		});
		assert(seen.text === CARD_HOSTILE_TEXT, `the hostile text reads "${seen.text}"`);
		assert(JSON.stringify(seen.elements) === JSON.stringify(['a https://example.com/ok']), `the hostile text holds ${JSON.stringify(seen.elements)}, expected only the link to https://example.com/ok`);
		const links = await page.$$eval('#list a', (nodes) => nodes.map((node) => node.getAttribute('href')));
		const bad = links.filter((href) => !href.startsWith('https://'));
		assert(links.length > 0 && bad.length === 0, `links that are not https: ${bad.join(', ')}`);
		assert(!links.some((href) => /^\s*(data|javascript):/i.test(href)), 'a data: or javascript: link');
		const made = await page.evaluate(() => document.querySelectorAll('#list b, #list img, #list script, #list [onerror]').length);
		assert(made === 0, `${made} elements were made from the text`);
	});

	check('cards: at 320 and 390px, and printed, the cards do not reach past the page\'s sides', async ({ page, files }) => {
		await loadCards(page, files);
		const fit = (what) =>
			page.evaluate((label) => {
				const wide = window.__measure.pastEdges(document.getElementById('list'));
				return { label, wide, page: document.documentElement.scrollWidth, width: innerWidth };
			}, what);
		const results = [];
		for (const width of [320, 390]) {
			await resize(page, width, 800);
			results.push(await fit(`${width}px`));
		}
		await page.emulateMedia({ media: 'print' });
		for (const width of [390, 800]) {
			await resize(page, width, 800);
			results.push(await fit(`printed at ${width}px`));
		}
		for (const result of results) assert(result.wide.length === 0 && result.page <= result.width, `${result.label}: the page is ${result.page}px wide for ${result.width}px and these reach past it: ${result.wide.slice(0, 6).join('; ')}`);
	});

	check('cards: Tab reaches the name link, the date link and "Open on X" in that order, each with a visible, unclipped focus ring', async ({ page, files }) => {
		await loadCards(page, files);
		for (const width of [1200, 390]) {
			await resize(page, width, 900);
			const row = `${ROWS}[data-id="${CARD_IDS.full}"]`;
			await page.locator(row).scrollIntoViewIfNeeded();
			await page.evaluate((selector) => {
				const stops = window.__measure.tabStops();
				const first = document.querySelector(`${selector} a.author-name`);
				stops[stops.indexOf(first) - 1].focus(); // the stop before the card: Tab goes on from there
			}, row);
			for (const part of ['a.author-name', 'a.post-date', 'a.open-link']) {
				await page.keyboard.press('Tab');
				const step = await page.evaluate(([selector, wanted]) => ({ on: document.activeElement === document.querySelector(`${selector} ${wanted}`), ring: window.__measure.ring() }), [row, part]);
				assert(step.on, `at ${width}px Tab went to ${step.ring.element}, expected the card's ${part}`);
				const { ring } = step;
				assert(ring.style !== 'none' && ring.width >= 2 && ring.contrast >= 3 && ring.opacity === 1 && ring.clippedBy.length === 0, `at ${width}px the ring of ${part} is ${JSON.stringify(ring)}`);
			}
		}
	});

	check(
		'cards: an embedded page opens with no focus ring around its title; Tab still rings the controls, and a file opened later still takes focus to the title',
		async ({ page }) => {
			await waitForRows(page, 30);
			await installMeasure(page);
			const first = await page.evaluate(() => {
				const title = document.getElementById('viewer-title');
				return { focused: document.activeElement === title, visible: title.matches(':focus-visible'), outline: getComputedStyle(title).outlineStyle };
			});
			assert(!first.visible && (!first.focused || first.outline === 'none'), `the title of the embedded page starts ${JSON.stringify(first)}: a focus ring is drawn around it`);
			await page.keyboard.press('Tab');
			const ring = await page.evaluate(() => (document.activeElement === document.body ? null : window.__measure.ring()));
			assert(ring !== null && ring.style !== 'none' && ring.width >= 2 && ring.contrast >= 3, `Tab gives the first control the ring ${JSON.stringify(ring)}`);
			await page.click('#open-another');
			await page.click('#example');
			await page.locator(ROWS).first().waitFor({ timeout: 10000 });
			assert(await page.evaluate(() => document.activeElement === document.getElementById('viewer-title')), 'opening the example from the chooser no longer takes focus to the title');
		},
		{ open: 'embedded' },
	);
}
