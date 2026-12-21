// Checks for photos, videos, GIFs, avatars and the fallback, against the fake X media server (browser.mjs, { fakeCdn }): X's layouts
// for one to five photos and the size each asks for, the second try at a photo's or an avatar's original address, lazy loading,
// the badges and "Open on X" when media cannot load, the one failure count shared by photos, videos, GIFs and avatars, hostile
// addresses, the quoted post's media and avatar, the keyboard, the themes and a list of 5,000; and the <video> of a video and of a
// GIF: what it asks for and when, the poster, the one video playing at a time, a GIF playing only while on screen. Headless
// Chromium has no H.264, so there play() and pause() are stand-ins that record their element (window.__playback, browser.mjs);
// the checks that need a real play() put the real one back. Every name here starts with "media:", so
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

// ---- video and GIF fixtures ---------------------------------------------------------------------------------------
// Built here and given to the page as a chosen file's bytes. A video's poster is "w<W>h<H>-poster-<name>" on pbs.twimg.com (the
// fake server draws it at that size), its file "clip-<name>" on video.twimg.com; a GIF's file is "gif-<name>". Names with "fail"
// in them are the ones a check makes the fake server refuse.
const VIDEO_AUTHOR = { userName: 'video_author', fullName: 'Video Author' }; // no avatar: only media feed the failure count
const clipUrl = (name) => `https://video.twimg.com/ext_tw_video/9/pu/vid/clip-${name}.mp4`;
const gifUrl = (name) => `https://video.twimg.com/tweet_video/gif-${name}.mp4`;
const posterUrl = (name, width = 1280, height = 720) => `https://pbs.twimg.com/ext_tw_video_thumb/9/pu/img/w${width}h${height}-poster-${name}.jpg`;
const aVideo = (name, poster = posterUrl(name)) => ({ id: `video-${name}`, type: 'video', url: clipUrl(name), thumbnailUrl: poster });
const aGif = (name) => ({ id: `gif-${name}`, type: 'gif', url: gifUrl(name) });
const aPhoto = (name) => ({ id: `still-${name}`, type: 'photo', url: `https://pbs.twimg.com/media/w1200h675-${name}.jpg` });
const videoPost = (id, position, fullText, more = {}) => ({ id, position, fullText, tweetBy: VIDEO_AUTHOR, createdAt: '2024-03-05T10:00:00.000Z', url: `https://x.com/video_author/status/1800000000${String(position).padStart(7, '0')}`, ...more });
const exportOf = (bookmarks) => ({ schemaVersion: 1, complete: true, exportedAt: '2026-12-20T09:30:00.000Z', folders: [], bookmarks });

const V = { single: 'vs', tall: 'vt', none: 'vn', gif: 'vg', two: 'v2', four: 'v4', quote: 'vq', hostile: 'vh', badPoster: 'vp', badPosterHttp: 'vp2', minimal: 'vm', failing: 'vx', failingTwo: 'vx2', failingGif: 'vxg', failingGifTwo: 'vxg2', other: 'vy' };
const POSTER_SINGLE = posterUrl('single', 800, 600);
const POSTER_TALL = posterUrl('tall', 600, 1200);
const POSTER_QUOTED = posterUrl('quoted', 640, 360);
function videosExport() {
	const quoted = { id: '1800000000000099001', fullText: 'The quoted post with its video.', createdAt: '2024-02-01T10:00:00.000Z', tweetBy: { userName: 'quoted_video', fullName: 'Quoted Video' }, media: [aVideo('quoted', POSTER_QUOTED)] };
	const posts = [
		[V.single, 'A video with a poster.', { media: [aVideo('single', POSTER_SINGLE)] }],
		[V.tall, 'A tall video.', { media: [aVideo('tall', POSTER_TALL)] }],
		[V.none, 'A video without a poster.', { media: [{ id: 'video-none', type: 'video', url: clipUrl('none') }] }],
		[V.gif, 'A GIF.', { media: [aGif('single')] }],
		[V.two, 'A photo and a video.', { media: [aPhoto('two'), aVideo('two')] }],
		[V.four, 'A video, a GIF and two photos.', { media: [aVideo('four'), aGif('four'), aPhoto('four-a'), aPhoto('four-b')] }],
		[V.quote, 'Quoting a post with a video.', { quoted }],
		[
			V.hostile,
			'Videos and GIFs on hostile addresses.',
			{
				media: [
					{ id: 'h1', type: 'video', url: 'https://twimg.com.evil.example/hostile.mp4', thumbnailUrl: posterUrl('hostile-one') },
					{ id: 'h2', type: 'video', url: 'http://video.twimg.com/hostile-plain.mp4', thumbnailUrl: posterUrl('hostile-two') },
					{ id: 'h3', type: 'gif', url: 'javascript:alert(1)' },
					{ id: 'h4', type: 'gif', url: 'https://evil.example/hostile-gif.mp4' },
				],
			},
		],
		[V.badPoster, 'A video whose poster is on another host.', { media: [{ id: 'video-badposter', type: 'video', url: clipUrl('badposter'), thumbnailUrl: 'https://evil.example/poster-evil.jpg' }] }],
		[V.badPosterHttp, 'A video whose poster is on http.', { media: [{ id: 'video-badposter2', type: 'video', url: clipUrl('badposter2'), thumbnailUrl: 'http://pbs.twimg.com/ext_tw_video_thumb/9/w640h360-poster-plain.jpg' }] }],
	].map(([id, text, more], i) => videoPost(id, i, text, more));
	posts.push({ id: V.minimal, position: posts.length });
	posts.push(videoPost(V.failing, posts.length, 'A video that will not load.', { media: [aVideo('failvideo')] }));
	posts.push(videoPost(V.failingTwo, posts.length, 'A photo and a video that will not load.', { media: [aPhoto('fail-two'), aVideo('failtwo')] }));
	posts.push(videoPost(V.failingGif, posts.length, 'A GIF that will not load.', { media: [aGif('failgif')] }));
	posts.push(videoPost(V.failingGifTwo, posts.length, 'A photo and a GIF that will not load.', { media: [aPhoto('fail-gif-two'), aGif('failgiftwo')] }));
	posts.push(videoPost(V.other, posts.length, 'Another video.', { media: [aVideo('other')] }));
	return exportOf(posts);
}
const VIDEOS = videosExport();
const videoBookmark = (id) => VIDEOS.bookmarks.find((bookmark) => bookmark.id === id);

