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

	globalThis.BookmarkLogic = api;
})();
