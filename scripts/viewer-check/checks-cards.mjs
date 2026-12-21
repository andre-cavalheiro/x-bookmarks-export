// Checks for the card each bookmark is drawn as (X's post layout): the centred column, the avatar column, the header (name,
// check, @handle, date), the links it may make and the ones it must not, the action row's counts, the eight-line fold, folder
// chips and media badges, a bookmark with nothing in it, hostile text, narrow and printed pages, the keyboard, the quoted post
// (its box, four-line fold, one level, text, hostile text, colours) and the repost line, and the first screen of an embedded
// page. Every name here contains "cards:", so `node scripts/check-viewer.mjs card` runs exactly these.
import { CARD_IDS, CARD_FOLDER, CARD_HOSTILE_TEXT, CARD_QUOTE, cardsExport } from './fixtures.mjs';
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
			mediaSlot: [...(main?.querySelector(':scope > .media-slot')?.childNodes ?? [{ nodeName: 'none' }])].map((node) => (node.nodeType === 1 ? `${node.tagName.toLowerCase()}.${node.className}` : node.nodeName)),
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

// The quoted post of a card, read from the page: its box, the header inside it (avatar, name, handle, date), its text and links.
const readQuote = (page, id) =>
	page.locator(`${ROWS}[data-id="${id}"]`).evaluate((row) => {
		const boxes = [...row.querySelectorAll('.quoted')];
		const box = boxes[0] ?? null;
		if (box === null) return { count: 0 };
		const style = getComputedStyle(box);
		const head = box.querySelector(':scope > .quoted-head');
		const avatar = head?.querySelector(':scope > .avatar') ?? null;
		const avatarBox = avatar?.getBoundingClientRect();
		const date = head?.querySelector(':scope > .post-date') ?? null;
		const paragraph = box.querySelector(':scope > .quoted-body > .post-text');
		const part = (selector) => head?.querySelector(`:scope > ${selector}`)?.textContent ?? null;
		return {
			count: boxes.length,
			nested: box.querySelectorAll('.quoted').length,
			parent: box.parentElement.className,
			border: { width: style.borderTopWidth, style: style.borderTopStyle, color: style.borderTopColor, radius: style.borderTopLeftRadius },
			head: [...(head?.children ?? [])].map((child) => `${child.tagName.toLowerCase()}.${child.getAttribute('class')}`),
			avatar: avatar ? { width: avatarBox.width, height: avatarBox.height, radius: getComputedStyle(avatar).borderRadius, text: avatar.textContent, hidden: avatar.getAttribute('aria-hidden'), images: avatar.querySelectorAll('img').length } : null,
			name: part('.author-name'),
			nameTag: head?.querySelector(':scope > .author-name')?.tagName.toLowerCase() ?? null,
			handle: part('.handle'),
			date: date ? { tag: date.tagName.toLowerCase(), text: date.textContent, href: date.getAttribute('href'), title: date.title, target: date.target ?? null, rel: date.rel ?? null } : null,
			text: paragraph?.textContent ?? null,
			textKids: [...(paragraph?.children ?? [])].map((child) => `${child.tagName.toLowerCase()} ${child.getAttribute('href')} ${child.getAttribute('target')} ${child.getAttribute('rel')}`),
			made: box.querySelectorAll('b, i, img:not(.avatar img), script, style, [onerror], [onclick]').length,
			hrefs: [...box.querySelectorAll('a')].map((link) => link.getAttribute('href')),
			boxText: box.textContent,
		};
	});

// The fold of the quoted text (or of the post's own): lines shown, whether it is clamped, the toggle's words and state.
const readFold = (page, id, body = '.quoted-body') =>
	page.locator(`${ROWS}[data-id="${id}"] ${body}`).first().evaluate((node) => {
		const paragraph = node.querySelector('.post-text');
		const toggle = node.querySelector('.text-toggle');
		return {
			lines: paragraph.clientHeight / parseFloat(getComputedStyle(paragraph).lineHeight),
			clamp: getComputedStyle(paragraph).webkitLineClamp,
			clamped: paragraph.classList.contains('clamped'),
			toggle: toggle.checkVisibility() ? toggle.textContent : null,
			expanded: toggle.getAttribute('aria-expanded'),
			measured: paragraph.dataset.clampWidth !== undefined,
		};
	});

