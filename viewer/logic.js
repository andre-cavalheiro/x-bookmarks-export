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

	const isCombiningMark = (unit) => unit >= 0x300 && unit <= 0x36f; // a UTF-16 code unit in U+0300 to U+036F

	// Lowercase and strip accents. Only the Latin combining accents (U+0300 to U+036F) are stripped, so marks that
	// change meaning in other scripts (for example Japanese voicing marks) are kept. normalize and highlightRanges
	// both fold text this way, so what a search finds is what gets highlighted.
	const fold = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

	// fold, then collapse whitespace and trim.
	api.normalize = function normalize(text) {
		return fold(typeof text === 'string' ? text : '')
			.replace(/\s+/g, ' ')
			.trim();
	};

	// X writes "&", "<" and ">" in a post's text as "&amp;", "&lt;" and "&gt;" (the text arrives HTML-escaped, and the export
	// keeps it as it came). This turns exactly those three back, in one pass over the text so that each entity is read once:
	// "&amp;lt;" is the text "&lt;", never "<". Nothing else is decoded. The result is only ever put on the page as text
	// (textContent and text nodes), never as markup, so a decoded "<b>" is just those three characters. Anything but a string
	// gives ''.
	const ENTITIES = { '&lt;': '<', '&gt;': '>', '&amp;': '&' };
	api.decodeEntities = function decodeEntities(text) {
		return typeof text === 'string' ? text.replace(/&(?:lt|gt|amp);/g, (entity) => ENTITIES[entity]) : '';
	};

	// ---- derived fields ------------------------------------------------------------------------------------------

	const LAST_VALID_MS = 253402300799999; // 9999-12-31T23:59:59.999Z, so the month is always 'YYYY-MM'

	// Epoch milliseconds for a date string from 1970 to the year 9999, else null. The one rule for the date of a post and of the
	// post it quotes (the page reads the quote's date with it, so the two never disagree about what is a date).
	function toTimestamp(value) {
		if (typeof value !== 'string' || value === '') return null;
		const ms = new Date(value).getTime();
		return Number.isFinite(ms) && ms >= 0 && ms <= LAST_VALID_MS ? ms : null;
	}
	api.toTimestamp = toTimestamp;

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

	// The file is not trusted, so an address from it is used for a link or a picture only when its host is one we expect. The
	// host is the one the URL parser finds (never a search for text in the address), lowercase, and it must be the domain itself
	// or end in "." and the domain, so "notx.com", "x.com.evil.example" and "https://evil.example/x.com" do not pass.
	const isOnDomain = (host, domain) => host === domain || host.endsWith('.' + domain);

	// The value itself when it is exactly one https:// link as linkify sees it (no spaces, quotes, markup or trailing
	// punctuation) and its host is one of `domains` or a subdomain of one; otherwise null.
	function httpsLinkOn(value, domains) {
		if (typeof value !== 'string') return null;
		const segments = api.linkify(value);
		if (segments.length !== 1 || segments[0].type !== 'link' || segments[0].value !== value) return null;
		let parsed;
		try {
			parsed = new URL(value);
		} catch {
			return null;
		}
		const host = parsed.hostname.toLowerCase();
		return parsed.protocol === 'https:' && domains.some((domain) => isOnDomain(host, domain)) ? value : null;
	}

	const POST_ID = /^\d+$/;

	// Where "Open on X" goes: the first of `urls` that is an https address on x.com or twitter.com (or a subdomain of either),
	// else https://x.com/i/status/<id> when `id` is all digits (a string, or a whole number JavaScript holds exactly), else
	// null: no link at all. An address from the file that points anywhere else is never used.
	api.openOnXUrl = function openOnXUrl(urls, id) {
		for (const url of asArray(urls)) {
			const allowed = httpsLinkOn(url, X_HOSTS);
			if (allowed !== null) return allowed;
		}
		const digits = typeof id === 'number' ? (Number.isSafeInteger(id) && id >= 0 ? String(id) : '') : asString(id);
		return POST_ID.test(digits) ? `https://x.com/i/status/${digits}` : null;
	};

	const TWIMG_HOSTS = ['twimg.com'];

	// The one check for every picture and video address from the file (avatars, photos, videos, posters): the value itself when
	// it is an https address on twimg.com (X's media host: pbs., video., abs. and so on) or a subdomain of it, else null.
	function twimgUrl(value) {
		return httpsLinkOn(value, TWIMG_HOSTS);
	}

	// The picture address when it is an https address on twimg.com (X's picture host) or a subdomain of it, else null. The
	// page makes no request for any other picture address.
	api.avatarUrl = function avatarUrl(value) {
		return twimgUrl(value);
	};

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

		const text = api.decodeEntities(post.fullText);
		const quotedText = quoted ? api.decodeEntities(quoted.fullText) : '';
		const handle = asString(author.userName).toLowerCase();
		const authorName = asString(author.fullName).trim() || asString(author.userName); // a blank name is no name
		const ts = toTimestamp(post.createdAt);

		return {
			post,
			text,
			quotedText,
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
			// The handle is there twice, with and without "@", so "alice" and "@alice" both find posts by alice (the text of a post
			// that mentions @alice holds "@alice" too).
			search: api.normalize(
				[text, quotedText, authorName, handle, handle === '' ? '' : '@' + handle, ...asArray(entities.hashtags).filter((tag) => typeof tag === 'string'), ...urls].join(' '),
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

	// The start (UTC) of a 'YYYY-MM-DD' day as epoch ms, or null if the value is not a real date in exactly that form
	// ('2024-02-30' is not). The filters and the page's date fields both use this one check.
	function dayStart(value) {
		if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
		const ms = Date.parse(value + 'T00:00:00.000Z');
		return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
	}
	api.dayStart = dayStart;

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

	// ---- sorting -------------------------------------------------------------------------------------------------------

	api.SORT_KEYS = Object.freeze(['bookmarked', 'date', 'likes', 'views', 'author']);

	const finiteNumber = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
	const ascending = (a, b) => a - b;
	const descending = (a, b) => b - a;
	// Plain code-unit comparison (not localeCompare), so the order is the same on every machine.
	const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

	// Per sort key: how to read an item's value (null when it has none) and how two values compare in the key's default
	// direction. Reversing flips that comparison; a missing value goes last whichever way the sort runs.
	const SORTS = {
		bookmarked: { value: (item) => finiteNumber(item.position), compare: ascending },
		date: { value: (item) => finiteNumber(item.x.ts), compare: descending },
		likes: { value: (item) => finiteNumber(item.x.post.likeCount), compare: descending },
		views: { value: (item) => finiteNumber(item.x.post.viewCount), compare: descending },
		author: {
			value: (item) => {
				const name = api.normalize(item.x.authorName);
				return name === '' ? null : { name, handle: item.x.handle };
			},
			compare: (a, b) => compareText(a.name, b.name) || compareText(a.handle, b.handle),
		},
	};

	// A new, stable array: items that compare equal keep their incoming order, even when reversed. An unknown key sorts
	// like 'bookmarked'. Neither the array nor the items are changed.
	api.sortItems = function sortItems(items, key, reversed = false) {
		const spec = Object.hasOwn(SORTS, key) ? SORTS[key] : SORTS.bookmarked;
		const direction = reversed ? -1 : 1;
		const rows = asArray(items).map((item) => ({ item, value: spec.value(item) }));
		rows.sort((a, b) => {
			if (a.value === null) return b.value === null ? 0 : 1;
			if (b.value === null) return -1;
			return direction * spec.compare(a.value, b.value);
		});
		return rows.map((row) => row.item);
	};

	// ---- grouping ------------------------------------------------------------------------------------------------------

	api.GROUP_KEYS = Object.freeze(['none', 'folder', 'author', 'month', 'language', 'domain']);

	// Fixed English names, so a month reads the same whatever the machine's locale or time zone.
	const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

	// 'YYYY-MM' (always UTC) as "March 2024".
	function monthLabel(month) {
		const name = MONTH_NAMES[Number(month.slice(5, 7)) - 1];
		return name === undefined ? month : `${name} ${Number(month.slice(0, 4))}`;
	}

	let languageNames; // made on first use; Intl.DisplayNames may be missing in an odd environment

	// Codes that Intl has no name for (it gives the code back) or names wrongly: 'und' (undetermined) is "root" to Intl, and
	// X puts its own pseudo-codes in a post's language when there is no language to detect (a post of only a picture, only
	// hashtags, and so on); 'zxx' is the standard code for "no linguistic content".
	const SPECIAL_LANGUAGES = new Map([
		['und', 'Undetermined'],
		['qme', 'Media only'],
		['qht', 'Hashtags only'],
		['qam', 'Mentions only'],
		['qct', 'Cashtags only'],
		['qst', 'Very short'],
		['zxx', 'No text'],
	]);

	// The English name of a language code ("English" for 'en'); the code itself when Intl does not know or accept it. The
	// codes in SPECIAL_LANGUAGES are named there, in any case. Anything but a string gives ''.
	api.languageLabel = function languageLabel(code) {
		if (typeof code !== 'string') return '';
		const special = SPECIAL_LANGUAGES.get(code.toLowerCase());
		if (special !== undefined) return special;
		try {
			if (languageNames === undefined) languageNames = new Intl.DisplayNames(['en'], { type: 'language' });
			const name = languageNames.of(code);
			return typeof name === 'string' && name !== '' ? name : code;
		} catch {
			return code;
		}
	};

	// Folder id (as a string) to folder name, for folders that have both. Folders without an id or a usable name are skipped.
	function folderNames(folders) {
		const names = new Map();
		for (const folder of asArray(folders)) {
			if (!isObject(folder) || (typeof folder.id !== 'string' && typeof folder.id !== 'number')) continue;
			const id = String(folder.id);
			if (!names.has(id) && typeof folder.name === 'string' && folder.name.trim() !== '') names.set(id, folder.name);
		}
		return names;
	}

	// Sorts items into groups. keysOf(item) lists the group keys an item belongs to (none: the item goes in the
	// `missing` group, which always comes last); labelOf(key, firstItem) names a group. Groups are ordered newest-key-first
	// when `newestFirst` is set (months), otherwise by size, then by normalized label. Items keep their incoming order.
	function buildGroups(items, keysOf, labelOf, missing, newestFirst) {
		const groups = new Map();
		const missingGroup = { key: missing.key, label: missing.label, items: [] };
		for (const item of items) {
			const keys = keysOf(item);
			if (keys.length === 0) {
				missingGroup.items.push(item);
				continue;
			}
			for (const key of keys) {
				let group = groups.get(key);
				if (group === undefined) {
					group = { key, label: labelOf(key, item), items: [] };
					groups.set(key, group);
				}
				group.items.push(item);
			}
		}

		const list = [...groups.values()];
		if (newestFirst) {
			list.sort((a, b) => compareText(b.key, a.key));
		} else {
			const names = new Map(list.map((group) => [group, api.normalize(group.label)]));
			list.sort((a, b) => b.items.length - a.items.length || compareText(names.get(a), names.get(b)));
		}
		if (missingGroup.items.length > 0) list.push(missingGroup);
		return list;
	}

	// Splits items into labelled groups by one of GROUP_KEYS (an unknown key means 'none'). Groups with no items are
	// left out. Neither the items nor `folders` (the export's folder list, for names) are changed.
	api.groupItems = function groupItems(items, key, folders) {
		const list = asArray(items);
		switch (key) {
			case 'folder': {
				const names = folderNames(folders);
				return buildGroups(list, (item) => folderKeys(item.x), (id) => names.get(id) ?? id, { key: 'none', label: 'No folder' });
			}
			case 'author':
				return buildGroups(
					list,
					(item) => (item.x.handle === '' ? [] : [item.x.handle]),
					(handle, item) => {
						const userName = asString(item.x.post.tweetBy?.userName); // the handle as the author writes it
						// A name that is only the handle written another way adds nothing, so it is not repeated.
						return api.normalize(item.x.authorName) === api.normalize(userName) ? `@${userName}` : `${item.x.authorName} (@${userName})`;
					},
					{ key: '', label: 'Unknown' },
				);
			case 'month':
				return buildGroups(list, (item) => (item.x.month === null ? [] : [item.x.month]), monthLabel, { key: '', label: 'Unknown' }, true);
			case 'language':
				return buildGroups(list, (item) => (item.x.lang === null ? [] : [item.x.lang]), (code) => api.languageLabel(code), { key: '', label: 'Unknown' });
			case 'domain':
				return buildGroups(list, (item) => (item.x.domain === null ? [] : [item.x.domain]), (domain) => domain, { key: '', label: 'No link' });
			default:
				return list.length === 0 ? [] : [{ key: '', label: 'All bookmarks', items: [...list] }];
		}
	};

	// ---- text helpers --------------------------------------------------------------------------------------------------

	const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

	// The Date for epoch milliseconds, a date string or a Date; null when the value is missing or not a readable date.
	function readDate(value) {
		const readable = typeof value === 'number' || typeof value === 'string' || Object.prototype.toString.call(value) === '[object Date]';
		const date = readable ? new Date(value) : null;
		return date === null || Number.isNaN(date.getTime()) ? null : date;
	}

	// A date as "5 Mar 2024" in UTC (so it reads the same wherever the machine is). Takes epoch milliseconds, a date
	// string or a Date; anything missing or unreadable gives ''.
	api.formatUtcDate = function formatUtcDate(value) {
		const date = readDate(value);
		if (date === null) return '';
		return `${date.getUTCDate()} ${SHORT_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
	};

	// ---- card helpers --------------------------------------------------------------------------------------------------
	// What the cards need from the file, with every address checked the same way (twimgUrl) before the page uses it.

	const MEDIA_LAYOUTS = ['none', 'one', 'two', 'three', 'four']; // by number of items; more than four is 'rows'

	// The id of a media item as a string: the export may carry a number. An item with no usable id gets its place in the post's
	// media list, so it still has an id that is its own and never the text "undefined".
	function mediaId(id, index) {
		if (typeof id === 'string' && id !== '') return id;
		if (typeof id === 'number' && Number.isFinite(id)) return String(id);
		return String(index);
	}

	// The photos, videos and GIFs of a post, in their order, as [{ id, kind: 'photo'|'video'|'gif', url, poster }]. An item
	// whose address is not an https address on twimg.com is left out, so the page makes no request for it. `poster` is a video's
	// thumbnail when that is on twimg.com too, else null (a photo or GIF has none). Anything that is not a post with a media
	// list gives [].
	api.mediaItems = function mediaItems(post) {
		const items = [];
		if (!isObject(post)) return items;
		asArray(post.media).forEach((entry, index) => {
			if (!isObject(entry) || typeof entry.type !== 'string') return;
			const kind = entry.type.toLowerCase();
			if (!MEDIA_KINDS.includes(kind)) return;
			const url = twimgUrl(entry.url);
			if (url === null) return;
			items.push({ id: mediaId(entry.id, index), kind, url, poster: kind === 'video' ? twimgUrl(entry.thumbnailUrl) : null });
		});
		return items;
	};

	// How X lays out a post's pictures: 'none' (0), 'one', 'two', 'three', 'four', and 'rows' for more than four. A count that is
	// not a finite number of at least 1 gives 'none'.
	api.mediaLayout = function mediaLayout(count) {
		if (typeof count !== 'number' || !Number.isFinite(count) || count < 1) return 'none';
		const items = Math.floor(count);
		return items < MEDIA_LAYOUTS.length ? MEDIA_LAYOUTS[items] : 'rows';
	};

	// The photo address asking X for a size ('small' or 'medium'): "name=<size>" takes the place of any "name" in the query and
	// is otherwise added at its end; the rest of the address is kept. An address that is not an https address on twimg.com, or a
	// size that is neither, is given back as it came.
	api.sizedPhotoUrl = function sizedPhotoUrl(url, size) {
		if ((size !== 'small' && size !== 'medium') || twimgUrl(url) === null) return url;
		const parsed = new URL(url);
		const wanted = `name=${size}`;
		const parts = [];
		let placed = false;
		for (const part of parsed.search === '' ? [] : parsed.search.slice(1).split('&')) {
			if (part !== 'name' && !part.startsWith('name=')) parts.push(part);
			else if (!placed) {
				parts.push(wanted);
				placed = true;
			}
		}
		if (!placed) parts.push(wanted);
		parsed.search = parts.join('&');
		return parsed.href;
	};

	// The profile picture at 400x400 instead of X's small default: avatarUrl's rule first, then "_normal." at the end of the
	// path becomes "_400x400." (an address without it is given as it is). null when the address is not allowed.
	api.largeAvatarUrl = function largeAvatarUrl(value) {
		const url = twimgUrl(value);
		if (url === null) return null;
		const found = url.search(/[?#]/);
		const pathEnd = found === -1 ? url.length : found;
		return url.slice(0, pathEnd).replace(/_normal(\.[A-Za-z0-9]+)$/, '_400x400$1') + url.slice(pathEnd);
	};

	const HANDLE = /^[A-Za-z0-9_]{1,15}$/; // what X allows in a handle

	// https://x.com/<handle> for a handle of 1 to 15 letters, digits and underscores, else null: a handle from the file never
	// reaches a link unless it is one.
	api.profileUrl = function profileUrl(handle) {
		return typeof handle === 'string' && HANDLE.test(handle) ? `https://x.com/${handle}` : null;
	};

	// A post's date the way X writes it, in UTC: "Dec 14" in the current year, "Dec 14, 2023" in any other. `nowYear` is the
	// year that counts as current (default: this one, in UTC). Takes what formatUtcDate takes; '' when it is not a date.
	api.formatCardDate = function formatCardDate(value, nowYear) {
		const date = readDate(value);
		if (date === null) return '';
		const current = Number.isFinite(nowYear) ? nowYear : new Date().getUTCFullYear();
		const day = `${SHORT_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
		return date.getUTCFullYear() === current ? day : `${day}, ${date.getUTCFullYear()}`;
	};

	const COUNT_UNITS = [
		{ size: 1e3, suffix: 'K' },
		{ size: 1e6, suffix: 'M' },
		{ size: 1e9, suffix: 'B' },
	];

	// A count the way X writes it: nothing for a missing, non-numeric, zero or negative one (and for a fraction under 1); the
	// whole number below 1,000; from there one decimal with a ".0" dropped and K, M or B ("1.2K", "48.2K", "210K", "2.5M").
	// Rounding that reaches 1000 of a unit is written in the next one ("999950" is "1M", not "1000K").
	api.formatCount = function formatCount(value) {
		const count = finiteNumber(value) === null ? 0 : Math.floor(value);
		if (count < 1) return '';
		if (count < COUNT_UNITS[0].size) return String(count);
		let unit = COUNT_UNITS.length - 1;
		while (count < COUNT_UNITS[unit].size) unit -= 1;
		let tenths = Math.round(count / (COUNT_UNITS[unit].size / 10)); // in tenths of the unit, so no floating-point decimals
		if (tenths >= 10000 && unit < COUNT_UNITS.length - 1) {
			unit += 1;
			tenths = Math.round(count / (COUNT_UNITS[unit].size / 10));
		}
		const decimal = tenths % 10;
		return `${Math.floor(tenths / 10)}${decimal === 0 ? '' : `.${decimal}`}${COUNT_UNITS[unit].suffix}`;
	};

	const TRAILING_PUNCTUATION = '.,;:!?]}'; // always left outside a link; ')' is handled separately, see trimAddress
	const WORD_CHARACTER = /^[\p{L}\p{N}\p{M}_]$/u; // a link cannot start straight after one of these ("nothttps://x.com")
	const SCHEME_LENGTH = 'https://'.length;

	// A run of text with no whitespace, markup or quote in it, from the first "https://" tried in it to where it stops. Every
	// "https://" inside the run is tried against the same end, so what depends only on the run is worked out once, and the
	// cost of trying all of them does not grow with the length of the run each time (thousands of "https://[" in a row).
	// `tailStart` is where the run's last stretch of punctuation and ")" begins; the rest is filled in when first needed.
	function addressRun(text, from, end) {
		let tailStart = end;
		while (tailStart > from && (text[tailStart - 1] === ')' || TRAILING_PUNCTUATION.includes(text[tailStart - 1]))) tailStart -= 1;
		return { from, end, tailStart, closers: null, balance: null };
	}

	// The end of the address that starts at `start` and runs to the end of its run, with trailing punctuation cut off. A ")"
	// is cut only while the address has more ")" than "(", so "https://en.wikipedia.org/wiki/Foo_(bar)" keeps its last
	// parenthesis but "(see https://a.com/x)" does not. Same result as taking characters off the end one at a time and
	// counting the parentheses of the whole address, in constant time: the stretch at the end holds only punctuation and
	// ")", so how many of its ")" go is worked out from the surplus of ")" before it (a running total kept for the run).
	function trimAddress(text, run, start) {
		const { from, end, tailStart } = run;
		if (tailStart === end) return end;
		if (run.closers === null) {
			run.closers = [];
			for (let i = tailStart; i < end; i += 1) if (text[i] === ')') run.closers.push(i);
		}
		const { closers } = run;
		if (closers.length === 0) return tailStart; // punctuation only: all of it goes
		if (run.balance === null) {
			run.balance = new Int32Array(tailStart - from + 1); // balance[i]: ")" minus "(" in the run's first i characters
			for (let i = from; i < tailStart; i += 1) run.balance[i - from + 1] = run.balance[i - from] + (text[i] === ')' ? 1 : text[i] === '(' ? -1 : 0);
		}
		const surplus = run.balance[tailStart - from] - run.balance[start - from] + closers.length; // ")" minus "(" from `start` to the end
		const kept = closers.length - Math.min(closers.length, Math.max(0, surplus));
		return kept === 0 ? tailStart : closers[kept - 1] + 1;
	}

	// Whether text[start, end) parses as an https URL. Only the part up to the end of the host and port can make it fail (a path,
	// query or fragment never does), so only that is given to the parser: the parser reads whatever it is given, and the same
	// long run would otherwise be read again for each "https://" in it. After "https://" the parser skips any more "/" and "\".
	function isHttpsUrl(text, start, end) {
		let hostEnd = start + SCHEME_LENGTH;
		while (hostEnd < end && (text[hostEnd] === '/' || text[hostEnd] === '\\')) hostEnd += 1;
		while (hostEnd < end && !'/\\?#'.includes(text[hostEnd])) hostEnd += 1;
		try {
			return new URL(text.slice(start, hostEnd)).protocol === 'https:';
		} catch {
			return false;
		}
	}

	// Cuts text into plain and link segments: [{ type: 'text'|'link', value }]. Joining the values gives the text back
	// exactly, and plain text between links is always one segment. Only addresses starting "https://" (any case) are
	// links; whatever else is in the text ("http://", "javascript:", "data:", markup) stays plain text. The address
	// stops at whitespace, "<", ">", quotes or a backtick, so a link can never carry markup, and trailing
	// punctuation is left outside (a ")" only when it has no "(" to close). A link starts at the beginning of the
	// text or after a character that is not a letter (with its accents), digit or underscore. The time it takes grows
	// with the length of the text, however many "https://" there are: a text of thousands of them is read at once.
	api.linkify = function linkify(text) {
		if (typeof text !== 'string') return [];
		const segments = [];
		const scheme = /https:\/\//gi;
		const addressEnd = /[\s<>"'`\p{Cc}]/gu; // whitespace, markup and quote characters, and control characters end an address
		let plainFrom = 0; // where the plain text not yet in `segments` begins
		let from = 0; // where to look for the next "https://"
		let run = null; // the address that the last "https://" found would run to; shared by those inside it
		for (;;) {
			scheme.lastIndex = from;
			const found = scheme.exec(text);
			if (found === null) break;
			const start = found.index;
			from = start + 1;

			const before = start === 0 ? '' : [...text.slice(Math.max(0, start - 2), start)].pop(); // the whole character
			if (before !== '' && WORD_CHARACTER.test(before)) continue;

			if (run === null || start >= run.end) {
				addressEnd.lastIndex = start;
				const stop = addressEnd.exec(text);
				run = addressRun(text, start, stop === null ? text.length : stop.index);
			}
			const end = trimAddress(text, run, start);
			if (!isHttpsUrl(text, start, end)) continue;

			if (plainFrom < start) segments.push({ type: 'text', value: text.slice(plainFrom, start) });
			segments.push({ type: 'link', value: text.slice(start, end) });
			plainFrom = end;
			from = end;
		}
		if (plainFrom < text.length) segments.push({ type: 'text', value: text.slice(plainFrom) });
		return segments;
	};

	// Where words occur in a text, as [{ start, end }] (UTF-16 indices into the original text, like String#slice),
	// sorted, and merged where they overlap or touch. `words` are already normalized (see searchWords). Matching
	// ignores case and accents by folding the text exactly as normalize does; the folded text is searched and each
	// match is mapped back to the original. A range never cuts a character from its combining accents or an emoji in
	// half. No words, no match or a text that is not a string gives [].
	api.highlightRanges = function highlightRanges(text, words) {
		if (typeof text !== 'string') return [];
		const wanted = asArray(words).filter((word) => typeof word === 'string' && word !== '');
		if (wanted.length === 0) return [];

		// Fold one character (code point) at a time, remembering where in the original each folded unit came from. The
		// text is lowercased in one go, as normalize does, because a capital sigma at the end of a word becomes "ς" and
		// not "σ"; each character then takes the stretch of that result it lowercases to.
		const lowered = text.toLowerCase();
		let folded = '';
		const origin = []; // origin[k]: index in `text` of the character that folded unit k came from
		for (let i = 0, lowerAt = 0; i < text.length; ) {
			const character = String.fromCodePoint(text.codePointAt(i));
			const lowerLength = character.toLowerCase().length;
			const piece = fold(lowered.slice(lowerAt, lowerAt + lowerLength));
			for (let k = 0; k < piece.length; k += 1) origin.push(i);
			folded += piece;
			i += character.length;
			lowerAt += lowerLength;
		}

		const ranges = [];
		for (const word of new Set(wanted)) {
			for (let at = folded.indexOf(word); at !== -1; at = folded.indexOf(word, at + 1)) {
				const last = origin[at + word.length - 1];
				let end = last + (text.codePointAt(last) > 0xffff ? 2 : 1);
				while (end < text.length && isCombiningMark(text.charCodeAt(end))) end += 1; // keep the accents with their letter
				ranges.push({ start: origin[at], end });
			}
		}

		ranges.sort((a, b) => a.start - b.start || a.end - b.end);
		const merged = [];
		for (const range of ranges) {
			const previous = merged[merged.length - 1];
			if (previous !== undefined && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
			else merged.push({ start: range.start, end: range.end });
		}
		return merged;
	};

	globalThis.BookmarkLogic = api;
})();
