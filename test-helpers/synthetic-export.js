// A made-up export in the real file format (see "What's in the file" in the README), for the viewer's tests and
// browser checks. Deterministic: the same { count, seed } always gives the same export (seeded random numbers,
// no clock). Cost grows linearly with count (5,000 bookmarks takes tens of milliseconds). Every kind of variety shows
// up within the first 30 bookmarks, so small counts are enough for tests.

const LANGS = ['en', 'es', 'pt', 'fr', 'de', 'ja', 'ar'];

// A few sentences per language, with accents and non-Latin scripts so search and sorting get exercised.
const SENTENCES = {
	en: ['Notes on how I organise my reading list.', 'A thread about shipping small changes every day.', 'The café down the road has the best coffee in town.'],
	es: ['Un ñandú corre por la pampa mientras amanece.', 'Cómo organizo mis lecturas pendientes.', 'La reunión de mañana será más corta de lo previsto.'],
	pt: ['A organização é a base da produtividade.', 'Aprendi muito com esta discussão sobre programação.', 'Não deixe para amanhã o que pode fazer hoje.'],
	fr: ['Un café et un croissant pour bien commencer la journée.', 'Voici mes notes sur la conférence d’hier.', 'Où sont passés les bons vieux forums ?'],
	de: ['Größere Änderungen brauchen kleinere Schritte.', 'Warum ich Zettelkästen nicht mehr benutze.', 'Über die Zukunft der Textverarbeitung.'],
	ja: ['今日は新しいツールについてメモを書きました。', 'とても役に立つ記事なので後で読みます。', 'プログラミングの基本をもう一度学び直す。'],
	ar: ['ملاحظات حول كيفية تنظيم قائمة القراءة.', 'مقالة مفيدة سأقرؤها لاحقا.'],
};

const HASHTAGS = ['tag', 'reading', 'dev', 'ia', 'ciência', 'Café', 'c++'];
const LINK_HOSTS = ['example.com', 'www.example.org', 'news.example.net', 'github.com', 'blog.example.dev', 'arxiv.org', 'en.wikipedia.org'];
const X_LINKS = ['https://x.com/someone/status/1', 'https://twitter.com/someone', 'https://mobile.twitter.com/someone/status/2'];
const HANDLES = ['alice', 'BobBuilder', 'carla_dev', 'DrNobody', 'eve99', 'FrankieF', 'grace', 'HeidiK', 'ivan_i', 'Judith', 'kofi', 'LenaL', 'mateo', 'NinaN', 'oscar'];
const NAMES = ['Alice Archer', 'Bob the Builder', 'Carla Dev', 'Dr. Nobody', 'Eve', 'Frankie', 'Grace Ünder', 'Heidi Köhler', 'Iván Ibáñez', 'Judith', 'Kofi Mensah', 'Lena', 'Mateo', 'Nina', 'Óscar'];
const FOLDERS = ['Read later', 'Recipes', 'Dev tools', 'Ideas', 'Café & Co.'];
const MEDIA_TYPES = ['PHOTO', 'VIDEO', 'GIF'];

const XSS_TEXT = 'Look at this <img src=x onerror=alert(1)> picture';
const JS_LINK_TEXT = 'Click [here](javascript:alert(1)) or javascript:alert(1) to win';

