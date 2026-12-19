// Pure logic for the bookmarks viewer: no DOM, no network. A classic script (not a module) so the page also works
// from disk; tests load it with vm.runInThisContext. Everything hangs off one object, published as BookmarkLogic.
(function () {
	'use strict';

	const api = {};

	// ---- small helpers -------------------------------------------------------------------------------------------

	const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
	const asArray = (value) => (Array.isArray(value) ? value : []);
	const asString = (value) => (typeof value === 'string' ? value : '');

	const NOT_AN_EXPORT =
		"This doesn't look like an export from x-bookmarks-export. Choose the bookmarks.json file the tool created.";

	// Lowercase, strip accents, collapse whitespace, trim. Only the Latin combining accents (U+0300 to U+036F) are
	// stripped, so marks that change meaning in other scripts (for example Japanese voicing marks) are kept.
	api.normalize = function normalize(text) {
		return (typeof text === 'string' ? text : '')
			.toLowerCase()
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.replace(/\s+/g, ' ')
			.trim();
	};

	// ---- derived fields ------------------------------------------------------------------------------------------

	const LAST_VALID_MS = 253402300799999; // 9999-12-31T23:59:59.999Z, so the month is always 'YYYY-MM'

	function toTimestamp(value) {
		if (typeof value !== 'string' || value === '') return null;
		const ms = new Date(value).getTime();
		return Number.isFinite(ms) && ms >= 0 && ms <= LAST_VALID_MS ? ms : null;
	}

	const X_HOSTS = ['x.com', 'twitter.com'];
	const isXHost = (host) => X_HOSTS.some((x) => host === x || host.endsWith('.' + x));

	// The host of a web link, lowercased and without a leading "www.", or null if the text is not a usable web link.
	function hostOf(url) {
		if (typeof url !== 'string') return null;
		let parsed;
		try {
			parsed = new URL(url);
		} catch {
			return null;
		}
		if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
		const host = parsed.hostname.replace(/\.$/, '').replace(/^www\./, '');
		return host === '' ? null : host;
	}

	const MEDIA_KINDS = ['photo', 'video', 'gif'];

	function mediaOf(post) {
		const found = [];
		for (const entry of asArray(post.media)) {
			const type = isObject(entry) && typeof entry.type === 'string' ? entry.type.toLowerCase() : '';
			if (MEDIA_KINDS.includes(type) && !found.includes(type)) found.push(type);
		}
		return found;
	}

	function derive(bookmark) {
		const post = isObject(bookmark.retweetedTweet) ? bookmark.retweetedTweet : bookmark;
		const quoted = isObject(post.quoted) ? post.quoted : null;
		const author = isObject(post.tweetBy) ? post.tweetBy : {};
		const entities = isObject(post.entities) ? post.entities : {};

		const kinds = [];
		if (post !== bookmark) kinds.push('repost');
		if (quoted) kinds.push('quote');
		if (post.replyTo !== undefined && post.replyTo !== null && post.replyTo !== '') kinds.push('reply');
		if (kinds.length === 0) kinds.push('post');

		const urls = asArray(entities.urls).filter((url) => typeof url === 'string');
		let domain = null;
		for (const url of urls) {
			const host = hostOf(url);
			if (host !== null && !isXHost(host)) {
				domain = host;
				break;
			}
		}

		const text = asString(post.fullText);
		const handle = asString(author.userName).toLowerCase();
		const authorName = asString(author.fullName) || asString(author.userName);
		const ts = toTimestamp(post.createdAt);

		return {
			post,
			text,
			ts,
			month: ts === null ? null : new Date(ts).toISOString().slice(0, 7),
			domain,
			hasLinks: domain !== null,
			kinds,
			media: mediaOf(post),
			lang: typeof post.lang === 'string' && post.lang !== '' ? post.lang : null,
			handle,
			authorName,
			folderIds: asArray(bookmark.folderIds),
			search: api.normalize(
				[text, quoted ? asString(quoted.fullText) : '', authorName, handle, ...asArray(entities.hashtags).filter((tag) => typeof tag === 'string'), ...urls].join(' '),
			),
		};
	}

	// ---- loading -------------------------------------------------------------------------------------------------

	const hasId = (entry) => isObject(entry) && ((typeof entry.id === 'string' && entry.id !== '') || typeof entry.id === 'number');

	// Turns a parsed JSON value into { ok: true, data } or { ok: false, message }. Never changes its input and never
	// throws: odd entries are skipped (with a warning) rather than failing the whole file.
	api.loadExport = function loadExport(parsed) {
		if (!isObject(parsed) || !Array.isArray(parsed.bookmarks)) return { ok: false, message: NOT_AN_EXPORT };

		const warnings = [];
		const schemaVersion = typeof parsed.schemaVersion === 'number' && Number.isFinite(parsed.schemaVersion) ? parsed.schemaVersion : null;
		if (schemaVersion !== null && schemaVersion > 1) {
			warnings.push(
				`This file uses export format version ${schemaVersion}, which is newer than this viewer knows (version 1). It was loaded anyway, but some things may look wrong.`,
			);
		}

		const items = [];
		const seen = new Set();
		let skipped = 0;
		for (const entry of parsed.bookmarks) {
			if (!hasId(entry)) {
				skipped += 1;
				continue;
			}
			const key = String(entry.id);
			if (seen.has(key)) continue;
			seen.add(key);
			items.push({ ...entry, x: derive(entry) });
		}
		if (skipped > 0) {
			warnings.push(`${skipped} ${skipped === 1 ? 'entry' : 'entries'} in the file could not be read as a bookmark (not an object, or no id) and ${skipped === 1 ? 'was' : 'were'} skipped.`);
		}

		return {
			ok: true,
			data: {
				meta: {
					schemaVersion,
					complete: parsed.complete !== false,
					exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
					errors: asArray(parsed.errors).filter(isObject),
					warnings,
				},
				folders: asArray(parsed.folders).filter(isObject),
				items,
			},
		};
	};

	// ---- filtering -----------------------------------------------------------------------------------------------------

	api.emptyFilters = function emptyFilters() {
		return { search: '', folder: null, authors: [], kinds: [], media: [], hasLinks: false, languages: [], from: null, to: null };
	};

	// The words of a search query, normalized like the text they are looked up in. No words means no search.
	api.searchWords = function searchWords(query) {
		return api.normalize(query).split(' ').filter((word) => word !== '');
	};

	const DAY_MS = 86400000;

	// The start (UTC) of a 'YYYY-MM-DD' day as epoch ms, or null if the value is not a real date in exactly that form.
	function dayStart(value) {
		if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
		const ms = Date.parse(value + 'T00:00:00.000Z');
		return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
	}

	// Which bookmarks pass is decided by a bit mask of the filters a bookmark fails. applyFilters keeps those that fail
	// none; facetCounts counts a bookmark toward a facet when it fails nothing but (possibly) that facet's own filter,
	// so both always agree and a bookmark is tested once per call, however many options there are.
	const FAILS_SEARCH = 1;
	const FAILS_LINKS = 2;
	const FAILS_DATE = 4;
	const FAILS_FOLDER = 8;
	const FAILS_AUTHOR = 16;
	const FAILS_KIND = 32;
	const FAILS_MEDIA = 64;
	const FAILS_LANGUAGE = 128;

	const asSet = (value) => {
		const list = asArray(value);
		return list.length > 0 ? new Set(list) : null; // null: this filter is off
	};

	function compileFilters(filters) {
		const given = isObject(filters) ? filters : {};
		const from = dayStart(given.from);
		const to = dayStart(given.to);
		return {
			words: api.searchWords(given.search),
			hasLinks: given.hasLinks === true,
			from,
			toExclusive: to === null ? null : to + DAY_MS,
			folder: given.folder === null || given.folder === undefined ? null : String(given.folder),
			authors: asSet(given.authors),
			kinds: asSet(given.kinds),
			media: asSet(given.media),
			languages: asSet(given.languages),
		};
	}

	const NO_FOLDERS = [];

	// The distinct folder ids of a bookmark as strings; empty means the bookmark is in no folder.
	function folderKeys(x) {
		if (x.folderIds.length === 0) return NO_FOLDERS;
		const keys = [];
		for (const id of x.folderIds) {
			if (typeof id !== 'string' && typeof id !== 'number') continue;
			const key = String(id);
			if (!keys.includes(key)) keys.push(key);
		}
		return keys;
	}

	function failures(item, c) {
		const x = item.x;
		let mask = 0;
		if (c.words.length > 0 && !c.words.every((word) => x.search.includes(word))) mask |= FAILS_SEARCH;
		if (c.hasLinks && !x.hasLinks) mask |= FAILS_LINKS;
		if (c.from !== null || c.toExclusive !== null) {
			if (x.ts === null || (c.from !== null && x.ts < c.from) || (c.toExclusive !== null && x.ts >= c.toExclusive)) mask |= FAILS_DATE;
		}
		if (c.folder !== null) {
			const keys = folderKeys(x);
			if (c.folder === 'none' ? keys.length !== 0 : !keys.includes(c.folder)) mask |= FAILS_FOLDER;
		}
		if (c.authors !== null && !c.authors.has(x.handle)) mask |= FAILS_AUTHOR;
		if (c.kinds !== null && !x.kinds.some((kind) => c.kinds.has(kind))) mask |= FAILS_KIND;
		if (c.media !== null && !x.media.some((type) => c.media.has(type))) mask |= FAILS_MEDIA;
		if (c.languages !== null && !(x.lang !== null && c.languages.has(x.lang))) mask |= FAILS_LANGUAGE;
		return mask;
	}

	// The items that pass every filter, in their incoming order. Neither the items nor the filters are changed.
	api.applyFilters = function applyFilters(items, filters) {
		const compiled = compileFilters(filters);
		return asArray(items).filter((item) => failures(item, compiled) === 0);
	};

	// For each facet, how many items selecting one of its options would give: items are filtered by every filter except
	// that facet's own (search, has-links and the date range always apply). Every option present in `items` is listed,
	// including those that count 0. Items without a language or an author handle add no option to those facets.
	api.facetCounts = function facetCounts(items, filters) {
		const compiled = compileFilters(filters);
		const folders = new Map();
		const authors = new Map();
		const kinds = new Map();
		const media = new Map();
		const languages = new Map();
		const bump = (map, key, counted) => map.set(key, (map.get(key) || 0) + (counted ? 1 : 0));

		for (const item of asArray(items)) {
			const x = item.x;
			const mask = failures(item, compiled);
			const counts = (own) => mask === 0 || mask === own;

			const keys = folderKeys(x);
			const countFolders = counts(FAILS_FOLDER);
			if (keys.length === 0) bump(folders, 'none', countFolders);
			for (const key of keys) bump(folders, key, countFolders);

			if (x.handle !== '') {
				let author = authors.get(x.handle);
				if (author === undefined) {
					author = { handle: x.handle, name: x.authorName, count: 0 };
					authors.set(x.handle, author);
				}
				if (counts(FAILS_AUTHOR)) author.count += 1;
			}

			const countKinds = counts(FAILS_KIND);
			for (const kind of x.kinds) bump(kinds, kind, countKinds);
			const countMedia = counts(FAILS_MEDIA);
			for (const type of x.media) bump(media, type, countMedia);
			if (x.lang !== null) bump(languages, x.lang, counts(FAILS_LANGUAGE));
		}

		const sortKeys = new Map();
		const authorList = [...authors.values()];
		for (const author of authorList) sortKeys.set(author, api.normalize(author.name));
		authorList.sort((a, b) => {
			if (a.count !== b.count) return b.count - a.count;
			const nameA = sortKeys.get(a);
			const nameB = sortKeys.get(b);
			if (nameA !== nameB) return nameA < nameB ? -1 : 1;
			return a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0;
		});

		return {
			folders: Object.fromEntries(folders),
			authors: authorList,
			kinds: Object.fromEntries(kinds),
			media: Object.fromEntries(media),
			languages: Object.fromEntries(languages),
		};
	};

	globalThis.BookmarkLogic = api;
})();
