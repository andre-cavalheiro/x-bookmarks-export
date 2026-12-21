// Checks for photos, avatars and the fallback, against the fake X media server (browser.mjs, { fakeCdn }): X's layouts for one to
// five photos and the size each asks for, the second try at a photo's or an avatar's original address, lazy loading, the badges
// and "Open on X" when media cannot load, the one failure count shared by photos and avatars, hostile addresses, the quoted
// post's media and avatar, the keyboard, the themes and a list of 5,000. Every name here starts with "media:", so
// `node scripts/check-viewer.mjs media:` runs exactly these.
import { MEDIA_IDS, MEDIA_AVATAR, MEDIA_QUOTE_AVATAR, MEDIA_BROKEN, MEDIA_HOSTILE_AVATARS, MEDIA_MANY_COUNT, MEDIA_STREAK_WORDS, MEDIA_STREAK_TOTAL, lazyPhotoMark, mediaExport, SCALE_COUNT } from './fixtures.mjs';
import { assert, logic, number, BATCH } from './expectations.mjs';
import { ROWS, chooseFile, waitForRows, waitForResultLine, resize } from './ui.mjs';
import { installMeasure } from './measure.mjs';
import { installProbe, armLoadTimer, loadTimes, ms } from './timing.mjs';

const MEDIA = mediaExport();
const bookmarkOf = (id) => MEDIA.bookmarks.find((bookmark) => bookmark.id === id);
const FAKE = { fakeCdn: true };
const near = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance;
const photoUrls = (id) => bookmarkOf(id).media.map((entry) => entry.url);
const LARGE_AVATAR = MEDIA_AVATAR.replace('_normal.', '_400x400.');
const LARGE_QUOTE_AVATAR = MEDIA_QUOTE_AVATAR.replace('_normal.', '_400x400.');

async function loadMedia(page, files) {
	await chooseFile(page, files.media);
	await waitForRows(page, MEDIA.bookmarks.length);
}

// Brings a row to the screen and waits until every picture in it has loaded or been given up (an <img> that has failed is
// taken off the page, so what is left has loaded).
async function settle(page, id) {
	const row = page.locator(`${ROWS}[data-id="${id}"]`);
	await row.scrollIntoViewIfNeeded();
	await page.waitForFunction((rowId) => [...document.querySelectorAll(`#list .bookmark[data-id="${rowId}"] img`)].every((image) => image.complete && image.naturalWidth > 0), id, { timeout: 8000 });
}

// What a row shows of its media, read from the page.
const readMedia = (page, id) =>
	page.locator(`${ROWS}[data-id="${id}"]`).evaluate((row) => {
		const main = row.querySelector(':scope > .card > .card-main');
		const slot = main.querySelector(':scope > .media-slot');
		const grid = slot.querySelector(':scope > .media-grid');
		const box = (node) => {
			const rect = node.getBoundingClientRect();
			return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
		};
		const style = grid ? getComputedStyle(grid) : null;
		const badges = main.querySelector(':scope > .badges');
		return {
			slotShown: slot.checkVisibility(),
			slotKids: slot.children.length,
			grid: grid ? { className: grid.className, box: box(grid), radius: style.borderTopLeftRadius, border: style.borderTopWidth, borderStyle: style.borderTopStyle } : null,
			cells: grid ? [...grid.children].map((cell) => ({ className: cell.className, box: box(cell), text: cell.textContent })) : [],
			images: [...slot.querySelectorAll('img')].map((image) => ({
				src: image.src,
				loading: image.getAttribute('loading'),
				decoding: image.getAttribute('decoding'),
				alt: image.getAttribute('alt'),
				referrer: image.referrerPolicy,
				tabIndex: image.tabIndex,
				loaded: image.complete && image.naturalWidth > 0,
				fit: getComputedStyle(image).objectFit,
				box: box(image),
			})),
			badgesShown: badges.checkVisibility(),
			badges: [...badges.querySelectorAll('.badge')].map((badge) => ({ text: badge.textContent, shown: badge.checkVisibility() })),
			open: main.querySelector(':scope > .card-head > a.open-link')?.getAttribute('href') ?? null,
			openShown: main.querySelector(':scope > .card-head > a.open-link')?.checkVisibility() ?? false,
		};
	});

// The pictures on the page that are shown but hold nothing: what a browser draws as a broken image.
const brokenImages = (page) => page.evaluate(() => [...document.querySelectorAll('img')].filter((image) => image.checkVisibility() && image.complete && image.naturalWidth === 0).map((image) => image.src));

// The badges a post shows when its media cannot be shown: today's words, worked out here from the file.
function expectedBadges(bookmark) {
	const words = [];
	for (const [type, one, many] of [['photo', 'photo', 'photos'], ['video', 'video', 'videos'], ['gif', 'GIF', 'GIFs']]) {
		const count = (bookmark.media ?? []).filter((entry) => entry.type === type).length;
		if (count > 0) words.push(`${count} ${count === 1 ? one : many}`);
	}
	const domain = logic.loadExport({ ...MEDIA, bookmarks: [bookmark] }).data.items[0].x.domain;
	if (domain !== null) words.push(domain);
	return words;
}