// Brings the card to the screen and waits until the page has measured the folds of its texts at the width it is shown at.
async function measuredFold(page, id) {
	const row = page.locator(`${ROWS}[data-id="${id}"]`);
	await row.scrollIntoViewIfNeeded();
	await page.waitForFunction((rowId) => [...document.querySelectorAll(`#list .bookmark[data-id="${rowId}"] .post-text`)].every((paragraph) => paragraph.dataset.clampWidth === String(document.getElementById('list').clientWidth)), id, { timeout: 5000 });
}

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
			// The media place holds nothing but X's media grid, and only for a post with media (here the photos are not answered, so
			// the grid gives way to the badges as soon as they fail: it may be there or already gone).
			const allowed = id === CARD_IDS.full ? [[], ['div.media-grid layout-two']] : [[]];
			assert(allowed.some((kids) => JSON.stringify(kids) === JSON.stringify(card.mediaSlot)), `card ${id}: the media place holds ${JSON.stringify(card.mediaSlot)}`);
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

	check('cards: the folder chips are on the card, and today\'s badges (photos, link domain) take the place of photos that cannot load', async ({ page, files }) => {
		await loadCards(page, files);
		// The checks answer no picture request, so the full post's two photos fail and its badges are shown instead (ruling R18:
		// the badges are the fallback for media that cannot be shown; checks-media.mjs covers the photos that do load).
		await page.waitForFunction((id) => document.querySelector(`#list .bookmark[data-id="${id}"] .card-main > .badges`)?.checkVisibility(), CARD_IDS.full, { timeout: 8000 });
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
		// The only pictures in the list are the page's own avatars and photos (on twimg.com), never one made from the text.
		const made = await page.evaluate(() => document.querySelectorAll('#list b, #list img:not(.avatar > img):not(.media-item > img), #list script, #list [onerror]').length);
		assert(made === 0, `${made} elements were made from the text`);
		const pictures = await page.$$eval('#list img', (images) => images.map((image) => image.src).filter((src) => !src.startsWith('https://pbs.twimg.com/')));
		assert(pictures.length === 0, `pictures from elsewhere: ${pictures.join(', ')}`);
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

	// ---- the quoted post ------------------------------------------------------------------------------------------------

	check('cards: quote: a quoted post is a rounded box with a 1px border holding a 20px round avatar, the name, @handle and the date as X writes it (UTC: the year only for an earlier one)', async ({ page, files }) => {
		await loadCards(page, files);
		const past = await readQuote(page, CARD_IDS.quote);
		assert(past.count === 1 && past.parent === 'quote-slot', `the quote is ${JSON.stringify({ count: past.count, parent: past.parent })}, expected one div.quoted in the quote place`);
		assert(past.border.width === '1px' && past.border.style === 'solid' && parseFloat(past.border.radius) >= 12, `the box's border is ${JSON.stringify(past.border)}, expected 1px solid and rounded`);
		assert(past.avatar !== null && past.avatar.width === 20 && past.avatar.height === 20 && past.avatar.radius === '50%' && past.avatar.hidden === 'true', `the quote's avatar is ${JSON.stringify(past.avatar)}, expected a round 20x20 one hidden from screen readers`);
		assert(past.avatar.text === 'QQ' && past.avatar.images === 0, `the quote's avatar shows "${past.avatar.text}" with ${past.avatar.images} pictures, expected the initials "QQ" and no picture yet`);
		assert(JSON.stringify(past.head.map((part) => part.split('.')[0] + '.' + part.split('.')[1].split(' ')[0])) === JSON.stringify(['span.avatar', 'span.author-name', 'span.handle', 'a.post-date']), `the quote's header is ${JSON.stringify(past.head)}, expected avatar, name, handle, date in that order`);
		assert(past.name === 'Quinn Quoted' && past.handle === '@Quinn_Q', `the quote's author reads "${past.name}" "${past.handle}"`);
		const pastTime = Date.parse('2023-12-31T23:30:00.000Z');
		assert(past.date.text === 'Dec 31, 2023' && past.date.text === logic.formatCardDate(pastTime), `the quote from 2023 shows the date "${past.date.text}", expected "Dec 31, 2023" (UTC, with the year)`);
		assert(past.date.title === `${logic.formatUtcDate(pastTime)}, 23:30 UTC`, `the quote's full date is "${past.date.title}"`);
		assert(past.date.tag === 'a' && past.date.href === CARD_QUOTE.url && past.date.target === '_blank' && past.date.rel === 'noopener noreferrer', `the quote's date is ${JSON.stringify(past.date)}, expected a link to its address on x.com`);

		const now = await readQuote(page, CARD_IDS.quoteNow); // a minute after the new year began in UTC: this year, so no year; no address of its own, so the id makes one
		const nowTime = Date.parse(`${new Date().getUTCFullYear()}-01-01T00:30:00.000Z`);
		assert(now.date.text === 'Jan 1' && now.date.text === logic.formatCardDate(nowTime), `the quote from this year shows "${now.date.text}", expected "Jan 1"`);
		assert(now.date.tag === 'a' && now.date.href === 'https://x.com/i/status/1790000000000000302', `the quote with only an id links to ${now.date.href}`);

		const evil = await page.$$eval(`${ROWS}[data-id="${CARD_IDS.quote}"] .quoted a`, (links) => links.filter((link) => link.className.includes('author-name') || link.className.includes('handle')).length);
		assert(evil === 0 && past.nameTag === 'span', `the quote's author is ${past.nameTag}, expected plain text (no link)`);
	});

	check('cards: quote: the quoted text folds at four lines with a measured "Show more": four lines show whole, five fold to four, the toggle opens and closes them, and the post\'s own text still folds at eight', async ({ page, files }) => {
		await loadCards(page, files);
		for (const id of [CARD_IDS.quoteFour, CARD_IDS.quoteFive]) await measuredFold(page, id);
		const four = await readFold(page, CARD_IDS.quoteFour);
		const five = await readFold(page, CARD_IDS.quoteFive);
		assert(four.toggle === null && !four.clamped && Math.round(four.lines) === 4, `four lines: ${JSON.stringify(four)}, expected all four shown with no toggle`);
		assert(five.toggle === 'Show more' && five.clamped && Math.round(five.lines) === 4 && five.clamp === '4' && five.expanded === 'false', `five lines: ${JSON.stringify(five)}, expected four shown and "Show more"`);
		await page.click(`${ROWS}[data-id="${CARD_IDS.quoteFive}"] .quoted .text-toggle`);
		const open = await readFold(page, CARD_IDS.quoteFive);
		assert(open.toggle === 'Show less' && !open.clamped && Math.round(open.lines) === 5 && open.expanded === 'true', `after "Show more": ${JSON.stringify(open)}`);
		await page.click(`${ROWS}[data-id="${CARD_IDS.quoteFive}"] .quoted .text-toggle`);
		const closed = await readFold(page, CARD_IDS.quoteFive);
		assert(closed.toggle === 'Show more' && closed.clamped && Math.round(closed.lines) === 4, `after "Show less": ${JSON.stringify(closed)}`);
		const toggles = await page.locator(`${ROWS}[data-id="${CARD_IDS.quoteFive}"] .text-toggle`).evaluateAll((nodes) => nodes.filter((node) => node.checkVisibility()).map((node) => node.closest('.quoted') ? 'quote' : 'post'));
		assert(JSON.stringify(toggles) === JSON.stringify(['quote']), `the card shows the toggles ${JSON.stringify(toggles)}, expected only the quote's (the post's own text is one line)`);

		await measuredFold(page, CARD_IDS.nine);
		const nine = await readFold(page, CARD_IDS.nine, '.post-body');
		assert(nine.clamp === '8' && Math.round(nine.lines) === 8 && nine.toggle === 'Show more', `the post's own text folds as ${JSON.stringify(nine)}, expected eight lines`);
	});

	check('cards: quote: whether the quoted text folds is measured at the width it is shown at: three lines on a desktop fit, on a phone they run to more than four and fold', async ({ page, files }) => {
		await loadCards(page, files);
		await resize(page, 1200);
		await measuredFold(page, CARD_IDS.quoteWrap);
		const wide = await readFold(page, CARD_IDS.quoteWrap);
		assert(wide.toggle === null && !wide.clamped && wide.lines <= 4, `at 1200px the wrapping quote is ${JSON.stringify(wide)}, expected up to four lines and no toggle`);
		await resize(page, 320, 800);
		await page.locator(`${ROWS}[data-id="${CARD_IDS.quoteWrap}"]`).scrollIntoViewIfNeeded();
		await page.waitForFunction((id) => document.querySelector(`#list .bookmark[data-id="${id}"] .quoted .text-toggle`)?.checkVisibility(), CARD_IDS.quoteWrap, { timeout: 5000 }).catch(() => {});
		const narrow = await readFold(page, CARD_IDS.quoteWrap);
		assert(narrow.toggle === 'Show more' && narrow.clamped && Math.round(narrow.lines) === 4, `at 320px the wrapping quote is ${JSON.stringify(narrow)}, expected four lines and "Show more"`);
		await resize(page, 1200);
		await page.locator(`${ROWS}[data-id="${CARD_IDS.quoteWrap}"]`).scrollIntoViewIfNeeded();
		await page.waitForFunction((id) => !document.querySelector(`#list .bookmark[data-id="${id}"] .quoted .text-toggle`)?.checkVisibility(), CARD_IDS.quoteWrap, { timeout: 5000 }).catch(() => {});
		const again = await readFold(page, CARD_IDS.quoteWrap);
		assert(again.toggle === null && !again.clamped, `back at 1200px the quote is ${JSON.stringify(again)}, expected no toggle`);
	});

	check('cards: quote: one level deep: a quote of a quote shows only the outer quote (its author, date and text), nothing of the inner one', async ({ page, files }) => {
		await loadCards(page, files);
		const deep = await readQuote(page, CARD_IDS.quoteDeep);
		assert(deep.count === 1 && deep.nested === 0, `the quote of a quote makes ${deep.count} boxes with ${deep.nested} inside the first, expected one box with none inside`);
		assert(deep.name === 'Olive Outer' && deep.handle === '@olive_outer' && deep.text === 'Outer quoted words.', `the outer quote reads "${deep.name}" "${deep.handle}" "${deep.text}"`);
		const row = await page.locator(`${ROWS}[data-id="${CARD_IDS.quoteDeep}"]`).evaluate((node) => node.textContent);
		for (const inner of [CARD_QUOTE.inner, CARD_QUOTE.innerName, CARD_QUOTE.innerHandle]) assert(!row.includes(inner), `the card shows "${inner}" from the quote inside the quote`);
	});

	check('cards: quote: the quoted text is decoded and linkified like the post\'s own (&amp; and &lt; read as & and <, an https address is a link that opens in a new tab and tells X nothing)', async ({ page, files }) => {
		await loadCards(page, files);
		const quote = await readQuote(page, CARD_IDS.quote);
		assert(quote.text === CARD_QUOTE.shown, `the quoted text reads "${quote.text}", expected "${CARD_QUOTE.shown}"`);
		assert(JSON.stringify(quote.textKids) === JSON.stringify([`a ${CARD_QUOTE.link} _blank noopener noreferrer`]), `the quoted text holds ${JSON.stringify(quote.textKids)}, expected one link to ${CARD_QUOTE.link}`);
		const own = await page.locator(`${ROWS}[data-id="${CARD_IDS.full}"] .post-body a`).evaluate((link) => `a ${link.getAttribute('href')} ${link.getAttribute('target')} ${link.getAttribute('rel')} ${link.className}`);
		const theirs = await page.locator(`${ROWS}[data-id="${CARD_IDS.quote}"] .quoted .post-text a`).evaluate((link) => `a ${link.getAttribute('href')} ${link.getAttribute('target')} ${link.getAttribute('rel')} ${link.className}`);
		assert(own.replace(/\S+ /, '').replace(/^\S+ /, '') !== '' && own.split(' ').slice(2).join(' ') === theirs.split(' ').slice(2).join(' '), `the post's link has "${own}" and the quote's "${theirs}": they should open and look alike`);
		assert(quote.made === 0, `${quote.made} elements were made from the quoted text`);
	});

	check('cards: quote: hostile text in a quoted post stays text: no element, no javascript: or data: link, an odd handle and an address that is not on X link nowhere', async ({ page, files }) => {
		await loadCards(page, files);
		const quote = await readQuote(page, CARD_IDS.quoteHostile);
		assert(quote.text === CARD_HOSTILE_TEXT, `the hostile quoted text reads "${quote.text}"`);
		assert(JSON.stringify(quote.textKids) === JSON.stringify(['a https://example.com/ok _blank noopener noreferrer']), `the hostile quoted text holds ${JSON.stringify(quote.textKids)}, expected only the link to https://example.com/ok`);
		assert(quote.made === 0, `${quote.made} elements were made inside the quote`);
		assert(quote.hrefs.length === 1 && quote.hrefs[0] === 'https://example.com/ok', `the quote has links ${JSON.stringify(quote.hrefs)}, expected only https://example.com/ok`);
		assert(quote.name === '<b>Evil</b> Quoter' && quote.nameTag === 'span' && quote.handle === '@x/../evil', `the hostile quote's author reads "${quote.name}" (${quote.nameTag}) "${quote.handle}"`);
		assert(quote.date.tag === 'span' && quote.date.href === null && quote.date.text === 'Feb 3, 2024', `the date of a quote with no address on X is ${JSON.stringify(quote.date)}, expected plain text`);
		const bad = await page.$$eval('#list a', (links) => links.map((link) => link.getAttribute('href')).filter((href) => /^\s*(data|javascript):/i.test(href) || href.includes('evil')));
		assert(bad.length === 0, `links that should not exist: ${bad.join(', ')}`);
	});

	check('cards: quote: a quote with no author, handle or date shows "Quoted post" and its text; a blank or whitespace-only userName shows no @handle (no bare "@") in the header or in the quote', async ({ page, files }) => {
		await loadCards(page, files);
		const bare = await readQuote(page, CARD_IDS.quoteBare);
		assert(bare.name === 'Quoted post' && bare.handle === null && bare.date === null && bare.avatar.text === '?' && bare.text === 'Only words.', `the quote with nobody in it reads ${JSON.stringify({ name: bare.name, handle: bare.handle, date: bare.date, avatar: bare.avatar.text, text: bare.text })}`);
		for (const id of [CARD_IDS.blank, CARD_IDS.blankNoName]) {
			const card = await readCard(page, id);
			const quote = await readQuote(page, id);
			assert(card.handle === null && !card.head.some((part) => part.includes('handle')), `card ${id}: the header shows the handle ${JSON.stringify(card.handle)} (${card.head.join(', ')}), expected none`);
			assert(quote.handle === null && !quote.head.some((part) => part.includes('handle')), `card ${id}: the quote shows the handle ${JSON.stringify(quote.handle)} (${quote.head.join(', ')}), expected none`);
			const bareAt = await page.locator(`${ROWS}[data-id="${id}"] *`).evaluateAll((nodes) => nodes.filter((node) => /^\s*@\s*$/.test(node.textContent)).map((node) => node.className));
			assert(bareAt.length === 0, `card ${id}: a bare "@" is shown in ${bareAt.join(', ')}`);
		}
		const named = await readCard(page, CARD_IDS.blank);
		assert(named.name.text === 'Blank Handler' && (await readQuote(page, CARD_IDS.blank)).name === 'Blank Quoter', `a blank handle with a name reads "${named.name.text}" and "${(await readQuote(page, CARD_IDS.blank)).name}"`);
		const unnamed = await readCard(page, CARD_IDS.blankNoName);
		const unnamedQuote = await readQuote(page, CARD_IDS.blankNoName);
		assert(unnamed.name.text === 'Unknown author' && unnamed.avatar === '?' && unnamedQuote.name === 'Quoted post' && unnamedQuote.avatar.text === '?', `a blank handle and no name read "${unnamed.name.text}" (avatar "${unnamed.avatar}") and "${unnamedQuote.name}" (avatar "${unnamedQuote.avatar.text}"), expected "Unknown author" and "Quoted post" with "?"`);
	});

	check('cards: quote: the quote\'s avatar is level with the first line of its name at 1200, 390 and 320px, whether the date link is on that line, has wrapped below it, or the name is long', async ({ page, files }) => {
		await loadCards(page, files);
		const level = (id) =>
			page.locator(`${ROWS}[data-id="${id}"]`).evaluate((row) => {
				const avatar = row.querySelector('.quoted-head > .avatar').getBoundingClientRect();
				const name = row.querySelector('.quoted-head > .author-name');
				const range = document.createRange();
				range.selectNodeContents(name);
				const first = range.getClientRects()[0]; // the first line of the name, even when the name runs to several
				const date = row.querySelector('.quoted-head > .post-date')?.getBoundingClientRect() ?? null;
				return { avatar: avatar.top + avatar.height / 2, name: first.top + first.height / 2, dateTop: date?.top ?? null, nameTop: name.getBoundingClientRect().top, tall: row.querySelector('.quoted-head').getBoundingClientRect().height };
			});
		const problems = [];
		for (const width of [1200, 390, 320]) {
			await resize(page, width, 900);
			for (const id of [CARD_IDS.quote, CARD_IDS.quoteTiny, CARD_IDS.quoteLong, CARD_IDS.quoteBare, CARD_IDS.quoteHostile, CARD_IDS.blankNoName]) {
				await page.locator(`${ROWS}[data-id="${id}"]`).scrollIntoViewIfNeeded();
				const found = await level(id);
				if (Math.abs(found.avatar - found.name) > 2) problems.push(`${width}px, card ${id}: the avatar's centre is ${found.avatar.toFixed(1)}px, the first line of the name's ${found.name.toFixed(1)}px`);
			}
		}
		await resize(page, 390, 900);
		const tiny = await level(CARD_IDS.quoteTiny);
		assert(tiny.dateTop !== null && Math.abs(tiny.dateTop - tiny.nameTop) < 30, `the short header's date is at ${tiny.dateTop}px and its name at ${tiny.nameTop}px at 390px: this card should have them on one line, or it does not test the date link on the first line`);
		assert(problems.length === 0, problems.join('; '));
	});

	check('cards: repost: a repost shows "Reposted" above the original post, its icon in the avatar column and its words in the text column, and the card is the original author\'s, with the original\'s own quote', async ({ page, files }) => {
		await loadCards(page, files);
		const shape = await page.locator(`${ROWS}[data-id="${CARD_IDS.repost}"]`).evaluate((row) => {
			const label = row.querySelector(':scope > .repost-label');
			const card = row.querySelector(':scope > .card');
			const icon = label?.querySelector('svg');
			const textNode = [...(label?.childNodes ?? [])].find((node) => node.nodeType === Node.TEXT_NODE);
			const range = document.createRange();
			if (textNode) range.selectNodeContents(textNode);
			const avatar = card.querySelector(':scope > .avatar').getBoundingClientRect();
			const main = card.querySelector(':scope > .card-main').getBoundingClientRect();
			const labelBox = label?.getBoundingClientRect();
			return {
				first: row.firstElementChild === label && label?.tagName === 'P',
				next: label?.nextElementSibling === card,
				text: label?.textContent ?? null,
				above: labelBox ? labelBox.bottom <= card.getBoundingClientRect().top + 0.5 : false,
				textLeft: range.getBoundingClientRect().left,
				mainLeft: main.left,
				icon: icon ? { hidden: icon.getAttribute('aria-hidden'), left: icon.getBoundingClientRect().left, right: icon.getBoundingClientRect().right } : null,
				avatar: { left: avatar.left, right: avatar.right },
				name: card.querySelector('.card-head .author-name')?.textContent ?? null,
				handle: card.querySelector('.card-head .handle')?.textContent ?? null,
				date: card.querySelector('.card-head .post-date')?.textContent ?? null,
				body: card.querySelector('.post-body .post-text')?.textContent ?? null,
				quotes: card.querySelectorAll('.quote-slot > .quoted').length,
				labels: document.querySelectorAll('#list .repost-label').length,
			};
		});
		assert(shape.first && shape.next && shape.text === 'Reposted', `the repost label is ${JSON.stringify({ first: shape.first, next: shape.next, text: shape.text })}, expected the first thing in the article, before the card, reading "Reposted"`);
		assert(shape.above, 'the "Reposted" line is not above the card');
		assert(Math.abs(shape.textLeft - shape.mainLeft) <= 1, `the "Reposted" words start ${Math.round(shape.textLeft)}px, the card's text column ${Math.round(shape.mainLeft)}px: they should line up`);
		assert(shape.icon !== null && shape.icon.hidden === 'true' && shape.icon.left >= shape.avatar.left - 0.5 && shape.icon.right <= shape.avatar.right + 0.5, `the repost icon is ${JSON.stringify(shape.icon)} against the avatar column ${JSON.stringify(shape.avatar)}`);
		assert(shape.name === 'Orla Original' && shape.handle === '@orla_o' && shape.date === 'Jul 4, 2023' && shape.body === 'Original words & more.', `the card under the label reads ${JSON.stringify([shape.name, shape.handle, shape.date, shape.body])}, expected the original author's post and not Rita's repost`);
		assert(shape.quotes === 1 && shape.labels === 1, `the original's quote: ${shape.quotes} boxes; ${shape.labels} "Reposted" labels in the list, expected 1 and 1`);
	});

	check('cards: quote: at 320 and 390px, and printed, a quote box stays inside the card\'s text column, and long words and long names wrap inside it', async ({ page, files }) => {
		await loadCards(page, files);
		const ids = [CARD_IDS.quote, CARD_IDS.quoteLong, CARD_IDS.quoteFive, CARD_IDS.quoteDeep];
		const fit = (label) =>
			page.evaluate(
				([what, rows]) => {
					const problems = [];
					for (const id of rows) {
						const row = document.querySelector(`#list .bookmark[data-id="${id}"]`);
						const main = row.querySelector('.card-main').getBoundingClientRect();
						const box = row.querySelector('.quoted').getBoundingClientRect();
						if (box.left < main.left - 0.5 || box.right > main.right + 0.5) problems.push(`${id}: the box is ${Math.round(box.left)}-${Math.round(box.right)}px, the text column ${Math.round(main.left)}-${Math.round(main.right)}px`);
						for (const wide of window.__measure.pastEdges(row.querySelector('.quoted'))) problems.push(`${id}: ${wide} reaches past the page`);
						for (const inside of row.querySelectorAll('.quoted *')) {
							const part = inside.getBoundingClientRect();
							if (part.width > 0 && (part.right > box.right + 0.5 || part.left < box.left - 0.5) && inside.checkVisibility()) problems.push(`${id}: ${window.__measure.describe(inside)} leaves the box`);
						}
					}
					return { what, problems, page: document.documentElement.scrollWidth, width: innerWidth };
				},
				[label, ids],
			);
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
		for (const result of results) assert(result.problems.length === 0 && result.page <= result.width, `${result.what}: the page is ${result.page}px wide for ${result.width}px; ${result.problems.slice(0, 5).join('; ')}`);
	});

	check('cards: quote: Tab reaches the date link inside the quote after "Open on X", with a visible, unclipped focus ring on a desktop and a phone', async ({ page, files }) => {
		await loadCards(page, files);
		for (const width of [1200, 390]) {
			await resize(page, width, 900);
			const row = `${ROWS}[data-id="${CARD_IDS.quote}"]`;
			await page.locator(row).scrollIntoViewIfNeeded();
			await page.evaluate((selector) => document.querySelector(`${selector} a.open-link`).focus(), row);
			await page.keyboard.press('Tab');
			const step = await page.evaluate((selector) => ({ on: document.activeElement === document.querySelector(`${selector} .quoted a.post-date`), ring: window.__measure.ring() }), row);
			assert(step.on, `at ${width}px Tab went to ${step.ring.element}, expected the quote's date link`);
			const { ring } = step;
			assert(ring.style !== 'none' && ring.width >= 2 && ring.contrast >= 3 && ring.opacity === 1 && ring.clippedBy.length === 0, `at ${width}px the ring of the quote's date is ${JSON.stringify(ring)}`);
		}
	});

	check('cards: quote: the box, its words and the repost line take the theme\'s colours (border, primary and secondary text) and keep 4.5:1 in Light, Dim and Lights Out', async ({ page, files }) => {
		await loadCards(page, files);
		const themes = [
			['light', 'dark', { line: 'rgb(239, 243, 244)', ink: 'rgb(15, 20, 25)', muted: 'rgb(83, 100, 113)' }],
			['dim', 'light', { line: 'rgb(56, 68, 77)', ink: 'rgb(247, 249, 249)', muted: 'rgb(139, 152, 165)' }],
			['lights-out', 'light', { line: 'rgb(47, 51, 54)', ink: 'rgb(231, 233, 234)', muted: 'rgb(113, 118, 123)' }],
		];
		const problems = [];
		for (const [theme, system, want] of themes) {
			await page.emulateMedia({ colorScheme: system });
			await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
			const got = await page.evaluate(([quoteId, repostId]) => {
				const m = window.__measure;
				const inQuote = (id, selector) => document.querySelector(`#list .bookmark[data-id="${id}"] ${selector}`);
				const color = (node) => getComputedStyle(node).color;
				const parts = {
					name: inQuote(quoteId, '.quoted .author-name'),
					handle: inQuote(quoteId, '.quoted .handle'),
					date: inQuote(quoteId, '.quoted .post-date'),
					text: inQuote(quoteId, '.quoted .post-text'),
					repost: inQuote(repostId, '.repost-label'),
				};
				const box = inQuote(quoteId, '.quoted');
				return {
					border: getComputedStyle(box).borderTopColor,
					colors: { name: color(parts.name), handle: color(parts.handle), date: color(parts.date), text: color(parts.text), repost: color(parts.repost) },
					ratios: Object.fromEntries(Object.entries(parts).map(([key, node]) => [key, Math.round(m.textContrast(node).ratio * 100) / 100])),
				};
			}, [CARD_IDS.quote, CARD_IDS.repost]);
			if (got.border !== want.line) problems.push(`${theme}: the box's border is ${got.border}, expected ${want.line}`);
			for (const [key, expected] of [['name', want.ink], ['text', want.ink], ['handle', want.muted], ['date', want.muted], ['repost', want.muted]]) if (got.colors[key] !== expected) problems.push(`${theme}: the ${key} is ${got.colors[key]}, expected ${expected}`);
			for (const [key, ratio] of Object.entries(got.ratios)) if (ratio < 4.5) problems.push(`${theme}: the ${key} is ${ratio}:1, needs 4.5:1`);
		}
		assert(problems.length === 0, problems.join('; '));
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
