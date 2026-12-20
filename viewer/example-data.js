// Example data for the "See an example" button: a small, complete export in the real file format (schemaVersion 1).
// Everything here is invented: the people, handles, posts and numbers. Links point only at example.com and
// example.org. A classic script (not a module), so the page also works from disk.
(function () {
	'use strict';

	const FOLDER_READ = '1700000000000000101';
	const FOLDER_RECIPES = '1700000000000000102';
	const FOLDER_DESIGN = '1700000000000000103';

	const author = (id, userName, fullName) => ({
		id,
		userName,
		fullName,
		isVerified: false,
		followersCount: 1200,
		followingsCount: 300,
		statusesCount: 4000,
		createdAt: '2016-04-01T08:00:00.000Z',
	});

	const counts = (likeCount, retweetCount, replyCount, viewCount) => ({ likeCount, retweetCount, replyCount, quoteCount: 0, bookmarkCount: 0, viewCount });
	const link = (handle, id) => `https://example.com/${handle}/status/${id}`;
	const media = (id, types) => types.map((type, i) => ({ id: `${id}${i}`, type, url: `https://example.com/media/${id}${i}.jpg` }));

	const MARA = author('201', 'mara_writes', 'Mara Okafor');
	const QUILL = author('202', 'QuillAndInk', 'Quill & Ink');
	const TOMASZ = author('203', 'tomasz_k', 'Tomasz Kowal');
	const DEVON = author('204', 'devon_lu', 'Devon Lu');
	const RANA = author('205', 'RanaPatel', 'Rana Patel');
	const LUCIA = author('206', 'lucia_marin', 'Lucía Marín');
	const HIKARI = author('207', 'hikari_studio', 'Hikari Studio');
	const FERN = author('208', 'pixelfern', 'Fern');
	const JOAO = author('209', 'joao_ferreira', 'João Ferreira');
	const ODILE = author('210', 'odile_b', 'Odile Bernard');
	const SAM = author('211', 'sam_ortiz', 'Sam Ortiz');

	const longPost = [
		'A few notes on reading slowly, after a year of trying it.',
		'',
		'1. I stopped counting books. The number went down and what I remember went up. Three books read twice beat ten read once.',
		'',
		'2. I keep a single plain text file per book. Quotes at the top, my own words at the bottom. The bottom half is the part that matters; copying quotes feels like work but is mostly collecting.',
		'',
		'3. I read with a pencil, even on paper I am going to give away. Writing in the margin is how I find out whether I agree.',
		'',
		'4. Every Sunday I reread one old file. Half the time I have forgotten the book entirely, which is humbling and useful.',
		'',
		'5. Bookmarks are not reading. Saving something is a promise to my future self, and I break most of those promises. Once a month I go through what I saved and either read it or let it go.',
		'',
		'Longer write-up here: https://example.com/notes/slow-reading',
	].join('\n');

	const quotedOriginal = {
		id: '1790000000000000301',
		url: link('RanaPatel', '1790000000000000301'),
		fullText: 'Hot take: the best design review is the one where nobody presents slides. Put the thing on the table and let people poke it.',
		createdAt: '2026-09-02T15:20:00.000Z',
		lang: 'en',
		...counts(812, 96, 41, 30500),
		entities: { hashtags: [], mentionedUsers: [], urls: [] },
		tweetBy: RANA,
	};

	const bookmarks = [
		{
			position: 0,
			folderIds: [FOLDER_READ],
			id: '1790000000000000401',
			url: link('mara_writes', '1790000000000000401'),
			fullText: longPost,
			createdAt: '2026-12-14T07:45:00.000Z',
			lang: 'en',
			...counts(1240, 302, 87, 48200),
			entities: { hashtags: [], mentionedUsers: [], urls: ['https://example.com/notes/slow-reading'] },
			tweetBy: MARA,
		},
		{
			position: 1,
			folderIds: [FOLDER_DESIGN],
			id: '1790000000000000402',
			url: link('tomasz_k', '1790000000000000402'),
			fullText: 'RT @QuillAndInk: Two pages from this week’s sketchbook. Same street, morning and evening.',
			createdAt: '2026-12-12T18:02:00.000Z',
			lang: 'en',
			...counts(0, 0, 0, 0),
			tweetBy: TOMASZ,
			retweetedTweet: {
				id: '1790000000000000302',
				url: link('QuillAndInk', '1790000000000000302'),
				fullText: 'Two pages from this week’s sketchbook. Same street, morning and evening.\n\nThe evening one took twice as long and I like it half as much.',
				createdAt: '2026-12-11T20:10:00.000Z',
				lang: 'en',
				...counts(5310, 640, 122, 210400),
				entities: { hashtags: ['sketchbook'], mentionedUsers: [], urls: [] },
				media: media('1790000000000000302', ['PHOTO', 'PHOTO']),
				tweetBy: QUILL,
			},
		},
		{
			position: 2,
			folderIds: [FOLDER_DESIGN, FOLDER_READ],
			id: '1790000000000000403',
			url: link('devon_lu', '1790000000000000403'),
			fullText: 'We tried this for a month. Reviews got shorter and the feedback got sharper. Our checklist is here: https://example.org/design/review-checklist',
			createdAt: '2026-12-09T11:30:00.000Z',
			lang: 'en',
			...counts(388, 45, 19, 12750),
			entities: { hashtags: [], mentionedUsers: ['RanaPatel'], urls: ['https://example.org/design/review-checklist'] },
			tweetBy: DEVON,
			quoted: quotedOriginal,
		},
		{
			position: 3,
			folderIds: [FOLDER_RECIPES],
			id: '1790000000000000404',
			url: link('lucia_marin', '1790000000000000404'),
			fullText: 'Sí, el truco es dejar reposar la masa una noche entera en la nevera. Al día siguiente sale mucho más fácil de estirar.',
			createdAt: '2026-12-06T21:15:00.000Z',
			lang: 'es',
			...counts(76, 4, 9, 2300),
			entities: { hashtags: [], mentionedUsers: ['sam_ortiz'], urls: [] },
			media: media('1790000000000000404', ['PHOTO']),
			replyTo: '1790000000000000303',
			tweetBy: LUCIA,
		},
		{
			position: 4,
			folderIds: [FOLDER_DESIGN],
			id: '1790000000000000405',
			url: link('hikari_studio', '1790000000000000405'),
			fullText: '新しい書体のアニメーションを作りました。文字が少しずつ現れる様子をご覧ください。',
			createdAt: '2026-11-28T03:40:00.000Z',
			lang: 'ja',
			...counts(2210, 410, 33, 96000),
			entities: { hashtags: [], mentionedUsers: [], urls: [] },
			media: media('1790000000000000405', ['VIDEO']),
			tweetBy: HIKARI,
		},
		{
			position: 5,
			folderIds: [],
			id: '1790000000000000406',
			url: link('pixelfern', '1790000000000000406'),
			fullText: '✨ https://example.org/gallery/loops ✨',
			createdAt: '2026-11-20T16:05:00.000Z',
			lang: 'und',
			...counts(940, 120, 12, 18800),
			entities: { hashtags: [], mentionedUsers: [], urls: ['https://example.org/gallery/loops'] },
			media: media('1790000000000000406', ['GIF']),
			tweetBy: FERN,
		},
		{
			position: 6,
			folderIds: [FOLDER_RECIPES, FOLDER_READ],
			id: '1790000000000000407',
			url: link('sam_ortiz', '1790000000000000407'),
			fullText: 'Weeknight lentil soup, the version I actually make:\n\n- 1 onion, 2 carrots, 2 garlic cloves\n- 250 g red lentils\n- 1 tin of tomatoes, 1 litre of stock\n- cumin, a squeeze of lemon at the end\n\nThirty minutes, one pot, freezes well.',
			createdAt: '2026-11-14T19:30:00.000Z',
			lang: 'en',
			...counts(1530, 280, 64, 71000),
			entities: { hashtags: ['recipes'], mentionedUsers: [], urls: [] },
			media: media('1790000000000000407', ['PHOTO', 'PHOTO', 'PHOTO']),
			tweetBy: SAM,
		},
		{
			position: 7,
			folderIds: [FOLDER_READ],
			id: '1790000000000000408',
			url: link('joao_ferreira', '1790000000000000408'),
			fullText: 'Escrevi um resumo das palestras de ontem sobre acessibilidade na web. Vale a pena ler com calma: https://example.com/blog/acessibilidade-resumo',
			createdAt: '2026-11-03T10:00:00.000Z',
			lang: 'pt',
			...counts(205, 58, 14, 8900),
			entities: { hashtags: [], mentionedUsers: [], urls: ['https://example.com/blog/acessibilidade-resumo'] },
			tweetBy: JOAO,
		},
		{
			position: 8,
			folderIds: [FOLDER_DESIGN],
			id: '1790000000000000409',
			url: link('odile_b', '1790000000000000409'),
			fullText: 'Une grille simple vaut mieux qu’une grille parfaite. On la respecte, on la casse une fois, et on explique pourquoi.',
			createdAt: '2026-10-21T08:25:00.000Z',
			lang: 'fr',
			...counts(3412000, 51000, 8200, 41250000),
			entities: { hashtags: [], mentionedUsers: [], urls: [] },
			tweetBy: ODILE,
		},
		{
			position: 9,
			folderIds: [],
			id: '1790000000000000410',
			url: link('mara_writes', '1790000000000000410'),
			fullText: 'Agree with all of this, and the second point is the one people skip.',
			createdAt: '2026-10-02T13:50:00.000Z',
			lang: 'en',
			...counts(64, 3, 2, 3100),
			entities: { hashtags: [], mentionedUsers: [], urls: [] },
			tweetBy: MARA,
			quoted: {
				...quotedOriginal,
				id: '1790000000000000304',
				url: link('devon_lu', '1790000000000000304'),
				fullText: 'Three rules we use for design reviews, after a lot of bad ones.',
				tweetBy: DEVON,
				quoted: quotedOriginal, // a quote of a quote: the viewer shows only the first level
			},
		},
		{
			position: 10,
			folderIds: [FOLDER_RECIPES],
			id: '1790000000000000411',
			url: link('lucia_marin', '1790000000000000411'),
			fullText: 'Receta completa del pan de aceitunas, paso a paso: https://example.org/recetas/pan-de-aceitunas',
			createdAt: '2026-09-15T09:10:00.000Z',
			lang: 'es',
			...counts(410, 97, 21, 15400),
			entities: { hashtags: [], mentionedUsers: [], urls: ['https://example.org/recetas/pan-de-aceitunas'] },
			tweetBy: LUCIA,
		},
		// A near-empty bookmark, as hand-made or very old files can have: only id, text and handle.
		{ id: '1790000000000000412', fullText: 'Saving this for later.', tweetBy: { userName: 'quiet_reader' } },
	];

	globalThis.BookmarkExample = {
		schemaVersion: 1,
		complete: true,
		exportedAt: '2026-12-18T09:30:00.000Z',
		source: { tool: 'x-bookmarks-export (example data, invented)', toolVersion: '0.1.0', rettiwtVersion: '7.2.0' },
		errors: [],
		folders: [
			{ id: FOLDER_READ, name: 'Read later', bookmarkCount: 4 },
			{ id: FOLDER_RECIPES, name: 'Recipes', bookmarkCount: 3 },
			{ id: FOLDER_DESIGN, name: 'Design notes', bookmarkCount: 4 },
		],
		bookmarks,
	};
})();