// 100 posts of one GIF each (a whole first batch), and 60 posts of one video each with a poster of its own, for what is near.
const GIF_ROWS = 100;
const VIDEO_ROWS = 60;
const gifRowsExport = () => exportOf(Array.from({ length: GIF_ROWS }, (_, i) => videoPost(`gm${i}`, i, `GIF post ${i}.`, { media: [aGif(`many-${i}`)] })));
const videoRowsExport = () => exportOf(Array.from({ length: VIDEO_ROWS }, (_, i) => videoPost(`vr${i}`, i, `Video post ${i}.`, { media: [aVideo(`far-${i}`)] })));
const posterMark = (i) => `-poster-far-${i}.`;

// Twelve posts of one video each (`vk0`..`vk11`), forty of text, then one more video far below (`vz`): five failures in a row stop
// the page making media, and a video not yet near is then given up too.
const STREAK_VIDEOS = 12;
function videoStreakExport() {
	return exportOf([
		...Array.from({ length: STREAK_VIDEOS }, (_, i) => videoPost(`vk${i}`, i, `Streak video ${i}.`, { media: [aVideo(`streak-${i}`)] })),
		...Array.from({ length: 40 }, (_, i) => videoPost(`vf${i}`, STREAK_VIDEOS + i, `Text only, number ${i}.`)),
		videoPost('vz', STREAK_VIDEOS + 40, 'A video far below.', { media: [aVideo('far-below')] }),
	]);
}