const servedUrls = (served) => served.map((entry) => entry.url);
const onlyPhotos = (urls) => urls.filter((url) => url.includes('/media/'));

export function mediaChecks(check) {
	check(
		'media: the fake X server answers pbs and abs.twimg.com with a PNG of the size its path names and video.twimg.com with video bytes, fails what a check tells it to, and still aborts every other host',
		async ({ page, served, refused, blocked, cdn }) => {
			cdn.fail = (url) => (url.includes('refuse-404') ? 404 : url.includes('refuse-abort') ? 'abort' : false);
			const result = await page.evaluate(async () => {
				const load = (src) =>
					new Promise((resolve) => {
						const image = new Image();
						image.onload = () => resolve([image.naturalWidth, image.naturalHeight]);
						image.onerror = () => resolve('error');
						image.src = src;
					});
				const video = await fetch('https://video.twimg.com/ext_tw_video/1/v.mp4', { mode: 'no-cors' }).then(() => 'answered', () => 'error');
				return {
					sized: await load('https://pbs.twimg.com/media/w321h123-x.jpg?name=small'),
					plain: await load('https://abs.twimg.com/a.png'),
					missing: await load('https://pbs.twimg.com/media/refuse-404.jpg'),
					aborted: await load('https://pbs.twimg.com/media/refuse-abort.jpg'),
					elsewhere: await load('https://example.com/w100h100.png'),
					video,
				};
			});
			assert(JSON.stringify(result.sized) === '[321,123]' && JSON.stringify(result.plain) === '[600,400]', `the fake pictures are ${JSON.stringify([result.sized, result.plain])}, expected 321x123 and the default 600x400`);
			assert(result.missing === 'error' && result.aborted === 'error' && result.elsewhere === 'error', `refused and other hosts gave ${JSON.stringify([result.missing, result.aborted, result.elsewhere])}`);
			assert(result.video === 'answered' && served.some((entry) => entry.url.startsWith('https://video.twimg.com/')), 'video.twimg.com was not answered');
			assert(JSON.stringify(refused.map((entry) => entry.how)) === JSON.stringify([404, 'abort']), `refused: ${JSON.stringify(refused)}`);
			assert(blocked.length === 1 && blocked[0].url === 'https://example.com/w100h100.png', `blocked: ${JSON.stringify(blocked)}`);
			blocked.length = 0; // asked on purpose here; with the fake server on, any other host fails the check
		},
		FAKE,
	);

	check('media: one photo keeps its own shape at the full column width (a very tall one capped at 510px), rounded 16px with a 1px border, and is asked for at name=medium', async ({ page, files, served }) => {
		await loadMedia(page, files);
		for (const id of [MEDIA_IDS.one, MEDIA_IDS.tall]) await settle(page, id);
		const wide = await readMedia(page, MEDIA_IDS.one);
		const tall = await readMedia(page, MEDIA_IDS.tall);
		const column = await page.locator(`${ROWS}[data-id="${MEDIA_IDS.one}"] .card-main`).evaluate((main) => main.getBoundingClientRect().width);
		for (const [label, media] of [['wide', wide], ['tall', tall]]) {
			assert(media.grid !== null && media.grid.className === 'media-grid layout-one' && media.cells.length === 1, `the ${label} photo's media: ${JSON.stringify(media.grid)}`);
			assert(media.grid.radius === '16px' && media.grid.border === '1px' && media.grid.borderStyle === 'solid', `the ${label} photo's frame: radius ${media.grid.radius}, border ${media.grid.border} ${media.grid.borderStyle}`);
			assert(near(media.grid.box.width, column), `the ${label} photo is ${media.grid.box.width}px wide in a ${column}px column`);
			assert(media.images.length === 1 && media.images[0].loaded && media.images[0].fit === 'cover', `the ${label} photo: ${JSON.stringify(media.images)}`);
		}
		assert(near(wide.cells[0].box.width / wide.cells[0].box.height, 2, 0.02), `the 1200x600 photo is shown ${wide.cells[0].box.width}x${wide.cells[0].box.height}, not 2:1`);
		assert(tall.grid.box.height <= 510.5 && tall.grid.box.height >= 500, `the 600x1800 photo's frame is ${tall.grid.box.height}px high, expected 510px with its border`);
		for (const id of [MEDIA_IDS.one, MEDIA_IDS.tall]) {
			const want = logic.sizedPhotoUrl(photoUrls(id)[0], 'medium');
			assert(want.includes('name=medium') && servedUrls(served).includes(want), `the single photo of ${id} was not asked for at ${want}: ${JSON.stringify(onlyPhotos(servedUrls(served)))}`);
		}
	}, FAKE);

	check('media: two photos are equal halves of a 16:9 frame; three are one tall on the left and two stacked on the right at half its height; four are four equal boxes; grids ask for name=small', async ({ page, files, served }) => {
		await loadMedia(page, files);
		const problems = [];
		for (const [id, layout] of [[MEDIA_IDS.two, 'two'], [MEDIA_IDS.three, 'three'], [MEDIA_IDS.four, 'four']]) {
			await settle(page, id);
			const media = await readMedia(page, id);
			const cells = media.cells.map((cell) => cell.box);
			if (media.grid?.className !== `media-grid layout-${layout}`) problems.push(`${id}: grid ${media.grid?.className}`);
			if (!near(media.grid.box.width / media.grid.box.height, 16 / 9, 0.03)) problems.push(`${id}: the frame is ${media.grid.box.width}x${media.grid.box.height}, not 16:9`);
			if (media.images.length !== cells.length || !media.images.every((image) => image.loaded && image.fit === 'cover')) problems.push(`${id}: images ${JSON.stringify(media.images.map((image) => [image.loaded, image.fit]))}`);
			if (layout === 'two') {
				if (!(near(cells[0].width, cells[1].width) && near(cells[0].height, cells[1].height) && near(cells[0].top, cells[1].top) && cells[1].left > cells[0].left + cells[0].width - 1)) problems.push(`two: boxes ${JSON.stringify(cells)}`);
				if (!near(cells[0].height, media.grid.box.height - 2, 1)) problems.push(`two: the halves are ${cells[0].height}px high in a ${media.grid.box.height}px frame`);
			}
			if (layout === 'three') {
				const [left, top, bottom] = cells;
				if (!(near(left.height, 2 * top.height + 2, 3) && near(top.height, bottom.height) && near(top.left, bottom.left) && top.left > left.left + left.width - 1 && bottom.top > top.top + top.height - 1)) problems.push(`three: boxes ${JSON.stringify(cells)}`);
			}
			if (layout === 'four') {
				const same = cells.every((cell) => near(cell.width, cells[0].width) && near(cell.height, cells[0].height));
				const square = near(cells[0].top, cells[1].top) && near(cells[2].top, cells[3].top) && near(cells[0].left, cells[2].left) && near(cells[1].left, cells[3].left) && cells[2].top > cells[0].top;
				if (!same || !square) problems.push(`four: boxes ${JSON.stringify(cells)}`);
			}
			for (const url of photoUrls(id)) {
				const want = logic.sizedPhotoUrl(url, 'small');
				if (!servedUrls(served).includes(want)) problems.push(`${id}: ${want} was not asked for`);
				if (servedUrls(served).includes(url)) problems.push(`${id}: the original ${url} was asked for though the small one loaded`);
			}
		}
		assert(problems.length === 0, problems.join('; '));
	}, FAKE);

	check('media: more than four photos continue in rows of two equal boxes, an odd last one taking its whole row', async ({ page, files }) => {
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.five);
		const media = await readMedia(page, MEDIA_IDS.five);
		const cells = media.cells.map((cell) => cell.box);
		assert(media.grid.className === 'media-grid layout-rows' && cells.length === 5 && media.images.every((image) => image.loaded), `five photos: ${JSON.stringify(media.grid)} with ${cells.length} cells`);
		const rows = [...new Set(cells.map((cell) => Math.round(cell.top)))];
		assert(rows.length === 3, `five photos sit in ${rows.length} rows, expected 3 (two, two, one)`);
		const pairs = cells.slice(0, 4);
		assert(pairs.every((cell) => near(cell.width, cells[0].width) && near(cell.height, cells[0].height)), `the boxes differ: ${JSON.stringify(cells)}`);
		assert(near(cells[0].top, cells[1].top) && near(cells[2].top, cells[3].top) && near(cells[4].left, cells[0].left) && cells[2].top > cells[0].top && cells[4].top > cells[2].top, `not rows of two: ${JSON.stringify(cells)}`);
		// The odd one out takes its whole row at the same height, so the frame has no empty corner.
		assert(near(cells[4].height, cells[0].height, 1.5) && near(cells[4].left + cells[4].width, cells[1].left + cells[1].width), `the fifth box is ${JSON.stringify(cells[4])}, expected the whole last row at the others' height`);
		assert(cells[0].width < media.grid.box.width / 2, `a box is ${cells[0].width}px in a ${media.grid.box.width}px frame, not half`);
	}, FAKE);

	check('media: a refused sized photo is asked for once more at its original address, then gives way to a placeholder or the badges; nothing is asked a third time', async ({ page, files, served, refused, cdn }) => {
		cdn.fail = (url) => (url.startsWith(MEDIA_BROKEN) || (url.includes('-single.') && url.includes('name=')) ? 404 : false);
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.one);
		const single = photoUrls(MEDIA_IDS.one)[0];
		const asked = [...servedUrls(served), ...refused.map((entry) => entry.url)];
		assert(refused.some((entry) => entry.url === logic.sizedPhotoUrl(single, 'medium')) && servedUrls(served).includes(single), `the single photo: refused ${JSON.stringify(refused.map((entry) => entry.url))}, served ${JSON.stringify(onlyPhotos(servedUrls(served)))}`);
		const one = await readMedia(page, MEDIA_IDS.one);
		assert(one.images.length === 1 && one.images[0].loaded && one.images[0].src === single, `the single photo after its retry: ${JSON.stringify(one.images)}`);
		await settle(page, MEDIA_IDS.brokenFour);
		const brokenAsks = [...servedUrls(served), ...refused.map((entry) => entry.url)].filter((url) => url.startsWith(MEDIA_BROKEN));
		assert(JSON.stringify(brokenAsks) === JSON.stringify([logic.sizedPhotoUrl(MEDIA_BROKEN, 'small'), MEDIA_BROKEN]), `the broken photo was asked for as ${JSON.stringify(brokenAsks)}, expected the small one and then the original, once each`);
		await page.waitForTimeout(300);
		const again = [...servedUrls(served), ...refused.map((entry) => entry.url)].filter((url) => url.startsWith(MEDIA_BROKEN));
		assert(again.length === 2 && asked.length > 0, `the broken photo was asked for ${again.length} times`);
	}, FAKE);

	check('media: one failing photo in a grid of four is replaced in its own cell by a placeholder; the grid keeps its four equal boxes and shows no broken image', async ({ page, files, cdn }) => {
		cdn.fail = (url) => (url.startsWith(MEDIA_BROKEN) ? 404 : false);
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.brokenFour);
		const media = await readMedia(page, MEDIA_IDS.brokenFour);
		const cells = media.cells.map((cell) => cell.box);
		assert(media.grid?.className === 'media-grid layout-four' && cells.length === 4, `the grid: ${JSON.stringify(media.grid)}, ${cells.length} cells`);
		assert(cells.every((cell) => near(cell.width, cells[0].width) && near(cell.height, cells[0].height) && cell.height > 50), `the boxes collapsed or differ: ${JSON.stringify(cells)}`);
		assert(media.cells[2].className.includes('media-placeholder') && media.cells[2].text === 'Photo unavailable', `the third cell is ${JSON.stringify(media.cells[2])}`);
		assert(media.images.length === 3 && media.images.every((image) => image.loaded), `the other photos: ${JSON.stringify(media.images)}`);
		assert(!media.badgesShown, 'the badges show though three photos are shown');
		assert((await brokenImages(page)).length === 0, 'a broken image is shown');
	}, FAKE);

	check('media: photos load lazily and asynchronously with an empty alt and no referrer, take no keyboard focus, and the card\'s Tab order stays name, date, "Open on X"', async ({ page, files }) => {
		await loadMedia(page, files);
		await installMeasure(page);
		await settle(page, MEDIA_IDS.four);
		const media = await readMedia(page, MEDIA_IDS.four);
		assert(media.images.length === 4 && media.images.every((image) => image.loading === 'lazy' && image.decoding === 'async' && image.alt === '' && image.referrer === 'no-referrer' && image.tabIndex === -1), `the photos: ${JSON.stringify(media.images)}`);
		const stops = await page.locator(`${ROWS}[data-id="${MEDIA_IDS.four}"]`).evaluate((row) => window.__measure.tabStops(row).map((node) => `${node.tagName.toLowerCase()}.${node.className}`));
		assert(JSON.stringify(stops) === JSON.stringify(['a.author-name', 'a.post-date', 'a.open-link']), `the card's tab stops are ${JSON.stringify(stops)}`);
		const all = await page.evaluate(() => [...document.querySelectorAll('#list img')].map((image) => [image.getAttribute('alt'), image.referrerPolicy, image.getAttribute('loading')]));
		assert(all.length > 0 && all.every(([alt, referrer, loading]) => alt === '' && referrer === 'no-referrer' && loading === 'lazy'), `every picture: ${JSON.stringify(all)}`);
	}, FAKE);

	check('media: an avatar is asked for at _400x400 first, then at its original address, then shows initials; the quoted post\'s 20px avatar follows the same rules', async ({ page, files, served, refused, cdn }) => {
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.quote);
		const loaded = await page.locator(`${ROWS}[data-id="${MEDIA_IDS.quote}"]`).evaluate((row) => ({
			card: row.querySelector(':scope > .card > .avatar img')?.src ?? null,
			quote: row.querySelector('.quoted-head > .avatar img')?.src ?? null,
			attrs: [...row.querySelectorAll('.avatar img')].map((image) => [image.alt, image.referrerPolicy, image.getAttribute('loading'), image.getAttribute('decoding')]),
		}));
		assert(loaded.card === LARGE_AVATAR && loaded.quote === LARGE_QUOTE_AVATAR, `the avatars loaded ${JSON.stringify(loaded)}, expected the _400x400 ones`);
		assert(loaded.attrs.every((attrs) => JSON.stringify(attrs) === JSON.stringify(['', 'no-referrer', 'lazy', 'async'])), `the avatar pictures: ${JSON.stringify(loaded.attrs)}`);
		assert(!servedUrls(served).includes(MEDIA_AVATAR) && !servedUrls(served).includes(MEDIA_QUOTE_AVATAR), 'an original avatar was asked for though the large one loaded');

		// The large ones refused: the originals load.
		cdn.fail = (url) => (url.includes('_400x400') ? 404 : false);
		await page.reload();
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.quote);
		const second = await page.locator(`${ROWS}[data-id="${MEDIA_IDS.quote}"]`).evaluate((row) => [row.querySelector(':scope > .card > .avatar img')?.src ?? null, row.querySelector('.quoted-head > .avatar img')?.src ?? null]);
		assert(JSON.stringify(second) === JSON.stringify([MEDIA_AVATAR, MEDIA_QUOTE_AVATAR]), `with the large avatars refused the page shows ${JSON.stringify(second)}`);
		assert(refused.some((entry) => entry.url === LARGE_QUOTE_AVATAR) && servedUrls(served).includes(MEDIA_QUOTE_AVATAR), 'the quote avatar did not try large, then original');

		// The quote's avatar refused at both addresses: its initials, after one try at each (only this one fails, so the page goes on
		// making pictures; the card's avatar, which loads, shows the chain ends in a picture when one is there).
		cdn.fail = (url) => (url.includes('/profile_images/2/') ? 404 : false);
		served.length = 0;
		refused.length = 0;
		await page.reload();
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.quote);
		const third = await page.locator(`${ROWS}[data-id="${MEDIA_IDS.quote}"]`).evaluate((row) => [...row.querySelectorAll('.avatar')].map((avatar) => [avatar.textContent, avatar.querySelectorAll('img').length]));
		assert(JSON.stringify(third) === JSON.stringify([['MA', 1], ['QA', 0]]), `with the quote's avatar refused the avatars are ${JSON.stringify(third)}, expected the card's picture and the quote's initials`);
		const quoteAsks = refused.map((entry) => entry.url).filter((url) => url.includes('/profile_images/2/'));
		assert(JSON.stringify(quoteAsks) === JSON.stringify([LARGE_QUOTE_AVATAR, MEDIA_QUOTE_AVATAR]), `the quote's avatar was asked for as ${JSON.stringify(quoteAsks)}`);
	}, FAKE);

	check('media: avatars on http:, a lookalike host, javascript: or another host make no request and show initials, in the card and in the quote', async ({ page, files, served, refused, blocked }) => {
		await loadMedia(page, files);
		for (const id of [MEDIA_IDS.avatarHostile, 'mda2', 'mda3']) await settle(page, id);
		await page.waitForTimeout(300);
		const asked = [...servedUrls(served), ...refused.map((entry) => entry.url), ...blocked.map((entry) => entry.url)];
		const hostile = asked.filter((url) => MEDIA_HOSTILE_AVATARS.some((bad) => url.startsWith(bad.split('_normal')[0])) || url.includes('evil'));
		assert(hostile.length === 0, `hostile avatar addresses were asked: ${hostile.join(', ')}`);
		const avatars = await page.evaluate(() => ['mda', 'mda2', 'mda3'].flatMap((id) => [...document.querySelectorAll(`#list .bookmark[data-id="${id}"] .avatar`)].map((avatar) => [avatar.textContent, avatar.querySelectorAll('img').length])));
		assert(JSON.stringify(avatars) === JSON.stringify([['HO', 0], ['HT', 0], ['HT', 0], ['HF', 0]]), `the hostile authors' avatars are ${JSON.stringify(avatars)}`);
	}, FAKE);

	check('media: with X\'s media server unreachable, the media area gives way to today\'s badges and the card\'s "Open on X", with no broken image and no collapsed card', async ({ page, files, cdn }) => {
		cdn.fail = () => 'abort';
		await loadMedia(page, files);
		const problems = [];
		for (const id of [MEDIA_IDS.one, MEDIA_IDS.two, MEDIA_IDS.three, MEDIA_IDS.four, MEDIA_IDS.five, MEDIA_IDS.brokenFour]) {
			await page.locator(`${ROWS}[data-id="${id}"]`).scrollIntoViewIfNeeded();
			await page.waitForFunction((rowId) => !document.querySelector(`#list .bookmark[data-id="${rowId}"] .media-slot`).checkVisibility(), id, { timeout: 8000 }).catch(() => {});
			const media = await readMedia(page, id);
			const want = expectedBadges(bookmarkOf(id));
			if (media.slotShown || media.slotKids !== 0) problems.push(`${id}: the media area is still there`);
			if (!media.badgesShown || JSON.stringify(media.badges.map((badge) => badge.text)) !== JSON.stringify(want) || !media.badges.every((badge) => badge.shown)) problems.push(`${id}: badges ${JSON.stringify(media.badges)} (shown ${media.badgesShown}), expected ${JSON.stringify(want)}`);
			if (media.open !== logic.openOnXUrl([bookmarkOf(id).url], id) || !media.openShown) problems.push(`${id}: "Open on X" is ${media.open} (shown ${media.openShown})`);
			const height = await page.locator(`${ROWS}[data-id="${id}"]`).evaluate((row) => row.getBoundingClientRect().height);
			if (height < 60) problems.push(`${id}: the card is ${height}px high`);
		}
		const mixed = await readMedia(page, MEDIA_IDS.mixed);
		if (!mixed.slotShown || mixed.cells.length !== 3 || !mixed.cells[0].className.includes('media-placeholder')) problems.push(`the post with a video kept ${JSON.stringify(mixed.cells)}`);
		const broken = await brokenImages(page);
		if (broken.length > 0) problems.push(`broken images: ${broken.join(', ')}`);
		assert(problems.length === 0, problems.join('; '));
	}, FAKE);

	check('media: after 5 failures in a row (each photo counted once, after its second try) no more media elements are made; a success before the fifth starts the count again', async ({ page, files, cdn }) => {
		cdn.fail = (url) => (url.includes('failword') ? 404 : false);
		await chooseFile(page, files.mediaStreak);
		await waitForRows(page, MEDIA_STREAK_TOTAL);
		const show = async (word) => {
			await page.fill('#search', word);
			await waitForResultLine(page, 1, MEDIA_STREAK_TOTAL);
			await page.waitForFunction((wanted) => document.querySelectorAll('#list .bookmark').length === 1 && document.querySelector('#list .bookmark .post-text').textContent === `Post ${wanted}`, word, { timeout: 5000 });
			await page.waitForFunction(() => [...document.querySelectorAll('#list img')].every((image) => image.complete && image.naturalWidth > 0), null, { timeout: 8000 });
			return readMedia(page, (await page.locator(ROWS).first().getAttribute('data-id')));
		};
		const { fail, okay } = MEDIA_STREAK_WORDS;
		const steps = [];
		for (const word of [...fail.slice(0, 4), okay[0], ...fail.slice(4, 8)]) steps.push([word, await show(word)]);
		const second = await show(okay[1]); // eight failures, but never five in a row: still trying
		assert(second.images.length === 1 && second.images[0].loaded, `after 4 failures, a success and 4 more failures, the next photo was ${JSON.stringify(second.images)} (badges shown ${second.badgesShown})`);
		for (const [word, media] of steps) {
			const failed = word.startsWith('failword');
			if (failed) assert(!media.slotShown && media.badgesShown && JSON.stringify(media.badges.map((badge) => badge.text)) === '["1 photo"]', `"${word}": ${JSON.stringify(media)}`);
			else assert(media.images.length === 1 && media.images[0].loaded, `"${word}" did not load: ${JSON.stringify(media.images)}`);
		}
		// The success above started the count again: five failures from here, the last photo's own and four shown again.
		for (const word of [fail[8], ...fail.slice(0, 4)]) await show(word);
		const before = await page.evaluate(() => window.__imgAdded);
		const after5 = await show(okay[2]);
		const made = (await page.evaluate(() => window.__imgAdded)) - before;
		assert(made === 0 && after5.images.length === 0 && after5.cells.length === 0, `${made} pictures were made after five failures in a row: ${JSON.stringify(after5)}`);
		assert(!after5.slotShown && after5.badgesShown && JSON.stringify(after5.badges.map((badge) => badge.text)) === '["1 photo"]', `after five failures the post shows ${JSON.stringify(after5)}, expected its badge`);
	}, FAKE);

	check('media: media on evil.example, a lookalike host or http:// make no request and the post shows its badges', async ({ page, files, served, refused, blocked }) => {
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.hostile);
		await page.waitForTimeout(300);
		const asked = [...servedUrls(served), ...refused.map((entry) => entry.url), ...blocked.map((entry) => entry.url)];
		const bad = asked.filter((url) => url.includes('evil') || url.startsWith('http:') || url.includes('-plain.'));
		assert(bad.length === 0, `hostile media addresses were asked: ${bad.join(', ')}`);
		const media = await readMedia(page, MEDIA_IDS.hostile);
		const want = expectedBadges(bookmarkOf(MEDIA_IDS.hostile));
		assert(!media.slotShown && media.slotKids === 0 && media.badgesShown && JSON.stringify(media.badges.map((badge) => badge.text)) === JSON.stringify(want), `the hostile post shows ${JSON.stringify(media)}, expected the badges ${JSON.stringify(want)}`);
	}, FAKE);

	check('media: a quoted post\'s photo shows inside the quote box in a smaller frame (radius 12px at most), one grid level, asked for at name=medium', async ({ page, files, served }) => {
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.quote);
		const quote = await page.locator(`${ROWS}[data-id="${MEDIA_IDS.quote}"]`).evaluate((row) => {
			const box = row.querySelector('.quote-slot > .quoted');
			const grids = [...row.querySelectorAll('.media-grid')];
			const grid = box.querySelector(':scope > .media-grid');
			const boxRect = box.getBoundingClientRect();
			const gridRect = grid?.getBoundingClientRect();
			return {
				grids: grids.length,
				inQuote: grid !== null && grid.parentElement === box,
				radius: grid ? parseFloat(getComputedStyle(grid).borderTopLeftRadius) : null,
				border: grid ? getComputedStyle(grid).borderTopWidth : null,
				inside: grid ? gridRect.left >= boxRect.left && gridRect.right <= boxRect.right && gridRect.bottom <= boxRect.bottom : false,
				images: grid ? [...grid.querySelectorAll('img')].map((image) => [image.src, image.complete && image.naturalWidth > 0, image.getAttribute('loading'), image.referrerPolicy, image.alt]) : [],
				postSlot: row.querySelector('.card-main > .media-slot').children.length,
				badgesShown: row.querySelector('.card-main > .badges').checkVisibility(),
			};
		});
		const url = bookmarkOf(MEDIA_IDS.quote).quoted.media[0].url;
		assert(quote.grids === 1 && quote.inQuote && quote.inside && quote.postSlot === 0, `the quote's media: ${JSON.stringify(quote)}`);
		assert(quote.radius !== null && quote.radius > 0 && quote.radius <= 12 && quote.border === '1px', `the quote's frame has radius ${quote.radius}px and border ${quote.border}`);
		assert(quote.images.length === 1 && quote.images[0][0] === logic.sizedPhotoUrl(url, 'medium') && quote.images[0][1] && quote.images[0][2] === 'lazy' && quote.images[0][3] === 'no-referrer' && quote.images[0][4] === '', `the quote's photo: ${JSON.stringify(quote.images)}`);
		assert(servedUrls(served).includes(logic.sizedPhotoUrl(url, 'medium')), 'the quoted photo was not asked for at name=medium');
	}, FAKE);

	check('media: a post with a link and no media shows its domain chip; a post whose photos are shown hides its badges', async ({ page, files }) => {
		await loadMedia(page, files);
		const link = await readMedia(page, MEDIA_IDS.link);
		assert(link.badgesShown && JSON.stringify(link.badges) === JSON.stringify([{ text: 'example.org', shown: true }]) && !link.slotShown, `the post with a link: ${JSON.stringify(link)}`);
		await settle(page, MEDIA_IDS.two);
		const two = await readMedia(page, MEDIA_IDS.two);
		assert(!two.badgesShown && two.slotShown, `the post with two photos shown also shows its badges ${JSON.stringify(two.badges)}`);
	}, FAKE);

	check('media: a video and a GIF are labelled placeholder tiles in the grid beside a photo, asking for nothing', async ({ page, files, served }) => {
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.mixed);
		const media = await readMedia(page, MEDIA_IDS.mixed);
		const cells = media.cells.map((cell) => cell.box);
		assert(media.grid?.className === 'media-grid layout-three' && media.images.length === 1 && media.images[0].loaded, `the mixed post: ${JSON.stringify(media.grid)} ${JSON.stringify(media.images)}`);
		assert(media.cells[1].className.includes('media-placeholder') && media.cells[1].text === 'Video' && media.cells[2].className.includes('media-placeholder') && media.cells[2].text === 'GIF', `the tiles: ${JSON.stringify(media.cells)}`);
		assert(near(cells[1].height, cells[2].height) && cells[1].height > 50, `the tiles' boxes: ${JSON.stringify(cells)}`);
		assert(!servedUrls(served).some((url) => url.includes('video.twimg.com') || url.includes('-poster.')), 'a video or its poster was asked for');
		assert(!media.badgesShown, 'the badges show while the media is shown');
	}, FAKE);

	check('media: the minimal bookmark (no author, avatar or media) renders with no error, no picture and no media area', async ({ page, files }) => {
		await loadMedia(page, files); // a page or console error fails the check
		const minimal = await readMedia(page, MEDIA_IDS.minimal);
		assert(!minimal.slotShown && minimal.slotKids === 0 && !minimal.badgesShown && minimal.badges.length === 0, `the minimal bookmark: ${JSON.stringify(minimal)}`);
		const pictures = await page.locator(`${ROWS}[data-id="${MEDIA_IDS.minimal}"] img`).count();
		assert(pictures === 0, `${pictures} pictures in the minimal bookmark`);
	}, FAKE);

	check('media: photos far below the screen are not asked for until the list is scrolled near them', async ({ page, files, served }) => {
		await chooseFile(page, files.mediaMany);
		await waitForRows(page, MEDIA_MANY_COUNT);
		await page.waitForTimeout(800);
		const asked = () => onlyPhotos(servedUrls(served));
		const rowOf = (url) => Number(/-lazy-(\d+)\./.exec(url)[1]);
		const first = asked().map(rowOf);
		assert(first.includes(0), `the first row's photo was not asked for: ${JSON.stringify(first)}`);
		assert(Math.max(...first) < 30, `photos as far down as row ${Math.max(...first)} were asked for before any scrolling (${first.length} asked)`);
		const far = MEDIA_MANY_COUNT - 5;
		await page.locator(`${ROWS}[data-id="mm${far}"]`).scrollIntoViewIfNeeded();
		await page.waitForFunction((mark) => [...document.querySelectorAll('#list img')].some((image) => image.src.includes(mark) && image.complete && image.naturalWidth > 0), lazyPhotoMark(far), { timeout: 8000 });
		assert(asked().some((url) => url.includes(lazyPhotoMark(far))), `row ${far}'s photo was not asked for after scrolling to it`);
		const skipped = [...Array(MEDIA_MANY_COUNT).keys()].filter((i) => !asked().some((url) => url.includes(lazyPhotoMark(i))));
		assert(skipped.length > 0, 'scrolling straight to the end asked for every photo on the way');
	}, FAKE);

	check('media: a single photo holds a 16:9 box before it loads, and photos loading above the screen while scrolling do not move what is on it', async ({ page, files, cdn }) => {
		let release;
		const hold = new Promise((resolve) => (release = resolve));
		cdn.fail = () => false;
		await page.route('https://pbs.twimg.com/**', async (route) => {
			await hold; // nothing loads until the boxes are measured
			await route.fallback();
		});
		await chooseFile(page, files.mediaMany);
		await waitForRows(page, MEDIA_MANY_COUNT);
		const before = await page.locator(`${ROWS}[data-id="mm0"] .media-item`).evaluate((cell) => cell.getBoundingClientRect());
		assert(near(before.width / before.height, 16 / 9, 0.02), `the photo's box before it loads is ${before.width}x${before.height}, not 16:9`);
		// Scroll to row 40 with nothing loaded, then let every photo load: the row at the top of the screen must stay where it is.
		await page.locator(`${ROWS}[data-id="mm40"]`).evaluate((row) => row.scrollIntoView({ block: 'start' }));
		await page.waitForTimeout(200);
		const top = () => page.locator(`${ROWS}[data-id="mm40"]`).evaluate((row) => row.getBoundingClientRect().top);
		const startTop = await top();
		release();
		await page.waitForFunction(() => {
			const images = [...document.querySelectorAll('#list .bookmark[data-id^="mm3"] img, #list .bookmark[data-id^="mm4"] img')];
			const near = images.filter((image) => image.getBoundingClientRect().bottom > -1500 && image.getBoundingClientRect().top < innerHeight);
			return near.length > 0 && near.every((image) => image.complete && image.naturalWidth > 0);
		}, null, { timeout: 8000 });
		await page.waitForTimeout(300);
		const endTop = await top();
		assert(near(startTop, endTop, 2), `row 40 moved from ${startTop}px to ${endTop}px when the photos loaded`);
	}, FAKE);

	check('media: in Light, Dim and Lights Out, at 1200 and 390px, every picture shown has loaded (no broken image) and the media fit the card', async ({ page, files, cdn }) => {
		cdn.fail = (url) => (url.startsWith(MEDIA_BROKEN) ? 404 : false);
		await loadMedia(page, files);
		await installMeasure(page);
		const problems = [];
		for (const theme of ['light', 'dim', 'lights-out']) {
			await page.selectOption('#theme', theme);
			for (const width of [1200, 390]) {
				await resize(page, width);
				for (const id of [MEDIA_IDS.one, MEDIA_IDS.four, MEDIA_IDS.brokenFour, MEDIA_IDS.quote, MEDIA_IDS.mixed]) await settle(page, id);
				const broken = await brokenImages(page);
				if (broken.length > 0) problems.push(`${theme} at ${width}px: broken ${broken.join(', ')}`);
				const wide = await page.evaluate(() => window.__measure.pastEdges(document.getElementById('list')));
				if (wide.length > 0) problems.push(`${theme} at ${width}px: past the edges ${wide.slice(0, 4).join('; ')}`);
			}
		}
		assert(problems.length === 0, problems.join('; '));
	}, FAKE);

	check('media: a file of 5,000 bookmarks with photos shows its first rows within 5 seconds and asks only for photos near the screen', async ({ page, files, served, note }) => {
		const line = `${number(SCALE_COUNT)} of ${number(SCALE_COUNT)} bookmarks`;
		await installProbe(page);
		await armLoadTimer(page, line);
		await chooseFile(page, files.scale);
		const times = await loadTimes(page);
		await page.waitForTimeout(1000);
		const photos = onlyPhotos(servedUrls(served));
		const made = await page.evaluate(() => document.querySelectorAll('#list .media-item img').length);
		note(`first rows ${ms(times.rows)}, rows painted ${ms(times.painted)}; ${made} photo elements in the first ${BATCH} rows, ${photos.length} asked for`);
		assert(times.painted < 5000, `the first rows were painted ${Math.round(times.painted)} ms after the file was chosen`);
		assert(made > 0 && photos.length > 0 && photos.length < made, `${photos.length} of ${made} photos in the first batch were asked for: the ones far below the screen should wait`);
	}, FAKE);
}