// mulberry32: small seeded generator.
function random(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export function makeExport({ count, seed = 1 }) {
	const next = random(seed);
	const int = (n) => Math.floor(next() * n);
	const pick = (list) => list[int(list.length)];
	const chance = (p) => next() < p;
	const id = (n) => String(1790000000000000000n + BigInt(n)); // too big for a JavaScript number, like real ids
	const longChunk = Object.fromEntries(LANGS.map((lang) => [lang, SENTENCES[lang].join(' ') + ' ']));

	const folders = FOLDERS.map((name, i) => ({ id: String(1700000000000000000n + BigInt(i)), name, bookmarkCount: 0 }));

	const makePost = (postId, createdMs, { depth = 0, minimal = false } = {}) => {
		const handleIndex = int(HANDLES.length);
		const userName = HANDLES[handleIndex];
		if (minimal) return { id: postId, fullText: `Bare bones post ${postId.slice(-4)}`, tweetBy: { userName } };

		const lang = chance(0.1) ? null : chance(0.55) ? 'en' : pick(LANGS);
		const textLang = lang ?? 'en';
		let fullText = pick(SENTENCES[textLang]);
		if (chance(0.5)) fullText += ' ' + pick(SENTENCES[textLang]);
		if (chance(0.1)) fullText = longChunk[textLang].repeat(1 + int(30)).trim(); // up to a few thousand characters
		const hashtags = chance(0.35) ? [pick(HASHTAGS)] : [];
		const urls = [];
		if (chance(0.45)) urls.push(`https://${pick(LINK_HOSTS)}/post/${int(100000)}`);
		if (chance(0.1)) urls.push(pick(X_LINKS));
		const media = chance(0.3)
			? Array.from({ length: 1 + int(3) }, (_, m) => {
					const mediaId = `${postId}${m}`;
					return { id: mediaId, type: pick(MEDIA_TYPES), url: `https://pbs.twimg.com/media/${mediaId}.jpg`, thumbnailUrl: `https://pbs.twimg.com/media/${mediaId}-thumb.jpg` };
				})
			: [];

		const post = {
			id: postId,
			url: `https://x.com/${userName}/status/${postId}`,
			fullText,
			createdAt: new Date(createdMs).toISOString(),
			lang,
			conversationId: postId,
			likeCount: int(5000),
			replyCount: int(300),
			retweetCount: int(900),
			quoteCount: int(100),
			bookmarkCount: int(400),
			viewCount: int(200000),
			entities: { hashtags, mentionedUsers: chance(0.3) ? [pick(HANDLES)] : [], urls },
			tweetBy: {
				id: String(1000 + handleIndex),
				userName,
				fullName: NAMES[handleIndex],
				profileImage: `https://pbs.twimg.com/${userName}.png`,
				isVerified: chance(0.15),
				followersCount: int(100000),
				followingsCount: int(2000),
				statusesCount: int(50000),
				createdAt: '2015-06-01T08:00:00.000Z',
			},
		};
		if (media.length) post.media = media;
		if (depth === 0 && chance(0.12)) post.quoted = makePost(id(500000 + int(100000)), createdMs - 86400000 * (1 + int(300)), { depth: 1 });
		if (depth === 0 && chance(0.15)) post.replyTo = id(600000 + int(100000));
		return post;
	};

	// Newest first, about half a day apart on average: 5,000 bookmarks span roughly seven years.
	let createdMs = Date.UTC(2025, 11, 1, 12);
	const bookmarks = [];
	for (let i = 0; i < count; i += 1) {
		createdMs -= Math.floor(next() * 86400000 * 1.2);
		const minimal = i % 11 === 7;
		const bookmark = makePost(id(count - i), createdMs, { minimal });
		if (minimal) {
			bookmarks.push(bookmark); // no position and no folderIds either
			continue;
		}
		const special = i % 23 === 3 ? XSS_TEXT : i % 29 === 5 ? JS_LINK_TEXT : i % 100 === 13 ? longChunk.en.repeat(200).trim() : null; // the last is about 20,000 characters
		if (special) {
			bookmark.fullText = special;
		} else if (chance(0.12)) {
			// A repost: the bookmark is the retweet and carries the original post.
			bookmark.retweetedTweet = makePost(id(700000 + int(100000)), createdMs - 86400000 * (1 + int(900)));
			bookmark.fullText = `RT @${bookmark.retweetedTweet.tweetBy.userName}: ${bookmark.retweetedTweet.fullText.slice(0, 100)}`;
			delete bookmark.media;
			delete bookmark.quoted;
			delete bookmark.replyTo;
		}
		// A few bookmarks are missing optional fields, as real ones sometimes are.
		if (i % 13 === 9) {
			delete bookmark.createdAt;
			delete bookmark.lang;
			delete bookmark.entities;
		}
		if (i % 17 === 4) delete bookmark.viewCount;
		const inFolders = folders.filter(() => chance(0.2)).slice(0, 1 + int(2));
		for (const folder of inFolders) folder.bookmarkCount += 1;
		bookmarks.push({ position: i, folderIds: inFolders.map((folder) => folder.id), ...bookmark });
	}

	return {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-20T09:30:00.000Z',
		source: { tool: 'x-bookmarks-export', toolVersion: '0.1.0', rettiwtVersion: '7.2.0' },
		errors: [],
		folders,
		bookmarks,
	};
}