// Gives the page a chosen file's bytes: the fixtures above are built here, not written to disk by fixtures.mjs.
async function chooseExport(page, exported, count = exported.bookmarks.length) {
	await page.setInputFiles('#file-input', { name: 'videos.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
	await waitForRows(page, Math.min(count, BATCH));
}

// Puts the real play() and pause() back (browser.mjs replaces them with recorders): for a check that needs a real request.
const useRealPlayback = (page) =>
	page.evaluate(() => {
		HTMLMediaElement.prototype.play = window.__playback.real.play;
		HTMLMediaElement.prototype.pause = window.__playback.real.pause;
	});

// A row's <video>s, read from the page.
const readVideos = (page, id) =>
	page.locator(`${ROWS}[data-id="${id}"]`).evaluate((row) => {
		const box = (node) => {
			const rect = node.getBoundingClientRect();
			return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
		};
		return [...row.querySelectorAll('video')].map((video) => {
			const cell = video.closest('.media-item');
			const style = getComputedStyle(video);
			return {
				label: video.getAttribute('aria-label'),
				poster: video.getAttribute('poster'),
				src: video.getAttribute('src'),
				controls: video.controls,
				preload: video.getAttribute('preload'),
				playsinline: video.hasAttribute('playsinline') && video.playsInline,
				muted: video.muted,
				mutedAttribute: video.hasAttribute('muted'),
				loop: video.loop,
				referrer: video.referrerPolicy,
				tabIndex: video.tabIndex,
				fit: style.objectFit,
				background: style.backgroundColor,
				position: style.position,
				box: box(video),
				cell: { className: cell.className, box: box(cell), text: cell.textContent, grid: cell.parentElement.className },
				tag: cell.querySelector('.media-tag')?.textContent ?? null,
			};
		});
	});

// Brings a row near and waits until its videos have what they were waiting for (the page gives them their address when the row
// comes near the screen).
async function wake(page, id) {
	const row = page.locator(`${ROWS}[data-id="${id}"]`);
	await row.scrollIntoViewIfNeeded();
	await page.waitForFunction((rowId) => [...document.querySelectorAll(`#list .bookmark[data-id="${rowId}"] video`)].every((video) => video.hasAttribute('src')), id, { timeout: 8000 });
}

// Waits until `condition()` is true, polling in Node (what the fake server was asked is kept here, not in the page).
async function until(condition, what, ms = 6000) {
	const deadline = Date.now() + ms;
	while (Date.now() < deadline) {
		if (condition()) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`timed out waiting for ${what}`);
}

const videoRequests = (served) => servedUrls(served).filter((url) => url.startsWith('https://video.twimg.com/'));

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
		for (const id of [MEDIA_IDS.one, MEDIA_IDS.two, MEDIA_IDS.three, MEDIA_IDS.four, MEDIA_IDS.five, MEDIA_IDS.brokenFour, MEDIA_IDS.mixed]) {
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

	check('media: a photo, a video and a GIF fill the same cells as photos: three are one tall and two stacked, four are four equal boxes; the video asks for nothing until it is played', async ({ page, files, served }) => {
		await loadMedia(page, files);
		await settle(page, MEDIA_IDS.mixed);
		await page.waitForFunction((id) => [...document.querySelectorAll(`#list .bookmark[data-id="${id}"] video`)].every((video) => video.hasAttribute('src')), MEDIA_IDS.mixed, { timeout: 8000 });
		const three = await readMedia(page, MEDIA_IDS.mixed);
		const cells = three.cells.map((cell) => cell.box);
		const videos = await readVideos(page, MEDIA_IDS.mixed);
		assert(three.grid?.className === 'media-grid layout-three' && three.images.length === 1 && three.images[0].loaded && videos.length === 2, `the mixed post: ${JSON.stringify(three.grid)}, ${three.images.length} photos, ${videos.length} videos`);
		const [left, top, bottom] = cells;
		assert(near(left.height, 2 * top.height + 2, 3) && near(top.height, bottom.height) && near(top.left, bottom.left) && top.left > left.left + left.width - 1 && top.height > 50, `three: boxes ${JSON.stringify(cells)}`);
		assert(near(three.grid.box.width / three.grid.box.height, 16 / 9, 0.03), `the frame is ${three.grid.box.width}x${three.grid.box.height}, not 16:9`);
		for (const [i, video] of videos.entries()) assert(near(video.box.width, cells[i + 1].width) && near(video.box.height, cells[i + 1].height) && video.position === 'absolute' && video.fit === 'cover', `video ${i} is ${JSON.stringify(video.box)} in ${JSON.stringify(cells[i + 1])}, ${video.position}, ${video.fit}`);
		assert(videos[0].label === 'Video' && videos[1].label === 'GIF' && videos[1].tag === 'GIF' && videos[0].tag === null, `the labels: ${JSON.stringify(videos.map((video) => [video.label, video.tag]))}`);
		assert(!three.badgesShown, 'the badges show while the media is shown');
		assert(videoRequests(served).length === 0, `video.twimg.com was asked for: ${videoRequests(served).join(', ')}`);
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

	// ---- video and GIF ----------------------------------------------------------------------------------------------

	check('media: a video is a <video> with its poster, controls, preload="none", playsinline, no referrer and the label "Video"', async ({ page }) => {
		await chooseExport(page, VIDEOS);
		await wake(page, V.single);
		const videos = await readVideos(page, V.single);
		assert(videos.length === 1, `${videos.length} <video> elements in the post with one video`);
		const [video] = videos;
		assert(video.poster === POSTER_SINGLE, `the poster is ${video.poster}, expected ${POSTER_SINGLE}`);
		assert(video.src === clipUrl('single'), `the source is ${video.src}`);
		assert(video.controls && video.preload === 'none' && video.playsinline && video.referrer === 'no-referrer' && video.label === 'Video', `the video: ${JSON.stringify(video)}`);
		assert(!video.muted && !video.loop && video.tag === null, `a video is muted, looping or tagged: ${JSON.stringify(video)}`);
		assert(video.cell.grid === 'media-grid layout-one' && video.cell.className.includes('media-item'), `its cell is ${JSON.stringify(video.cell)}`);
	}, FAKE);

	check('media: a video asks video.twimg.com for nothing until it is played, then asks for it; no request for it or its poster carries a referrer', async ({ page, served }) => {
		const requests = [];
		page.on('request', (request) => requests.push({ url: request.url(), referer: request.headers().referer ?? null }));
		await chooseExport(page, VIDEOS);
		await wake(page, V.single);
		await until(() => servedUrls(served).includes(POSTER_SINGLE), 'the poster to be asked for');
		await page.waitForTimeout(500);
		assert(videoRequests(served).length === 0, `video.twimg.com was asked for before any play: ${videoRequests(served).join(', ')}`);
		await useRealPlayback(page);
		await page.evaluate((id) => document.querySelector(`#list .bookmark[data-id="${id}"] video`).play().catch(() => {}), V.single);
		await until(() => videoRequests(served).length > 0, 'the video to be asked for once played');
		assert(videoRequests(served).every((url) => url === clipUrl('single')), `after the play: ${videoRequests(served).join(', ')}`);
		const leaked = requests.filter((request) => request.url.includes('twimg.com') && request.referer !== null);
		assert(leaked.length === 0, `requests carried a referrer: ${JSON.stringify(leaked)}`);
		assert(requests.some((request) => request.url === POSTER_SINGLE) && requests.some((request) => request.url === clipUrl('single')), 'the poster and the video were not both seen');
		// The control: a request that asks to carry the page's address does, so the lines above can fail.
		await page.evaluate(() => {
			const image = new Image();
			image.referrerPolicy = 'unsafe-url';
			image.src = 'https://pbs.twimg.com/media/w10h10-control.png';
		});
		await until(() => requests.some((request) => request.url.endsWith('control.png')), 'the control request');
		assert(requests.find((request) => request.url.endsWith('control.png')).referer !== null, 'the control request carried no referrer, so this check cannot see one');
	}, FAKE);

	check('media: a video with no poster, or whose poster cannot load, is a neutral 16:9 frame in the theme\'s colours with its controls, not a broken box', async ({ page, cdn }) => {
		cdn.fail = (url) => (url.includes('poster-single') ? 'abort' : false);
		await chooseExport(page, VIDEOS);
		await wake(page, V.none);
		await wake(page, V.single);
		await page.waitForTimeout(400);
		const none = (await readVideos(page, V.none))[0];
		const refusedPoster = (await readVideos(page, V.single))[0];
		for (const [what, video] of [['no poster', none], ['a poster that cannot load', refusedPoster]]) {
			assert(video.poster === (what === 'no poster' ? null : POSTER_SINGLE), `${what}: poster attribute ${video.poster}`);
			assert(video.controls && video.cell.className === (what === 'no poster' ? 'media-item media-video' : 'media-item media-video has-poster'), `${what}: ${JSON.stringify(video.cell)}, controls ${video.controls}`);
			assert(near(video.box.width / video.box.height, 16 / 9, 0.03) && video.box.height > 100, `${what}: the frame is ${video.box.width}x${video.box.height}, not 16:9`);
		}
		const unavailable = await page.locator(`${ROWS}[data-id="${V.single}"] .media-placeholder`).count();
		assert(unavailable === 0, 'a poster that cannot load made the video a placeholder tile');
		for (const theme of ['light', 'dim', 'lights-out']) {
			await page.selectOption('#theme', theme);
			const colours = await page.evaluate((id) => {
				const video = document.querySelector(`#list .bookmark[data-id="${id}"] video`);
				const probe = document.createElement('div');
				probe.style.background = 'color-mix(in srgb, var(--ink) 7%, var(--paper))';
				video.parentElement.append(probe);
				const wanted = getComputedStyle(probe).backgroundColor;
				probe.remove();
				return [getComputedStyle(video).backgroundColor, wanted];
			}, V.none);
			assert(colours[0] === colours[1], `${theme}: the frame is ${colours[0]}, expected the theme's neutral ${colours[1]}`);
		}
	}, FAKE);

	check('media: a single video has the shape of its poster up to 510px high, letterboxed on a dark frame (contain); in a grid it fills its cell (cover)', async ({ page }) => {
		await chooseExport(page, VIDEOS);
		await wake(page, V.single);
		await page.waitForFunction((id) => {
			const box = document.querySelector(`#list .bookmark[data-id="${id}"] video`).getBoundingClientRect();
			return Math.abs(box.width / box.height - 4 / 3) < 0.03;
		}, V.single, { timeout: 8000 });
		const single = (await readVideos(page, V.single))[0];
		const column = await page.locator(`${ROWS}[data-id="${V.single}"] .card-main`).evaluate((main) => main.getBoundingClientRect().width);
		assert(near(single.box.width, column - 2) && single.fit === 'contain', `the 800x600 video is ${single.box.width}x${single.box.height} in a ${column}px column (less the frame's 2px border), fit ${single.fit}`);
		const channels = single.background.match(/\d+/g).map(Number);
		assert(channels.slice(0, 3).every((channel) => channel < 64), `the frame behind the video is ${single.background}, not dark`);
		await wake(page, V.tall);
		await page.waitForFunction((id) => document.querySelector(`#list .bookmark[data-id="${id}"] video`).getBoundingClientRect().height > 450, V.tall, { timeout: 8000 });
		const tall = await readMedia(page, V.tall);
		const tallVideo = (await readVideos(page, V.tall))[0];
		assert(tall.grid.box.height <= 510.5 && tall.grid.box.height >= 500, `the 600x1200 video's frame is ${tall.grid.box.height}px high, expected 510px with its border`);
		assert(tall.grid.radius === '16px' && tall.grid.border === '1px' && tallVideo.fit === 'contain' && near(tallVideo.box.width, column - 2), `the tall video: radius ${tall.grid.radius}, border ${tall.grid.border}, fit ${tallVideo.fit}, ${tallVideo.box.width}px wide`);
		await wake(page, V.two);
		const two = await readMedia(page, V.two);
		const twoVideo = (await readVideos(page, V.two))[0];
		const cells = two.cells.map((cell) => cell.box);
		assert(two.grid.className === 'media-grid layout-two' && near(cells[0].width, cells[1].width) && near(cells[0].height, cells[1].height), `the photo and the video are in boxes ${JSON.stringify(cells)}`);
		assert(near(twoVideo.box.width, cells[1].width) && near(twoVideo.box.height, cells[1].height) && twoVideo.fit === 'cover' && twoVideo.position === 'absolute', `the video in the grid is ${JSON.stringify(twoVideo.box)} in a cell of ${JSON.stringify(cells[1])}, fit ${twoVideo.fit}`);
	}, FAKE);

	check('media: posters of videos far below the screen are not asked for until the list is scrolled near them', async ({ page, served }) => {
		await chooseExport(page, videoRowsExport());
		await page.waitForTimeout(800);
		const asked = () => servedUrls(served).filter((url) => url.includes('/ext_tw_video_thumb/'));
		const rowOf = (url) => Number(/-poster-far-(\d+)\./.exec(url)[1]);
		const first = asked().map(rowOf);
		assert(first.includes(0), `the first row's poster was not asked for: ${JSON.stringify(first)}`);
		assert(Math.max(...first) < 20, `posters as far down as row ${Math.max(...first)} were asked for before any scrolling (${first.length} asked)`);
		const far = VIDEO_ROWS - 5;
		await wake(page, `vr${far}`);
		await until(() => asked().some((url) => url.includes(posterMark(far))), `row ${far}'s poster to be asked for after scrolling to it`);
		const skipped = [...Array(VIDEO_ROWS).keys()].filter((i) => !asked().some((url) => url.includes(posterMark(i))));
		assert(skipped.length > 10, `scrolling straight to row ${far} asked for ${VIDEO_ROWS - skipped.length} of ${VIDEO_ROWS} posters`);
		assert(videoRequests(served).length === 0, 'a video was asked for though none was played');
	}, FAKE);

	check('media: a GIF is a muted, looping, inline <video> without controls, labelled "GIF", with a visible "GIF" tag (4.5:1 in every theme), and takes no keyboard focus', async ({ page }) => {
		await chooseExport(page, VIDEOS);
		await installMeasure(page);
		await wake(page, V.gif);
		const [gif] = await readVideos(page, V.gif);
		assert(gif.muted && gif.mutedAttribute && gif.loop && gif.playsinline && gif.preload === 'none' && !gif.controls && gif.referrer === 'no-referrer' && gif.label === 'GIF', `the GIF: ${JSON.stringify(gif)}`);
		assert(gif.poster === null && gif.src === gifUrl('single') && gif.tabIndex === -1, `the GIF's poster ${gif.poster}, source ${gif.src}, tab index ${gif.tabIndex}`);
		assert(gif.tag === 'GIF', `the tag reads ${JSON.stringify(gif.tag)}`);
		for (const theme of ['light', 'dim', 'lights-out']) {
			await page.selectOption('#theme', theme);
			const tag = await page.locator(`${ROWS}[data-id="${V.gif}"] .media-tag`).evaluate((node) => {
				const box = node.getBoundingClientRect();
				const cell = node.parentElement.getBoundingClientRect();
				return { shown: node.checkVisibility(), contrast: window.__measure.textContrast(node).ratio, inside: box.left >= cell.left && box.right <= cell.right && box.top >= cell.top && box.bottom <= cell.bottom };
			});
			assert(tag.shown && tag.inside && tag.contrast >= 4.5, `${theme}: the GIF tag is ${JSON.stringify(tag)}`);
		}
	}, FAKE);

	check('media: a GIF plays only while at least half of it is on screen (play when it scrolls in, pause when it scrolls out); of 100 GIF rows only the visible ones play', async ({ page }) => {
		await chooseExport(page, gifRowsExport());
		const read = () =>
			page.evaluate(() => {
				const net = new Map();
				for (const video of window.__playback.plays) net.set(video, (net.get(video) ?? 0) + 1);
				for (const video of window.__playback.pauses) net.set(video, (net.get(video) ?? 0) - 1);
				const idOf = (video) => video.closest('.bookmark').dataset.id;
				const seen = (video) => {
					const box = video.getBoundingClientRect();
					return (Math.min(box.bottom, innerHeight) - Math.max(box.top, 0)) / box.height;
				};
				const videos = [...document.querySelectorAll('#list video')];
				return {
					playing: [...net].filter(([, n]) => n > 0).map(([video]) => ({ id: idOf(video), seen: seen(video) })),
					hidden: videos.filter((video) => seen(video) >= 0.55).filter((video) => !(net.get(video) > 0)).map(idOf),
					total: videos.length,
					plays: window.__playback.plays.length,
				};
			});
		await page.waitForFunction(() => window.__playback.plays.length > 0, null, { timeout: 8000 });
		const problems = [];
		const seenPlaying = new Set();
		for (const offset of [0, 250, 700, 1500, 4000, 9000, 20000, 33000]) {
			await page.evaluate((top) => window.scrollTo(0, top), offset);
			await page.waitForTimeout(350);
			const now = await read();
			for (const gif of now.playing) seenPlaying.add(gif.id);
			const tooLittle = now.playing.filter((gif) => gif.seen < 0.45).map((gif) => `${gif.id} (${gif.seen.toFixed(2)})`);
			if (tooLittle.length > 0) problems.push(`at ${offset}px: playing with less than half on screen: ${tooLittle.join(', ')}`);
			if (now.hidden.length > 0) problems.push(`at ${offset}px: more than half on screen and not playing: ${now.hidden.join(', ')}`);
			if (now.playing.length > 4) problems.push(`at ${offset}px: ${now.playing.length} GIFs playing`);
		}
		assert(problems.length === 0, problems.join('; '));
		assert(seenPlaying.size >= 5, `only ${seenPlaying.size} different GIFs played while scrolling through the list`);
		const end = await read();
		assert(end.total === GIF_ROWS && !end.playing.some((gif) => gif.id === 'gm0'), `the first GIF is still playing after scrolling away (${JSON.stringify(end.playing)})`);
	}, FAKE);

	check('media: a GIF is given its address when its row comes near the screen, not when the row is made, and a first batch of 100 GIF rows shows within 5 seconds', async ({ page, note }) => {
		await installProbe(page);
		await armLoadTimer(page, `${number(GIF_ROWS)} of ${number(GIF_ROWS)} bookmarks`);
		await chooseExport(page, gifRowsExport());
		const times = await loadTimes(page);
		await page.waitForTimeout(400);
		const sources = () => page.evaluate(() => [...document.querySelectorAll('#list video')].map((video) => video.hasAttribute('src')));
		const before = await sources();
		const given = before.filter(Boolean).length;
		note(`first rows ${ms(times.rows)}, painted ${ms(times.painted)}; ${given} of ${before.length} GIFs had an address before any scrolling`);
		assert(times.painted < 5000, `the first rows were painted ${Math.round(times.painted)} ms after the file was chosen`);
		assert(before.length === GIF_ROWS && before[0] && given > 0 && given < 25 && !before[GIF_ROWS - 1], `${given} of ${before.length} GIFs had an address before scrolling (the first: ${before[0]}, the last: ${before[GIF_ROWS - 1]})`);
		await wake(page, `gm${GIF_ROWS - 1}`);
		const after = await sources();
		assert(after[GIF_ROWS - 1] && after.filter(Boolean).length < 40, `after scrolling to the end ${after.filter(Boolean).length} GIFs have an address, the last one: ${after[GIF_ROWS - 1]}`);
	}, FAKE);

	check('media: starting a video pauses the one playing, in a post or in a quote, and a GIF playing silently is never paused for it', async ({ page }) => {
		await chooseExport(page, VIDEOS);
		for (const id of [V.single, V.quote, V.other, V.gif]) await wake(page, id);
		const steps = await page.evaluate(() => {
			const get = (id) => document.querySelector(`#list .bookmark[data-id="${id}"] video`);
			const names = new Map([[get('vs'), 'post video'], [get('vq'), 'quote video'], [get('vy'), 'other video'], [get('vg'), 'GIF']]);
			const log = [];
			const already = window.__playback.pauses.length; // GIFs scrolled off the screen on the way here were paused by their own rule
			const play = (label) => {
				const video = [...names].find(([, name]) => name === label)[0];
				video.dispatchEvent(new Event('play')); // media events do not bubble: the page listens in the capture phase
				log.push([label, window.__playback.pauses.slice(already).map((paused) => names.get(paused))]);
			};
			play('GIF');
			play('post video');
			play('quote video');
			play('GIF');
			play('other video');
			play('post video');
			return log;
		});
		const want = [['GIF', []], ['post video', []], ['quote video', ['post video']], ['GIF', ['post video']], ['other video', ['post video', 'quote video']], ['post video', ['post video', 'quote video', 'other video']]];
		assert(JSON.stringify(steps) === JSON.stringify(want), `what was paused after each play: ${JSON.stringify(steps)}, expected ${JSON.stringify(want)}`);
	}, FAKE);

	check('media: a video that fails when played shows "Video unavailable" in its own cell; the post with nothing else shows its badges and "Open on X"', async ({ page, served, refused, cdn }) => {
		cdn.fail = (url) => (url.includes('failvideo') || url.includes('failtwo') ? 404 : false);
		await chooseExport(page, VIDEOS);
		await useRealPlayback(page);
		const play = (id) => page.evaluate((rowId) => document.querySelector(`#list .bookmark[data-id="${rowId}"] video`).play().catch(() => {}), id);
		await wake(page, V.failing);
		await play(V.failing);
		await page.waitForFunction((id) => !document.querySelector(`#list .bookmark[data-id="${id}"] .media-slot`).checkVisibility(), V.failing, { timeout: 8000 });
		const alone = await readMedia(page, V.failing);
		assert(alone.slotKids === 0 && alone.badgesShown && JSON.stringify(alone.badges.map((badge) => badge.text)) === JSON.stringify(expectedBadges(videoBookmark(V.failing))), `the failed video's post shows ${JSON.stringify(alone)}`);
		assert(alone.open !== null && alone.openShown, `"Open on X" is ${alone.open} (shown ${alone.openShown})`);
		assert(refused.some((entry) => entry.url === clipUrl('failvideo')), 'the failing video was never asked for');
		await wake(page, V.failingTwo);
		await settle(page, V.failingTwo);
		await play(V.failingTwo);
		await page.waitForFunction((id) => document.querySelector(`#list .bookmark[data-id="${id}"] .media-placeholder`) !== null, V.failingTwo, { timeout: 8000 });
		const two = await readMedia(page, V.failingTwo);
		const cells = two.cells.map((cell) => cell.box);
		assert(two.grid?.className === 'media-grid layout-two' && near(cells[0].width, cells[1].width) && near(cells[0].height, cells[1].height) && cells[0].height > 50, `the grid of the photo and the failed video: ${JSON.stringify(cells)}`);
		assert(two.cells[1].className === 'media-item media-placeholder' && two.cells[1].text === 'Video unavailable' && two.images.length === 1 && two.images[0].loaded, `the cells: ${JSON.stringify(two.cells)}`);
		assert(!two.badgesShown, 'the badges show though the photo is shown');
		assert((await brokenImages(page)).length === 0, 'a broken image is shown');
		assert(servedUrls(served).every((url) => !url.includes('failvideo')), 'a failing video was served');
	}, FAKE);

	check('media: a GIF that cannot load shows "GIF unavailable" in its own cell, and a post with nothing else falls back to the badges', async ({ page, cdn }) => {
		cdn.fail = (url) => (url.includes('failgif') ? 404 : false);
		await chooseExport(page, VIDEOS);
		await useRealPlayback(page); // the GIF now plays for real once it is on screen
		await wake(page, V.failingGif);
		await page.waitForFunction((id) => !document.querySelector(`#list .bookmark[data-id="${id}"] .media-slot`).checkVisibility(), V.failingGif, { timeout: 8000 });
		const alone = await readMedia(page, V.failingGif);
		assert(alone.slotKids === 0 && alone.badgesShown && JSON.stringify(alone.badges.map((badge) => badge.text)) === JSON.stringify(expectedBadges(videoBookmark(V.failingGif))), `the failed GIF's post shows ${JSON.stringify(alone)}`);
		await wake(page, V.failingGifTwo);
		await settle(page, V.failingGifTwo);
		await page.waitForFunction((id) => document.querySelector(`#list .bookmark[data-id="${id}"] .media-placeholder`) !== null, V.failingGifTwo, { timeout: 8000 });
		const two = await readMedia(page, V.failingGifTwo);
		const cells = two.cells.map((cell) => cell.box);
		assert(two.grid?.className === 'media-grid layout-two' && near(cells[0].width, cells[1].width) && near(cells[0].height, cells[1].height) && cells[0].height > 50, `the grid of the photo and the failed GIF: ${JSON.stringify(cells)}`);
		assert(two.cells[1].className === 'media-item media-placeholder' && two.cells[1].text === 'GIF unavailable' && two.images.length === 1 && two.images[0].loaded && !two.badgesShown, `the cells: ${JSON.stringify(two.cells)}`);
		assert((await readVideos(page, V.failingGifTwo)).length === 0, 'the failed GIF is still a <video>');
	}, FAKE);

	check('media: five video failures in a row stop the page making media, a success before the fifth starts the count again, and a video not yet near is given up too', async ({ page }) => {
		const streak = videoStreakExport();
		await chooseExport(page, streak);
		await page.evaluate(() => {
			window.__made = 0;
			new MutationObserver((mutations) => {
				for (const mutation of mutations) {
					for (const node of mutation.addedNodes) if (node.nodeType === 1) window.__made += (node.matches('video, img') ? 1 : 0) + node.querySelectorAll('video, img').length;
				}
			}).observe(document.getElementById('list'), { childList: true, subtree: true });
		});
		const fire = (id, type) => page.locator(`${ROWS}[data-id="${id}"] video`).evaluate((video, name) => video.dispatchEvent(new Event(name)), type);
		const videosIn = (id) => page.locator(`${ROWS}[data-id="${id}"] video`).count();
		assert((await page.locator(`${ROWS}[data-id="vz"] video[src]`).count()) === 0 && (await videosIn('vz')) === 1, 'the far video is not waiting for its row to come near');
		for (const i of [0, 1, 2, 3]) await fire(`vk${i}`, 'error');
		await fire('vk4', 'loadeddata');
		for (const i of [5, 6, 7, 8]) await fire(`vk${i}`, 'error');
		for (const i of [0, 3, 5, 8]) {
			const media = await readMedia(page, `vk${i}`);
			assert(!media.slotShown && media.badgesShown && JSON.stringify(media.badges.map((badge) => badge.text)) === '["1 video"]', `vk${i} after its failure: ${JSON.stringify(media)}`);
		}
		assert((await videosIn('vk4')) === 1 && (await videosIn('vk10')) === 1 && (await videosIn('vz')) === 1, 'four failures, a success and four more gave up videos that were not failing');
		await fire('vk9', 'error'); // the fifth in a row since the success
		for (const id of ['vk10', 'vk11', 'vz']) {
			const media = await readMedia(page, id);
			assert((await videosIn(id)) === 0 && !media.slotShown && media.badgesShown && JSON.stringify(media.badges.map((badge) => badge.text)) === '["1 video"]', `${id} after five failures: ${JSON.stringify(media)}`);
		}
		assert((await videosIn('vk4')) === 1, 'the video that had loaded was given up with the rest');
		const before = await page.evaluate(() => window.__made);
		await page.fill('#search', 'Streak video');
		await waitForResultLine(page, STREAK_VIDEOS, streak.bookmarks.length);
		await page.waitForTimeout(300);
		const after = await page.evaluate(() => ({ made: window.__made, videos: document.querySelectorAll('#list video').length, images: document.querySelectorAll('#list img').length }));
		assert(after.made === before && after.videos === 0 && after.images === 0, `after five failures a new list made ${after.made - before} media elements (${after.videos} videos in the list)`);
		const again = await readMedia(page, 'vk0');
		assert(!again.slotShown && again.badgesShown, `a post drawn after five failures shows ${JSON.stringify(again)}, expected its badge`);
	}, FAKE);

	check('media: a video in a quoted post is in the quote box in the smaller frame, with the same attributes and the label "Video"', async ({ page }) => {
		await chooseExport(page, VIDEOS);
		await wake(page, V.quote);
		const quote = await page.locator(`${ROWS}[data-id="${V.quote}"]`).evaluate((row) => {
			const box = row.querySelector('.quote-slot > .quoted');
			const grid = box.querySelector(':scope > .media-grid');
			const videos = [...row.querySelectorAll('video')];
			return {
				grids: row.querySelectorAll('.media-grid').length,
				inQuote: grid !== null && videos.length === 1 && grid.contains(videos[0]),
				radius: grid ? parseFloat(getComputedStyle(grid).borderTopLeftRadius) : null,
				inside: grid ? grid.getBoundingClientRect().right <= box.getBoundingClientRect().right && grid.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom : false,
				postSlot: row.querySelector('.card-main > .media-slot').children.length,
			};
		});
		assert(quote.grids === 1 && quote.inQuote && quote.inside && quote.postSlot === 0, `the quote's media: ${JSON.stringify(quote)}`);
		assert(quote.radius > 0 && quote.radius <= 12, `the quote's frame has radius ${quote.radius}px`);
		const [video] = await readVideos(page, V.quote);
		assert(video.poster === POSTER_QUOTED && video.src === clipUrl('quoted') && video.controls && video.preload === 'none' && video.playsinline && video.referrer === 'no-referrer' && video.label === 'Video', `the quoted video: ${JSON.stringify(video)}`);
	}, FAKE);

	check('media: a video, a GIF and two photos make four equal boxes, and a photo with a video two equal halves', async ({ page }) => {
		await chooseExport(page, VIDEOS);
		for (const id of [V.four, V.two]) await wake(page, id);
		for (const id of [V.four, V.two]) await settle(page, id);
		const four = await readMedia(page, V.four);
		const boxes = four.cells.map((cell) => cell.box);
		const square = near(boxes[0].top, boxes[1].top) && near(boxes[2].top, boxes[3].top) && near(boxes[0].left, boxes[2].left) && near(boxes[1].left, boxes[3].left) && boxes[2].top > boxes[0].top;
		assert(four.grid.className === 'media-grid layout-four' && boxes.every((box) => near(box.width, boxes[0].width) && near(box.height, boxes[0].height) && box.height > 50) && square, `four: ${JSON.stringify(boxes)}`);
		const videos = await readVideos(page, V.four);
		assert(videos.length === 2 && videos[0].poster === posterUrl('four') && videos[0].tag === null && videos[1].tag === 'GIF' && videos.every((video, i) => near(video.box.width, boxes[i].width) && near(video.box.height, boxes[i].height)), `the 4-up's videos: ${JSON.stringify(videos.map((video) => [video.label, video.tag, video.box]))}`);
		assert(four.images.length === 2 && four.images.every((image) => image.loaded) && !four.badgesShown, 'the two photos in the 4-up did not load or the badges show');
	}, FAKE);

	check('media: a video or GIF on another host, http: or javascript: makes no element and no request, and a hostile poster alone leaves the video without one', async ({ page, served, refused, blocked }) => {
		await chooseExport(page, VIDEOS);
		for (const id of [V.hostile, V.badPoster, V.badPosterHttp]) await page.locator(`${ROWS}[data-id="${id}"]`).scrollIntoViewIfNeeded();
		await wake(page, V.badPoster);
		await wake(page, V.badPosterHttp);
		await page.waitForTimeout(400);
		const asked = [...servedUrls(served), ...refused.map((entry) => entry.url), ...blocked.map((entry) => entry.url)];
		const bad = asked.filter((url) => url.includes('evil') || url.startsWith('http:') || url.includes('hostile') || url.includes('plain'));
		assert(bad.length === 0, `hostile addresses were asked for: ${bad.join(', ')}`);
		const hostile = await readMedia(page, V.hostile);
		assert((await readVideos(page, V.hostile)).length === 0 && !hostile.slotShown && hostile.slotKids === 0 && hostile.badgesShown && JSON.stringify(hostile.badges.map((badge) => badge.text)) === JSON.stringify(expectedBadges(videoBookmark(V.hostile))), `the hostile post shows ${JSON.stringify(hostile)}`);
		for (const [id, name] of [[V.badPoster, 'badposter'], [V.badPosterHttp, 'badposter2']]) {
			const videos = await readVideos(page, id);
			assert(videos.length === 1 && videos[0].poster === null && videos[0].src === clipUrl(name) && videos[0].controls, `${id}: ${JSON.stringify(videos)}`);
		}
	}, FAKE);

	check('media: play() rejecting, or returning nothing, makes no unhandled rejection and leaves the GIF a <video> at its first frame', async ({ page }) => {
		await chooseExport(page, VIDEOS);
		await page.evaluate(() => {
			window.__rejections = 0;
			window.__attempts = 0;
			window.__mode = 'reject';
			window.addEventListener('unhandledrejection', () => (window.__rejections += 1));
			HTMLMediaElement.prototype.play = function () {
				window.__attempts += 1;
				return window.__mode === 'reject' ? Promise.reject(new DOMException('the browser does not allow it', 'NotAllowedError')) : undefined;
			};
		});
		await wake(page, V.gif);
		await page.waitForFunction(() => window.__attempts > 0, null, { timeout: 8000 });
		await page.evaluate(() => (window.__mode = 'nothing'));
		await wake(page, V.four);
		await page.waitForFunction(() => window.__attempts > 1, null, { timeout: 8000 });
		await page.waitForTimeout(400);
		const result = await page.evaluate(() => ({ rejections: window.__rejections, attempts: window.__attempts }));
		assert(result.rejections === 0, `${result.rejections} unhandled rejections`);
		for (const id of [V.gif, V.four]) {
			const gifs = (await readVideos(page, id)).filter((video) => video.label === 'GIF');
			assert(gifs.length === 1 && gifs[0].cell.className.includes('media-gif') && !gifs[0].cell.className.includes('media-placeholder'), `${id}: ${JSON.stringify(gifs)}`);
		}
	}, FAKE);

	check('media: Tab reaches a video\'s controls with a visible focus ring that nothing clips, and a GIF is skipped', async ({ page }) => {
		await chooseExport(page, VIDEOS);
		await installMeasure(page);
		await wake(page, V.single);
		await page.locator(`${ROWS}[data-id="${V.single}"] a.open-link`).focus();
		await page.keyboard.press('Tab');
		const focused = await page.evaluate(() => document.activeElement?.tagName);
		assert(focused === 'VIDEO', `after the card's last link, Tab reached ${focused}, expected the video`);
		for (const theme of ['light', 'dim', 'lights-out']) {
			await page.selectOption('#theme', theme);
			await page.locator(`${ROWS}[data-id="${V.single}"] a.open-link`).focus();
			await page.keyboard.press('Tab');
			const ring = await page.evaluate(() => window.__measure.ring());
			assert(ring.style !== 'none' && ring.width >= 2 && ring.contrast >= 3 && ring.opacity === 1 && ring.clippedBy.length === 0, `${theme}: the video's focus ring is ${JSON.stringify(ring)}`);
		}
		await wake(page, V.gif);
		await page.locator(`${ROWS}[data-id="${V.gif}"] a.open-link`).focus();
		const reached = [];
		for (let i = 0; i < 5; i++) {
			await page.keyboard.press('Tab');
			reached.push(await page.evaluate(() => (document.activeElement?.tagName === 'VIDEO' ? `video of ${document.activeElement.closest('.bookmark').dataset.id}` : document.activeElement?.tagName)));
		}
		assert(!reached.includes(`video of ${V.gif}`) && reached.some((stop) => stop.startsWith('video of')), `Tab from the GIF post's last link reached ${JSON.stringify(reached)}: the GIF must be skipped and the next post's video reached`);
	}, FAKE);

	check('media: videos and GIFs taken off the page by a new list are not kept under watch, and one taken off by a closed group while playing stops being watched', async ({ page }) => {
		await page.addInitScript(() => {
			const Real = window.IntersectionObserver;
			window.__watchers = [];
			window.IntersectionObserver = class extends Real {
				constructor(...args) {
					super(...args);
					this.targets = new Set();
					window.__watchers.push(this);
				}
				observe(target) {
					this.targets.add(target);
					super.observe(target);
				}
				unobserve(target) {
					this.targets.delete(target);
					super.unobserve(target);
				}
				disconnect() {
					this.targets.clear();
					super.disconnect();
				}
			};
		});
		await page.reload();
		await chooseExport(page, gifRowsExport());
		await page.waitForTimeout(500);
		const watched = () =>
			page.evaluate(() => {
				const all = window.__watchers.flatMap((observer) => [...observer.targets]);
				return { videos: all.filter((node) => node.tagName === 'VIDEO').length, gone: all.filter((node) => !node.isConnected).length };
			});
		const first = await watched();
		assert(first.videos > 0 && first.videos < 25 && first.gone === 0, `with 100 GIF rows shown ${JSON.stringify(first)} are watched`);
		for (const [word, shown] of [['GIF post 77', 1], ['', GIF_ROWS], ['GIF post 12', 1], ['', GIF_ROWS]]) {
			await page.fill('#search', word);
			await waitForResultLine(page, shown, GIF_ROWS);
			await page.waitForTimeout(250);
		}
		const again = await watched();
		assert(again.gone === 0 && again.videos <= first.videos + 2, `after four new lists ${JSON.stringify(again)} are watched, from ${JSON.stringify(first)}`);
		// A group closed while a GIF plays: the page stops watching it (the GIF leaves the screen with its row).
		await page.selectOption('#group-by', 'author');
		await page.waitForTimeout(400);
		await page.waitForFunction(() => window.__playback.plays.length > 0, null, { timeout: 8000 });
		await page.locator('#list h2 > button').click();
		await page.waitForTimeout(500);
		const closed = await watched();
		assert(closed.gone === 0, `${closed.gone} targets that are off the page are still watched after the group was closed`);
	}, FAKE);

	check('media: the minimal bookmark among videos and GIFs renders with no error, no media and no empty action numbers', async ({ page }) => {
		await chooseExport(page, VIDEOS); // a page or console error fails the check
		const minimal = await readMedia(page, V.minimal);
		assert(!minimal.slotShown && minimal.slotKids === 0 && !minimal.badgesShown && minimal.badges.length === 0, `the minimal bookmark: ${JSON.stringify(minimal)}`);
		assert((await page.locator(`${ROWS}[data-id="${V.minimal}"] video, ${ROWS}[data-id="${V.minimal}"] img`).count()) === 0, 'the minimal bookmark has media elements');
		const numbers = await page.locator(`${ROWS}[data-id="${V.minimal}"] .actions .num`).count();
		assert(numbers === 0, `${numbers} action numbers shown for a bookmark with no counts`);
	}, FAKE);
}
