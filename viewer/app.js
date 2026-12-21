// The viewer's DOM layer: loading a file, the header, the filter panel and the bookmark list. All the data work is
// done by BookmarkLogic (logic.js); this file only turns its results into elements. Nothing from a file or from the
// example data is ever put on the page as markup: text goes in with textContent or text nodes (search matches are
// <mark> elements holding text), and the only links are https:// addresses that BookmarkLogic.linkify found in a text, the
// post's address from BookmarkLogic.openOnXUrl (the date and "Open on X"), which only ever points at x.com or twitter.com, and
// the author's profile from BookmarkLogic.profileUrl (the name), only for a handle X allows. Icons are SVG elements built
// here, never markup. The only network the page causes is picture loads (avatars, photos, the poster of a video) and the file
// of a video or GIF, and only from the addresses BookmarkLogic allows (avatarUrl, largeAvatarUrl, mediaItems: https on twimg.com).
(function () {
	'use strict';

	const L = globalThis.BookmarkLogic;
	const Store = globalThis.BookmarkStore; // undefined when store.js did not load: then there is nothing to keep a file in
	const BATCH_SIZE = 100; // rows added to the list at a time
	const MAX_IMAGE_FAILURES = 5; // after this many pictures in a row have failed (avatars and photos together), stop making them
	const LIST_END_REACH = 600; // the next batch is loaded when the end of the list is within this many pixels of the screen
	const CLAMP_REACH = '100% 0px 300% 0px'; // rows within a screen above or three below get their clamp measured
	const RESIZE_DELAY_MS = 150; // how long the list's width must stay put before the clamps are measured again
	const GIF_PLAYS_AT = 0.5; // a GIF plays while at least this much of it is on the screen
	const NARROW = window.matchMedia('(max-width: 880px)'); // as in styles.css: the filter panel folds behind "Filters"
	const SEARCH_DELAY_MS = 150; // how long typing must pause before the search is applied
	const MAX_AUTHORS = 50; // authors listed at a time in the filter panel
	const NUMBER = new Intl.NumberFormat('en');
	const THEME_KEY = 'bookmarks-viewer-theme'; // the browser's local storage key for the theme the person chose, if they did
	const THEMES = ['light', 'dim', 'lights-out']; // the values of data-theme; "system" is no data-theme at all
	const GROUP_LABELS = { none: 'None', folder: 'Folder', author: 'Author', month: 'Month', language: 'Language', domain: 'Link domain' };
	const SORT_LABELS = { bookmarked: 'Bookmarked', date: 'Post date', likes: 'Likes', views: 'Views', author: 'Author' };
	// The direction button's text for each sort: [the sort's own direction, reversed].
	const NEWEST_FIRST = ['Newest first', 'Oldest first'];
	const MOST_FIRST = ['Most first', 'Fewest first'];
	const DIRECTION_LABELS = { bookmarked: NEWEST_FIRST, date: NEWEST_FIRST, likes: MOST_FIRST, views: MOST_FIRST, author: ['A to Z', 'Z to A'] };

	// How the list is arranged when a file is shown: in the order bookmarked, not grouped, no group closed.
	function defaultArrangement() {
		return {
			sort: { key: 'bookmarked', reversed: false },
			group: 'none', // one of GROUP_KEYS
			collapsed: new Set(), // keys of the groups the user closed, for the grouping now selected
		};
	}

	const state = {
		data: null, // the loaded export, from BookmarkLogic.loadExport
		isExample: false,
		embedded: false, // the file shown came inside this page (bookmarks.html), not from the chooser: its data script, #embedded-export
		folderNames: new Map(), // folder id (string) -> name
		filters: L.emptyFilters(), // the one source of truth for the panel, the chips and the list
		words: [], // the search words of the filters, for highlighting
		filtered: [], // the items that pass the filters
		facets: null, // facetCounts for the filters: what each option would give
		chips: [], // one per active filter value: { group, value, remove }
		options: { folder: new Map(), kind: new Map(), media: new Map(), language: new Map() }, // value -> { row, input, count }
		authorOptions: new Map(), // the same for the authors listed now
		authorNames: new Map(), // handle -> display name, for chips
		authorText: new Map(), // handle -> normalized name and handle, for the author finder
		searchTimer: 0,
		...defaultArrangement(), // sort, group, collapsed
		groups: [], // what the list shows: each group from BookmarkLogic.groupItems with its <section> and rows <div> once drawn
		cursor: { group: 0, item: 0 }, // the next item to render
		loadToken: 0, // so a slow read of an older file cannot replace a newer one
		fileText: null, // the raw text of the file now shown (never the example); only there so it can be kept
		kept: false, // true only while the file shown is the one stored in this browser
		keepOp: 0, // counts the changes to what is kept, so a slow save cannot mark a different file or an unticked box as kept
		stored: false, // whether a file is stored in this browser, as far as we know: for the line on the chooser
		images: { failures: 0, disabled: false }, // see "pictures": the failure count shared by avatars, photos, videos and GIFs
		filtersOpen: false, // on a narrow screen, whether the filter panel is unfolded; closed for each file shown
		clamps: { observer: null, near: new Set(), width: -1, timer: 0 }, // see "the clamp (eight lines, four in a quote)"
		media: { gifs: null, playing: new WeakSet(), current: null }, // see "media": the GIF observer, the GIFs set playing, the video playing
	};

	const $ = (id) => document.getElementById(id);
	const els = {};

	// ---- small helpers ----------------------------------------------------------------------------------------------

	function el(tag, className, text) {
		const node = document.createElement(tag);
		if (className) node.className = className;
		if (text !== undefined) node.textContent = text;
		return node;
	}

	// Runs one step of showing a file. A failure leaves nothing half-built: the chooser comes back with a plain message.
	function guarded(step) {
		try {
			step();
		} catch (error) {
			console.error('Bookmarks viewer could not show this file:', error);
			showMessage('Something went wrong showing this file. Try another file, or reload the page.');
		}
	}

	// addEventListener for anything that draws the list: the handler runs guarded.
	// `capture` is for events that do not bubble (media events), heard in the capture phase at an ancestor.
	function listen(target, type, handler, capture = false) {
		target.addEventListener(type, (event) => guarded(() => handler(event)), capture);
	}

	const plural = (count, one, many) => `${NUMBER.format(count)} ${count === 1 ? one : many}`;
	const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
	const asString = (value) => (typeof value === 'string' ? value : '');

	// Up to two letters: the first letters of the first two words of the name, else the handle's first letter, else "?".
	function initials(name, handle) {
		const words = name.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
		const letters = words.slice(0, 2).map((word) => [...word.replace(/^[^\p{L}\p{N}]+/u, '')][0]);
		if (letters.length > 0) return letters.join('').toUpperCase();
		const tag = handle.trim(); // a handle of only spaces is none
		return tag !== '' ? [...tag][0].toUpperCase() : '?';
	}

	// A hue from 0 to 359 that is always the same for the same handle.
	function hueOf(handle) {
		let hash = 0;
		for (const character of handle) hash = (Math.imul(hash, 31) + character.codePointAt(0)) | 0;
		return Math.abs(hash) % 360;
	}

	// The folder's id as a string, or null when it has no usable id.
	const folderIdOf = (folder) => (typeof folder.id === 'string' || typeof folder.id === 'number' ? String(folder.id) : null);

	// The places in `text` the search words match, as BookmarkLogic.highlightRanges finds them, read left to right.
	const marksFor = (text) => ({ ranges: L.highlightRanges(text, state.words), next: 0 });

	// Puts `value` into `parent` as text nodes and <mark> elements holding text. `offset` is where `value` starts in the
	// whole text the ranges refer to. Ranges are walked in order, so each is looked at once.
	function appendMarked(parent, value, offset, marks) {
		const end = offset + value.length;
		let at = offset;
		while (at < end) {
			while (marks.next < marks.ranges.length && marks.ranges[marks.next].end <= at) marks.next += 1;
			const range = marks.ranges[marks.next];
			if (range === undefined || range.start >= end) {
				parent.append(document.createTextNode(value.slice(at - offset)));
				return;
			}
			if (range.start > at) {
				parent.append(document.createTextNode(value.slice(at - offset, range.start - offset)));
				at = range.start;
			}
			const stop = Math.min(range.end, end);
			parent.append(el('mark', '', value.slice(at - offset, stop - offset)));
			at = stop;
		}
	}

	// A span of plain text with the search words marked.
	function markedSpan(className, text) {
		const span = el('span', className);
		appendMarked(span, text, 0, marksFor(text));
		return span;
	}

	// Puts text on the page as text nodes, with https:// addresses as links and the search words marked. A match that
	// reaches into a link is marked inside the same link, so a link is always one <a> made from one linkify segment.
	function appendLinkified(parent, text) {
		const marks = marksFor(text);
		let offset = 0;
		for (const segment of L.linkify(text)) {
			if (segment.type === 'link') {
				const link = el('a', 'text-link');
				appendMarked(link, segment.value, offset, marks);
				link.href = segment.value;
				link.target = '_blank';
				link.rel = 'noopener noreferrer';
				parent.append(link);
			} else {
				appendMarked(parent, segment.value, offset, marks);
			}
			offset += segment.value.length;
		}
	}

	// ---- loading ----------------------------------------------------------------------------------------------------

	async function openFile(file) {
		const token = ++state.loadToken;
		let content;
		try {
			content = await file.text();
		} catch {
			if (token === state.loadToken) showMessage("This file couldn't be read. Try choosing it again.");
			return;
		}
		if (token !== state.loadToken) return;
		let parsed;
		try {
			parsed = JSON.parse(content);
		} catch {
			showMessage("This file is not valid JSON, so it can't be an export from x-bookmarks-export. Choose the bookmarks.json file the tool created.");
			return;
		}
		const read = readExport(parsed);
		if (read.data === undefined) showMessage(read.message);
		else showFile(read.data, { text: content });
	}

	function openExample() {
		state.loadToken += 1;
		const read = readExport(globalThis.BookmarkExample);
		if (read.data === undefined) showMessage(read.message);
		else showFile(read.data, { isExample: true });
	}

	// The data to show for a parsed file, or { message } saying why it cannot be shown.
	function readExport(parsed) {
		const result = L.loadExport(parsed);
		if (!result.ok) return { message: result.message };
		const { data } = result;
		const entries = parsed.bookmarks.length;
		if (data.items.length === 0 && entries > 0) {
			const reason = `None of the ${NUMBER.format(entries)} entries in this file could be read, so it doesn't look like an export from x-bookmarks-export.`;
			return { message: [reason, ...data.meta.warnings].join(' ') };
		}
		return { data };
	}

	// Shows a file that readExport accepted. `text` is the file as it was read, `kept` whether it is the one stored in this browser,
	// `embedded` whether it came inside this page.
	function showFile(data, { isExample = false, text = null, kept = false, embedded = false } = {}) {
		state.data = data;
		state.isExample = isExample;
		state.embedded = embedded;
		state.fileText = isExample ? null : text;
		state.kept = kept && !isExample;
		state.keepOp += 1;
		state.folderNames = new Map();
		for (const folder of data.folders) {
			const id = folderIdOf(folder);
			if (id !== null && typeof folder.name === 'string' && folder.name.trim() !== '' && !state.folderNames.has(id)) state.folderNames.set(id, folder.name);
		}
		guarded(showViewer);
	}

	// Back to the chooser, with a message saying what went wrong.
	function showMessage(text) {
		showChooser();
		els.loadMessage.textContent = text;
		els.loadMessage.hidden = false;
	}

	function showChooser() {
		state.data = null;
		state.embedded = false; // whatever is chosen next is not the embedded file
		state.fileText = null;
		state.kept = false; // the file stays stored; it is just no longer the one on screen
		state.keepOp += 1;
		renderKeep();
		clearTimeout(state.searchTimer);
		clearList();
		els.viewer.hidden = true;
		els.chooser.hidden = false;
		els.loadMessage.hidden = true;
		els.loadMessage.textContent = '';
		els.fileInput.value = ''; // so choosing the same file again still counts as a change
	}

	function showViewer() {
		els.chooser.hidden = true;
		els.viewer.hidden = false;
		renderHeader();
		const facets = buildPanel();
		Object.assign(state, defaultArrangement());
		state.filtersOpen = false;
		refreshResults(facets); // the filters are still the empty ones that buildPanel counted for: the facets are not counted again
		window.scrollTo(0, 0);
		// Focus goes to the title, so a screen reader starts reading the new screen there. Not for the file embedded in this page: it is
		// shown as the page opens, where the reader starts at the top anyway, and a focus ring around the title would greet everyone.
		if (!state.embedded) els.viewerTitle.focus({ preventScroll: true });
	}

	// ---- header -----------------------------------------------------------------------------------------------------

	function renderHeader() {
		const { meta, folders, items } = state.data;
		els.exampleLabel.hidden = !state.isExample;
		els.embeddedLabel.hidden = !state.embedded;
		const parts = [plural(items.length, 'bookmark', 'bookmarks'), plural(folders.length, 'folder', 'folders')];
		const exported = L.formatUtcDate(meta.exportedAt);
		if (exported !== '') parts.push(`exported ${exported}`);
		// "1,204 bookmarks · 3 folders · exported 20 Dec 2026": each part stays on one line (CSS); the line wraps between them.
		els.summary.replaceChildren(
			...parts.flatMap((part, i) => {
				const span = el('span', 'summary-part', i < parts.length - 1 ? `${part} ·` : part);
				return i === 0 ? [span] : [' ', span];
			}),
		);
		renderKeep();

		els.partialBanner.hidden = meta.complete;
		if (!meta.complete) {
			const firstError = meta.errors.length > 0 ? asString(meta.errors[0].message).trim() : '';
			els.partialBanner.textContent = ['This is a partial export. X cut it short, so some bookmarks are missing.', firstError].filter(Boolean).join(' ');
		}

		els.notices.replaceChildren(...meta.warnings.map((warning) => el('p', 'notice', warning)));

		els.layout.hidden = items.length === 0;
		els.empty.hidden = items.length > 0;
		els.empty.textContent = items.length > 0 ? '' : 'This export has no bookmarks. If you expected some, run x-bookmarks-export again and open the new file.';
	}

	// ---- keeping the file in this browser ---------------------------------------------------------------------------
	// Opt-in, and only the text of one file is kept (store.js). Storage is a convenience: it may be missing, blocked or full,
	// and then nothing is shown about it; the box is simply not ticked.

	// A call to the store that cannot fail: `failure` is the answer when it throws, rejects or the store is missing.
	async function storage(method, failure, ...args) {
		try {
			return await Store[method](...args);
		} catch {
			return failure;
		}
	}

	// The keep control follows state: shown for a file of the user's own (not the example, not the file embedded in this page, which
	// is already in the page), ticked and with its status while that file is the stored one.
	function renderKeep() {
		els.keep.hidden = Store === undefined || state.isExample || state.embedded || state.fileText === null;
		els.keepFile.checked = state.kept;
		els.keepStatus.textContent = state.kept ? 'Saved in this browser.' : '';
		els.forgetFile.hidden = !state.kept;
	}

	function setStored(stored) {
		state.stored = stored && Store !== undefined;
		els.savedFile.hidden = !state.stored;
	}

	async function onKeepChange() {
		if (!els.keepFile.checked) {
			forgetStored();
			return;
		}
		const op = ++state.keepOp;
		const saved = await storage('save', false, state.fileText);
		guarded(() => {
			if (saved) setStored(true); // whatever is on screen now, the file that was saved is stored
			if (op !== state.keepOp) return; // another file was opened, or the box was unticked, meanwhile
			state.kept = saved;
			renderKeep();
		});
	}

	// Removes the stored file. The file on screen, if any, stays and is no longer kept.
	async function forgetStored() {
		state.keepOp += 1;
		state.kept = false;
		renderKeep();
		setStored(false);
		await storage('forget', undefined);
		setStored(false);
	}

	// Opens the file stored in this browser, if there is one and it is a usable export. Otherwise it says nothing, and
	// text that is no longer an export is forgotten. At startup the chooser is already showing: a file chosen before this
	// finishes wins.
	async function openStored() {
		const token = ++state.loadToken;
		const text = await storage('load', null);
		guarded(() => {
			setStored(typeof text === 'string');
			if (typeof text !== 'string' || token !== state.loadToken) return;
			let read = {}; // no data: not JSON, unless the next line says otherwise
			try {
				read = readExport(JSON.parse(text));
			} catch {
				// not JSON
			}
			if (read.data === undefined) {
				forgetStored();
				return;
			}
			showFile(read.data, { text, kept: true });
		});
	}

	// ---- the file embedded in this page -----------------------------------------------------------------------------
	// bookmarks.html (src/viewer-html.js) carries its export in a data script element (type application/json, id embedded-export).
	// Its text is read with textContent and parsed as JSON, never run or put on the page as markup, and goes through the same
	// readExport and showFile as a chosen file. Returns false when the page has no such element (viewer/index.html on its own):
	// then the chooser stays, as it always was. When there is one, the chooser is not shown unless the data cannot be used.

	function openEmbedded() {
		const script = $('embedded-export');
		if (script === null) return false;
		guarded(() => {
			const content = script.textContent;
			let parsed;
			try {
				parsed = JSON.parse(content);
			} catch {
				showMessage("The data embedded in this page is not valid JSON, so it can't be shown. Choose the bookmarks.json file the tool created.");
				return;
			}
			const read = readExport(parsed);
			if (read.data === undefined) showMessage(read.message);
			else showFile(read.data, { text: content, embedded: true });
		});
		return true;
	}

	// Whether a file is kept in this browser, for the chooser's "A file is saved" line, without opening it (the embedded file is shown instead).
	async function noteStored() {
		const text = await storage('load', null);
		guarded(() => setStored(typeof text === 'string'));
	}

	// ---- list -------------------------------------------------------------------------------------------------------

	function clearList() {
		state.clamps.observer?.disconnect();
		state.clamps.near.clear();
		state.media.gifs?.disconnect();
		state.media.current = null;
		state.groups = [];
		state.cursor = { group: 0, item: 0 };
		els.list.replaceChildren();
		els.listEnd.hidden = true;
	}

	// Filtered items, sorted, then grouped, drawn from the top: the first batch of rows.
	function renderList() {
		clearList();
		renderToolbar();
		const sorted = L.sortItems(state.filtered, state.sort.key, state.sort.reversed);
		state.groups = L.groupItems(sorted, state.group, state.data.folders).map((group) => ({ ...group, section: null, rows: null }));
		renderNextBatch();
	}

	// The controls above the list show state.sort and state.group.
	function renderToolbar() {
		const { key, reversed } = state.sort;
		els.groupBy.value = state.group;
		els.sortBy.value = key;
		els.sortReverse.textContent = DIRECTION_LABELS[key][reversed ? 1 : 0]; // the text says the direction, so no aria-pressed
		els.groupActions.hidden = state.group === 'none';
		els.groupNote.hidden = state.group !== 'folder' || state.filtered.length === 0;
	}

	const hasMoreRows = () => state.cursor.group < state.groups.length;

	// Whether the end of the list is within reach of the screen, from where it is on the page now.
	function listEndIsNear() {
		const box = els.listEnd.getBoundingClientRect();
		return box.bottom >= 0 && box.top <= window.innerHeight + LIST_END_REACH;
	}

	// Adds up to BATCH_SIZE rows, opening group sections as it reaches them. A group the user closed gets its header and
	// no rows, and costs nothing from the batch, so every group is reached.
	function renderNextBatch() {
		const added = [];
		while (added.length < BATCH_SIZE && hasMoreRows()) {
			const group = state.groups[state.cursor.group];
			if (group.section === null) openGroup(group, state.cursor.group);
			if (state.collapsed.has(group.key)) {
				state.cursor = { group: state.cursor.group + 1, item: 0 };
				continue;
			}
			const rows = [];
			while (added.length + rows.length < BATCH_SIZE && state.cursor.item < group.items.length) {
				rows.push(renderRow(group.items[state.cursor.item]));
				state.cursor.item += 1;
			}
			group.rows.append(...rows);
			added.push(...rows);
			if (state.cursor.item >= group.items.length) state.cursor = { group: state.cursor.group + 1, item: 0 };
		}
		watchClamps(added);
		els.listEnd.hidden = !hasMoreRows();
	}

	// A section for a group: a header when the list is grouped, then a place for the rows. The place always exists, empty
	// while the group is closed, so the header can name it.
	function openGroup(group, index) {
		group.section = el('section', 'group');
		group.rows = el('div', 'group-rows');
		group.rows.id = `group-rows-${index}`;
		if (state.group !== 'none') group.section.append(renderGroupHeader(group));
		group.section.append(group.rows);
		els.list.append(group.section);
	}

	// A heading holding one button: the group's name and how many bookmarks of it match the filters. The chevron is drawn by CSS.
	function renderGroupHeader(group) {
		const heading = el('h2', 'group-title');
		const toggle = el('button', 'group-toggle');
		toggle.type = 'button';
		toggle.setAttribute('aria-expanded', String(!state.collapsed.has(group.key)));
		toggle.setAttribute('aria-controls', group.rows.id);
		const chevron = el('span', 'group-chevron');
		chevron.setAttribute('aria-hidden', 'true');
		toggle.append(chevron, el('span', 'group-label', group.label), el('span', 'group-sep', ' · '), el('span', 'group-count', NUMBER.format(group.items.length)));
		listen(toggle, 'click', () => toggleGroup(group, toggle));
		heading.append(toggle);
		return heading;
	}

	function toggleGroup(group, toggle) {
		const closing = !state.collapsed.has(group.key);
		if (closing) state.collapsed.add(group.key);
		else state.collapsed.delete(group.key);
		toggle.setAttribute('aria-expanded', String(!closing));
		if (closing) closeGroup(group);
		else openRows(group);
	}

	// Takes the rows of a group off the page. If the list had stopped in the middle of it, the rest is skipped.
	function closeGroup(group) {
		const index = state.groups.indexOf(group);
		unwatchRows(group.rows);
		group.rows.replaceChildren();
		if (state.cursor.group === index) state.cursor = { group: index + 1, item: 0 };
		els.listEnd.hidden = !hasMoreRows();
	}

	// Puts the rows of a group back. A group of one batch or less goes back where it was: the groups after it, what is
	// opened in them and the cursor stay as they are. A bigger group takes the later groups off the page, and they come back,
	// a batch at a time, as the list is scrolled; everything above stays as it is, so the page does not jump.
	function openRows(group) {
		const index = state.groups.indexOf(group);
		if (group.items.length <= BATCH_SIZE && index < state.cursor.group) {
			const rows = group.items.map(renderRow);
			group.rows.append(...rows);
			watchClamps(rows);
			return;
		}
		for (const later of state.groups.slice(index + 1)) {
			if (later.section !== null) unwatchRows(later.section);
			later.section?.remove();
			later.section = later.rows = null;
		}
		state.cursor = { group: index, item: 0 };
		renderNextBatch();
	}

	// Rows taken off the page without a new list (a group closed, the groups after one taken off): the observers stop watching them and
	// the GIFs in them. (A new list disconnects the observers instead, see clearList.)
	function unwatchRows(root) {
		for (const row of root.querySelectorAll('.bookmark')) {
			state.clamps.observer?.unobserve(row);
			state.clamps.near.delete(row);
			for (const video of row.querySelectorAll('video')) state.media.gifs?.unobserve(video);
		}
	}

	// ---- cards ------------------------------------------------------------------------------------------------------
	// Each bookmark is a card as X draws a post: the avatar in its own column, then the header (name, check, @handle, date, "Open
	// on X"), the text, a place for media and for the quoted post, the read-only action row, and this tool's folder chips and media
	// badges. The class names and their nesting are what the later steps (media, quotes, avatars) and the browser checks rely on.

	const SVG_NS = 'http://www.w3.org/2000/svg';

	// A decorative icon drawn for this page on a 24x24 grid: hidden from screen readers (the words next to it say what it is).
	// Made once; each card gets a clone (cloneNode is far cheaper than building the paths again for every card).
	function makeIcon(className, ...paths) {
		const svg = document.createElementNS(SVG_NS, 'svg');
		svg.setAttribute('class', className);
		svg.setAttribute('viewBox', '0 0 24 24');
		svg.setAttribute('aria-hidden', 'true');
		svg.setAttribute('focusable', 'false');
		for (const d of paths) {
			const path = document.createElementNS(SVG_NS, 'path');
			path.setAttribute('d', d);
			svg.append(path);
		}
		return svg;
	}

	// The action row, in X's order: [data-kind, the field of the post, one, many].
	const ACTIONS = [
		['reply', 'replyCount', 'reply', 'replies'],
		['repost', 'retweetCount', 'repost', 'reposts'],
		['like', 'likeCount', 'like', 'likes'],
		['views', 'viewCount', 'view', 'views'],
		['bookmark', 'bookmarkCount', 'bookmark', 'bookmarks'],
	];
	// One path for each icon: every element in a card costs layout time, and there are five icons on each of thousands of cards.
	const ICONS = {
		reply: makeIcon('icon', 'M4.5 6a2.5 2.5 0 0 1 2.5-2.5h10A2.5 2.5 0 0 1 19.5 6v7.5A2.5 2.5 0 0 1 17 16h-6.5l-4.5 4v-4A1.5 1.5 0 0 1 4.5 14.5z'),
		repost: makeIcon('icon', 'M7 3.5 4 6.5l3 3M4 6.5h10.5a3 3 0 0 1 3 3V12M17 20.5l3-3-3-3M20 17.5H9.5a3 3 0 0 1-3-3V12'),
		like: makeIcon('icon', 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z'),
		views: makeIcon('icon', 'M5 20v-6M10 20V5M15 20v-9M20 20v-4'),
		bookmark: makeIcon('icon', 'M6.5 3.5h11v17L12 16.5l-5.5 4z'),
	};
	// A round badge with a tick: the disc is filled, the tick drawn in the page colour over it.
	const VERIFIED = makeIcon('verified', 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19z', 'M7.8 12.2l2.8 2.8 5.6-6');

	// Sets the attributes every link to X has: it opens in a new tab and tells X nothing about this page.
	function linkTo(link, url) {
		link.href = url;
		link.target = '_blank';
		link.rel = 'noopener noreferrer';
		return link;
	}

	function renderRow(item) {
		const x = item.x;
		const row = el('article', 'bookmark');
		row.dataset.id = String(item.id);
		if (x.kinds.includes('repost')) row.append(renderRepostLabel());
		const tweetBy = isObject(x.post.tweetBy) ? x.post.tweetBy : {};
		const main = el('div', 'card-main');
		const quote = el('div', 'quote-slot');
		if (isObject(x.post.quoted)) quote.append(renderQuoted(x.post.quoted, x.quotedText));
		const slot = el('div', 'media-slot');
		const badges = renderBadges(item);
		// The badges are the fallback: hidden while the post's media are shown, back (and the media area emptied) when none can be.
		const media = renderMedia(x.post, () => {
			slot.replaceChildren();
			badges.hidden = false;
			row.classList.remove('has-media');
		});
		if (media !== null) {
			slot.append(media);
			badges.hidden = true;
			row.classList.add('has-media');
		}
		main.append(renderHead(item, tweetBy), renderText(x.text, 'post-body'), slot, quote, renderActions(x.post), renderChips(item), badges);
		const card = el('div', 'card');
		card.append(renderAvatar(x.authorName, x.handle, tweetBy.profileImage), main);
		row.append(card);
		return row;
	}

	// X's line above a repost: the repost icon in the avatar column and "Reposted" in the text column, over the original post.
	function renderRepostLabel() {
		const label = el('p', 'repost-label');
		label.append(ICONS.repost.cloneNode(true), document.createTextNode('Reposted'));
		return label;
	}

	// The author's handle as it is shown, "@name", or '' when the file has none: a missing, empty or blank userName (only spaces)
	// shows no handle at all, never a bare "@". The one rule for the post's header and the quoted post's.
	function handleText(tweetBy) {
		const userName = asString(tweetBy.userName).trim();
		return userName === '' ? '' : `@${userName}`;
	}

	// Name (a link to the profile on X only when the handle is one X allows), the check for a verified account, @handle, the date
	// (a link to the post, when the post has an address on X) and "Open on X".
	function renderHead(item, tweetBy) {
		const x = item.x;
		const userName = asString(tweetBy.userName);
		const head = el('header', 'card-head');
		const profile = L.profileUrl(userName); // null unless the handle is 1 to 15 letters, digits and underscores
		if (x.authorName.trim() === '') head.append(el('span', 'author-name', 'Unknown author')); // a name of only spaces is none
		else if (profile === null) head.append(markedSpan('author-name', x.authorName));
		else {
			const name = linkTo(el('a', 'author-name'), profile);
			appendMarked(name, x.authorName, 0, marksFor(x.authorName));
			head.append(name);
		}
		if (tweetBy.isVerified === true) head.append(VERIFIED.cloneNode(true), el('span', 'visually-hidden', 'Verified account'));
		const handle = handleText(tweetBy);
		if (handle !== '') head.append(markedSpan('handle', handle));

		const url = L.openOnXUrl([x.post.url, item.url], x.post.id); // an address from the file only if it is on x.com or twitter.com
		if (x.ts !== null) head.append(renderDate(x.ts, url));
		if (url !== null) {
			const open = linkTo(el('a', 'open-link', 'Open on X'), url);
			open.setAttribute('aria-label', `Open on X: post by ${x.authorName || 'unknown author'}`);
			head.append(open);
		}
		return head;
	}

	// A post's date as X writes it ("Dec 14", with the year for an earlier one), in UTC. A link to the post when `url` is its address
	// on X, else plain text. Its title is the full date and time, which the short form leaves out.
	function renderDate(ts, url) {
		const date = el(url === null ? 'span' : 'a', 'post-date', L.formatCardDate(ts));
		if (url !== null) linkTo(date, url);
		date.title = `${L.formatUtcDate(ts)}, ${new Date(ts).toISOString().slice(11, 16)} UTC`;
		return date;
	}

	// The action row with its five icons, made once; each card gets a copy (one cloneNode, not twenty-odd elements made one by one).
	const ACTION_ROW = (() => {
		const list = el('ul', 'actions');
		list.setAttribute('aria-label', 'Post statistics');
		for (const [kind] of ACTIONS) {
			const action = el('li', 'action');
			action.dataset.kind = kind;
			action.append(ICONS[kind]);
			list.append(action);
		}
		return list;
	})();

	// Reply, repost, like, views and bookmark, read-only, each an icon and X's short count ("1.2K"). A missing or zero count shows
	// no number, as on X. The short count is hidden from screen readers, which hear the exact one ("1,234 likes") instead; an
	// action with no count is hidden from them altogether, and so is the row when no action has one.
	function renderActions(post) {
		const list = ACTION_ROW.cloneNode(true);
		let counted = 0;
		ACTIONS.forEach(([, field, one, many], i) => {
			const action = list.children[i];
			const value = post[field];
			const shown = L.formatCount(value); // '' for a missing, zero or unreadable count
			if (shown === '') {
				action.setAttribute('aria-hidden', 'true');
				return;
			}
			const exact = plural(Math.floor(value), one, many);
			const num = el('span', 'num', shown);
			num.setAttribute('aria-hidden', 'true');
			action.title = exact;
			action.append(num, el('span', 'visually-hidden', exact));
			counted += 1;
		});
		if (counted === 0) list.setAttribute('aria-hidden', 'true');
		return list;
	}

	// Initials on a coloured disc; the real picture goes on top if it loads: X's 400x400 one first, then the address in the file,
	// then the initials stay (see "pictures"). `small` makes the 20px one of the quoted post (the card's own is 40px); both are made
	// here, so a change to how pictures load applies to both.
	function renderAvatar(name, handle, imageUrl, small = false) {
		const avatar = el('span', small ? 'avatar avatar-sm' : 'avatar', initials(name, handle));
		avatar.setAttribute('aria-hidden', 'true');
		avatar.style.setProperty('--avatar-hue', String(hueOf(handle)));
		const original = L.avatarUrl(imageUrl); // null unless the picture is on twimg.com: any other address is never requested
		if (original !== null && !state.images.disabled) {
			const image = makeImage();
			loadInTurn(image, [L.largeAvatarUrl(imageUrl), original], { failed: () => image.remove() });
			avatar.append(image);
		}
		return avatar;
	}

	// ---- pictures: avatars and photos ---------------------------------------------------------------------------------
	// Pictures from other sites are blocked in some places (such as inside Claude), so the page counts failures: one for each
	// picture that has failed at every address it had (an avatar's two, a photo's sized and original ones), never one for each
	// request, and one for each video or GIF that gives an error (see "media"). Any picture that loads, or a video or GIF that
	// shows its first frame, sets the count back to 0; at MAX_IMAGE_FAILURES in a row the page stops making pictures, videos and
	// GIFs (avatars keep their initials, posts show their badges) and gives up the ones still waiting, which would fail the same way.
	// What each picture is waiting for is kept with it (in closures, and `giveUps` by element), never by a media id from the file.

	const giveUps = new WeakMap(); // <img> or <video> still waiting -> what to do if it is given up

	// An <img> as every picture on the page is made: no alt text (the file has none to give), no referrer sent, decoded off the
	// main thread, and asked for only when it comes near the screen.
	function makeImage() {
		const image = document.createElement('img');
		image.alt = '';
		image.loading = 'lazy';
		image.decoding = 'async';
		image.referrerPolicy = 'no-referrer';
		return image;
	}

	// Loads `image` from the first of `urls`, and from the next one when an address fails (an address that is the same as the one
	// before is not asked twice). `loaded` runs when it loads; `failed` when every address failed or the page gave up pictures.
	function loadInTurn(image, urls, { loaded = () => {}, failed }) {
		const tries = urls.filter((url, i) => url !== null && url !== urls[i - 1]);
		let next = 0;
		let settled = false;
		const giveUp = () => {
			if (settled) return false;
			settled = true;
			giveUps.delete(image);
			failed();
			return true;
		};
		giveUps.set(image, giveUp);
		image.addEventListener('load', () =>
			guarded(() => {
				if (settled) return;
				settled = true;
				giveUps.delete(image);
				state.images.failures = 0;
				loaded(image);
			}),
		);
		image.addEventListener('error', () =>
			guarded(() => {
				if (settled) return;
				next += 1;
				if (next < tries.length && !state.images.disabled) {
					image.src = tries[next];
					return;
				}
				if (giveUp()) countFailure();
			}),
		);
		image.src = tries[0];
	}

	function countFailure() {
		state.images.failures += 1;
		if (state.images.failures < MAX_IMAGE_FAILURES || state.images.disabled) return;
		state.images.disabled = true;
		for (const waiting of els.list.querySelectorAll('img, video')) giveUps.get(waiting)?.();
	}

	// ---- media: photos, videos and GIFs -----------------------------------------------------------------------------
	// A post's media as X lays them out (BookmarkLogic.mediaLayout): one at its own shape, two side by side, three as one tall and
	// two stacked, four in a square, more in rows of two. Only the items BookmarkLogic.mediaItems allows (https on twimg.com) are
	// shown. A photo, video or GIF that fails becomes a tile in its own cell ("Photo unavailable", "Video unavailable", "GIF
	// unavailable"), so the grid keeps its shape; when every item has failed, or there is nothing that may be shown, or the page
	// has stopped making pictures, `fallback` runs (the caller shows the badges instead). Returns the grid, or null when nothing is
	// to be shown.
	//   A video is a <video> with its poster and the browser's own controls. Nothing is asked for until it is played (preload
	//   "none"), but a <video> asks for its poster as soon as it has one, so the poster and the address are set only when the
	//   video's row comes near the screen (wakeMedia, called by the same observer that measures the clamps).
	//   A GIF (X sends it as an mp4) is a muted, looping <video> with no controls and a "GIF" tag; it gets its address when its row
	//   comes near and plays only while on the screen ("GIFs", below).
	// What a video or GIF waits for is kept with the element (lazyMedia, giveUps), never by a media id from the file.

	const lazyMedia = new WeakMap(); // <video> not yet near the screen -> what to give it when its row comes near

	function renderMedia(post, fallback) {
		const items = L.mediaItems(post);
		if (items.length === 0 || state.images.disabled) return null;
		const single = items.length === 1;
		const grid = el('div', `media-grid layout-${L.mediaLayout(items.length)}`);
		let waiting = items.length; // items that may still show something
		for (const item of items) {
			const cell = el('div', 'media-item');
			// This item cannot be shown. Its cell becomes a tile with a word (and loses its other classes, so that one item is the
			// 16:9 box again), the grid keeps its shape, and the last item to go calls `fallback`.
			const unavailable = (what) => {
				cell.className = 'media-item media-placeholder';
				cell.replaceChildren(tileLabel(`${what} unavailable`));
				waiting -= 1;
				if (waiting === 0) fallback();
			};
			if (item.kind === 'photo') cell.append(renderPhoto(item, cell, single, unavailable));
			else if (item.kind === 'video') cell.append(renderVideo(item, cell, unavailable));
			else cell.append(...renderGif(item, cell, single, unavailable));
			grid.append(cell);
		}
		return grid;
	}

	function renderPhoto(item, cell, single, unavailable) {
		const image = makeImage();
		loadInTurn(image, [L.sizedPhotoUrl(item.url, single ? 'medium' : 'small'), item.url], {
			// One photo takes its own shape once it is known (until then the frame holds a 16:9 box; CSS caps the height).
			loaded: () => {
				if (single) cell.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
			},
			failed: () => unavailable('Photo'),
		});
		return image;
	}

	function renderVideo(item, cell, unavailable) {
		const video = makeVideo('Video');
		video.controls = true;
		cell.classList.add('media-video');
		if (item.poster !== null) cell.classList.add('has-poster'); // its frame is dark behind the poster, neutral without one
		// A single video takes the shape of its poster by itself (a <video> with a poster is as big as the poster; styles.css), so no
		// size is read here. With no poster, or one that cannot load, it is a neutral 16:9 frame with the controls.
		lazyMedia.set(video, () => {
			if (item.poster !== null) video.poster = item.poster;
			video.src = item.url;
		});
		watchVideo(video, () => unavailable('Video'));
		return video;
	}

	function renderGif(item, cell, single, unavailable) {
		const video = makeVideo('GIF');
		video.muted = true;
		video.defaultMuted = true; // the muted attribute: a phone plays a video by itself only if it has it
		video.loop = true;
		video.tabIndex = -1; // nothing to operate: it is not a Tab stop
		cell.classList.add('media-gif');
		lazyMedia.set(video, () => {
			video.src = item.url;
			if (state.media.gifs !== null) state.media.gifs.observe(video);
			else video.controls = true; // nothing here to start it when it is on screen: the person does
		});
		watchVideo(video, () => unavailable('GIF'));
		// One GIF takes its own shape once its size is known, as one photo does (until then a 16:9 box).
		video.addEventListener('loadedmetadata', () =>
			guarded(() => {
				if (single && video.videoWidth > 0) cell.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
			}),
		);
		const tag = el('span', 'media-tag', 'GIF');
		tag.setAttribute('aria-hidden', 'true'); // the video is labelled "GIF" for a screen reader already
		return [video, tag];
	}

	// A <video> as every one on the page is made: nothing asked for until it is played (preload "none"), played where it is on a
	// phone (playsinline), labelled for a screen reader (the file has no description to give), and no referrer. A <video> has no
	// referrerPolicy of its own in browsers, so the property is only a record here; init asks for the same for the whole page.
	function makeVideo(label) {
		const video = document.createElement('video');
		video.preload = 'none';
		video.playsInline = true;
		video.referrerPolicy = 'no-referrer';
		video.setAttribute('aria-label', label);
		return video;
	}

	// The outcome of a video or GIF, counted as a picture is (see "pictures"): its first frame (loadeddata) is a success and sets
	// the failure count back to 0; an error before that is one failure, and `failed` shows the tile. The page giving up pictures
	// (countFailure) ends the wait the same way. An error after the first frame is left to the player.
	function watchVideo(video, failed) {
		let settled = false;
		const giveUp = () => {
			if (settled) return false;
			settled = true;
			giveUps.delete(video);
			lazyMedia.delete(video);
			state.media.gifs?.unobserve(video);
			failed();
			return true;
		};
		giveUps.set(video, giveUp);
		video.addEventListener('loadeddata', () =>
			guarded(() => {
				if (settled) return;
				settled = true;
				giveUps.delete(video);
				state.images.failures = 0;
			}),
		);
		video.addEventListener('error', () => guarded(() => giveUp() && countFailure()));
	}

	// The videos and GIFs of a row that has come near the screen get their poster and address (see lazyMedia).
	function wakeMedia(row) {
		for (const video of row.querySelectorAll('video')) {
			const wake = lazyMedia.get(video);
			if (wake === undefined) continue;
			lazyMedia.delete(video);
			wake();
		}
	}

	function tileLabel(text) {
		return el('span', 'media-label', text);
	}

	// ---- GIFs and videos: playing -------------------------------------------------------------------------------------
	// Starting a video pauses the one playing: one listener for the whole list, in the capture phase because media events do not
	// bubble. A GIF plays by itself and silently, so it neither pauses a video nor is paused by one.
	function onVideoPlay(event) {
		const video = event.target;
		if (!(video instanceof HTMLVideoElement) || !video.controls) return;
		const { current } = state.media;
		if (current !== null && current !== video) current.pause();
		state.media.current = video;
	}

	// One observer for all GIFs: a GIF plays while at least GIF_PLAYS_AT of it is on the screen and is paused when less is. So a list
	// of 100 GIFs plays only those on the screen. `playing` is what this observer has started, so a GIF is started and paused once
	// for each time it comes and goes.
	function onGifsSeen(entries) {
		const { gifs, playing } = state.media;
		for (const entry of entries) {
			const video = entry.target;
			if (!video.isConnected) {
				gifs.unobserve(video); // its row was taken off the page
				playing.delete(video);
				continue;
			}
			const shown = entry.intersectionRatio >= GIF_PLAYS_AT;
			if (shown === playing.has(video)) continue;
			if (shown) {
				playing.add(video);
				playQuietly(video);
			} else {
				playing.delete(video);
				video.pause();
			}
		}
	}

	// play() answers with a promise that rejects when the browser will not play (a page that may not play on its own yet, a file
	// it cannot play): a GIF that cannot play stays at its first frame, and the rejection ends here, not as an error of the page.
	function playQuietly(video) {
		const result = video.play();
		if (result !== undefined && typeof result.catch === 'function') result.catch(() => {});
	}

	// The post text, clamped (styles.css: eight lines, or four inside a quoted post, by the custom property --clamp-lines),
	// with a "Show more" toggle that stays hidden until measureClamps finds the text really overflows. Every text that has any
	// characters is a candidate: how many lines a text takes depends on the letters, the width of the column and the size of the
	// text, so no length can say a text fits. The quoted post's text is made here too, so the same measuring and toggle serve both.
	function renderText(text, className) {
		const body = el('div', className);
		const paragraph = el('p', 'post-text');
		appendLinkified(paragraph, text);
		body.append(paragraph);
		body.hidden = text === ''; // a post with no text (only media, or nothing at all) takes no room
		if (text !== '') {
			paragraph.classList.add('clamped');
			const toggle = el('button', 'text-toggle', 'Show more');
			toggle.type = 'button';
			toggle.hidden = true;
			toggle.setAttribute('aria-expanded', 'false'); // its clicks are handled for the whole list, by onListClick
			body.append(toggle);
		}
		return body;
	}

	// One listener for the whole list rather than one for each row: a click on a "Show more" or "Show less" opens or closes its text.
	function onListClick(event) {
		const toggle = event.target.closest('.text-toggle');
		if (toggle === null || !els.list.contains(toggle)) return;
		toggle.dataset.chosen = 'true'; // the reader decided: a search match no longer opens this text
		setTextOpen(toggle, toggle.getAttribute('aria-expanded') !== 'true');
	}

	// ---- the clamp (eight lines, four in a quote) -----------------------------------------------------------------
	// Whether a text overflows its lines is measured at the width it is shown at: when its row first comes near the screen
	// (rows far off are not laid out, because of content-visibility), and again, for the rows near the screen, when the
	// list's width changes. A text with a search match hidden by the clamp opens, unless the reader chose with its toggle.

	// New rows on the page: those near the screen now are measured at once, the others when they come near. The same observer wakes
	// the videos and GIFs of a row when it comes near (wakeMedia), so a poster is not asked for before its row is within reach.
	function watchClamps(rows) {
		const candidates = rows.filter((row) => row.querySelector('.text-toggle, video') !== null); // a text to measure, or a video to wake
		const { observer, near } = state.clamps;
		if (observer === null) {
			measureClamps(candidates); // no IntersectionObserver: measure everything now
			for (const row of candidates) wakeMedia(row);
			return;
		}
		const screen = window.innerHeight;
		const boxes = candidates.map((row) => row.getBoundingClientRect());
		const close = candidates.filter((row, i) => boxes[i].bottom > -screen && boxes[i].top < 4 * screen); // as CLAMP_REACH
		for (const row of close) near.add(row);
		measureClamps(close);
		for (const row of candidates) observer.observe(row);
	}

	function onRowsNear(entries) {
		const { near } = state.clamps;
		for (const entry of entries) {
			if (entry.isIntersecting) near.add(entry.target);
			else near.delete(entry.target);
		}
		const close = entries.filter((entry) => entry.isIntersecting).map((entry) => entry.target);
		measureClamps(close);
		for (const row of close) wakeMedia(row);
	}

	// The list changed width: once it stops changing, the rows near the screen are measured again.
	function onListResize(entries) {
		const width = entries[entries.length - 1].contentRect.width;
		if (width === state.clamps.width) return; // only the height changed: rows were added or removed
		state.clamps.width = width;
		clearTimeout(state.clamps.timer);
		state.clamps.timer = setTimeout(() => guarded(() => measureClamps([...state.clamps.near])), RESIZE_DELAY_MS);
	}

	// Measures the texts of `rows` not yet measured at the list's current width. Every text is clamped first, then all are
	// read, then all are set: the page is laid out once for the lot, not once for each text. A text with no layout at all (a
	// clamped text is never empty, so its height is 0 only when it is not laid out: hidden, or not shown yet) is skipped, with
	// nothing recorded for it, so that it is measured when it comes near again; it must not be taken for a text that fits.
	function measureClamps(rows) {
		const width = String(els.list.clientWidth);
		const paragraphs = rows
			.filter((row) => row.isConnected)
			.flatMap((row) => [...row.querySelectorAll('.text-toggle')].map((toggle) => toggle.previousElementSibling))
			.filter((paragraph) => paragraph.dataset.clampWidth !== width);
		for (const paragraph of paragraphs) paragraph.classList.add('clamped'); // measured clamped, whatever is shown now
		const found = paragraphs.map((paragraph) => {
			if (paragraph.clientHeight === 0) return null;
			const overflows = paragraph.scrollHeight > paragraph.clientHeight + 2;
			return { overflows, hiddenMatch: overflows && allMatchesHidden(paragraph) };
		});
		paragraphs.forEach((paragraph, i) => {
			if (found[i] === null) return;
			paragraph.dataset.clampWidth = width;
			const toggle = paragraph.nextElementSibling;
			const { overflows, hiddenMatch } = found[i];
			toggle.hidden = !overflows;
			setTextOpen(toggle, overflows && (toggle.getAttribute('aria-expanded') === 'true' || (hiddenMatch && toggle.dataset.chosen !== 'true')));
		});
	}

	// Whether the text has search matches and every one of them lies below its last line shown. A text is opened for
	// a match only when that is so: while some match is in the lines shown, the reader can see one already.
	function allMatchesHidden(paragraph) {
		const marks = paragraph.querySelectorAll('mark');
		if (marks.length === 0) return false;
		const bottom = paragraph.getBoundingClientRect().top + paragraph.clientHeight;
		// A match is below when its first line is: one that starts on the last line shown and runs on is seen. One with no box counts as seen.
		return [...marks].every((mark) => (mark.getClientRects()[0]?.bottom ?? -Infinity) > bottom + 1);
	}

	// Opens or closes a text with a toggle. A text whose toggle is hidden fits, so it is never clamped.
	function setTextOpen(toggle, open) {
		toggle.previousElementSibling.classList.toggle('clamped', !open && !toggle.hidden);
		toggle.setAttribute('aria-expanded', String(open));
		toggle.textContent = open ? 'Show less' : 'Show more';
	}

	// A link inside a clamped text that gets keyboard focus opens the text, so the link and its focus ring can be seen.
	function onListFocus(event) {
		const paragraph = event.target.closest('.post-text.clamped');
		if (paragraph !== null && event.target.matches(':focus-visible')) setTextOpen(paragraph.nextElementSibling, true);
	}

	// The quoted post as X draws it, one level deep: a rounded box with a 20px avatar, the author's name and @handle (plain text,
	// not links), the date (a link to the quoted post only when BookmarkLogic.openOnXUrl gives an address on X for it) and its text,
	// folded at four lines by the same measuring as the post's own. `text` is the decoded text from BookmarkLogic, as for the post
	// itself. A quote inside the quoted post is not expanded and not read at all.
	function renderQuoted(quoted, text) {
		const box = el('div', 'quoted');
		box.setAttribute('role', 'group');
		box.setAttribute('aria-label', 'Quoted post');
		const tweetBy = isObject(quoted.tweetBy) ? quoted.tweetBy : {};
		const name = asString(tweetBy.fullName).trim();
		const handle = handleText(tweetBy);
		const head = el('div', 'quoted-head');
		head.append(renderAvatar(name, asString(tweetBy.userName).trim().toLowerCase(), tweetBy.profileImage, true));
		if (name !== '') head.append(el('span', 'author-name', name));
		if (handle !== '') head.append(el('span', 'handle', handle));
		if (name === '' && handle === '') head.append(el('span', 'author-name', 'Quoted post'));
		const ts = L.toTimestamp(quoted.createdAt); // the rule the post's own date follows
		if (ts !== null) head.append(renderDate(ts, L.openOnXUrl([quoted.url], quoted.id)));
		box.append(head, renderText(text, 'quoted-body'));
		// Its media in a smaller frame (CSS). The badges are the post's own, so a quoted post whose media cannot be shown just has none.
		const media = renderMedia(quoted, () => media.remove());
		if (media !== null) box.append(media);
		return box;
	}

	const MEDIA_LABELS = [
		['photo', 'photo', 'photos'],
		['video', 'video', 'videos'],
		['gif', 'GIF', 'GIFs'],
	];

	// The media of the post in words ("2 photos", "1 video") and the domain of its first link: shown when the post's media are
	// not (none, none allowed, none loaded, or pictures given up; renderRow decides), with the header's "Open on X" beside them.
	function renderBadges(item) {
		const x = item.x;
		const badges = el('div', 'badges');
		const media = Array.isArray(x.post.media) ? x.post.media : [];
		for (const [type, one, many] of MEDIA_LABELS) {
			const count = media.filter((entry) => isObject(entry) && typeof entry.type === 'string' && entry.type.toLowerCase() === type).length;
			if (count > 0) badges.append(el('span', 'badge', plural(count, one, many)));
		}
		if (x.domain !== null) badges.append(el('span', 'badge domain', x.domain));
		return badges;
	}

	// The folders the bookmark is in (this tool's own addition to X's card), named when the file names them, else by their id.
	function renderChips(item) {
		const chips = el('div', 'chips');
		const seen = new Set();
		for (const id of item.x.folderIds) {
			if (typeof id !== 'string' && typeof id !== 'number') continue;
			const key = String(id);
			if (seen.has(key)) continue;
			seen.add(key);
			const chip = el('span', 'chip folder-chip', state.folderNames.get(key) ?? key);
			chip.title = 'Folder';
			chips.append(chip);
		}
		return chips;
	}

	// ---- filter panel -----------------------------------------------------------------------------------------------

	const KIND_OPTIONS = [['post', 'Original posts'], ['reply', 'Replies'], ['quote', 'Quotes'], ['repost', 'Reposts']];
	const MEDIA_OPTIONS = [['photo', 'Photo'], ['video', 'Video'], ['gif', 'GIF']];
	const LIST_FILTERS = { author: 'authors', kind: 'kinds', media: 'media', language: 'languages' }; // input name -> filters key
	const labelOf = (table, value) => table.find(([key]) => key === value)?.[1] ?? value;
	const collapseSpaces = (value) => value.trim().replace(/\s+/g, ' ');

	// The day a date field holds, or null when it holds none. The field lets a fifth digit be typed into the year; the filter
	// only reads four, so such a year is brought back to 9999, in the field too: it never shows a value the filter ignores.
	// Whether a value is a real day is BookmarkLogic.dayStart's call, the same one the filter makes.
	function dayOf(input) {
		const clamped = input.value.replace(/^\d{5,}(?=-)/, '9999');
		if (clamped !== input.value) input.value = clamped;
		return L.dayStart(input.value) === null ? null : input.value;
	}
	const folderLabel = (id) => (id === 'none' ? 'No folder' : (state.folderNames.get(id) ?? id));
	const authorLabel = (handle) => state.authorNames.get(handle) || `@${handle}`;

	// One checkbox or radio with its text and, when `counted`, a place for how many results choosing it would give.
	function makeOption(type, name, value, text, counted) {
		const row = el('label', 'option');
		const input = document.createElement('input');
		input.type = type;
		input.name = name;
		input.value = value;
		row.append(input, el('span', 'option-text', text));
		const count = counted ? el('span', 'option-count') : null;
		if (count !== null) row.append(count);
		return { row, input, count };
	}

	// Fills `host` with options, [{ value, text, counted }], and returns them by value.
	function buildOptions(host, type, name, entries) {
		const options = new Map();
		for (const { value, text, counted = true } of entries) {
			if (!options.has(value)) options.set(value, makeOption(type, name, value, text, counted));
		}
		host.replaceChildren(...[...options.values()].map((option) => option.row));
		return options;
	}

	function setCount(option, count) {
		option.count.textContent = NUMBER.format(count);
		option.row.classList.toggle('is-empty', count === 0); // dimmed; still there and still usable
	}

	// Updates counts, dimming and ticks in place; the controls themselves are never rebuilt, so focus stays where it is.
	function updateOptions(options, counts, isSelected) {
		for (const [value, option] of options) {
			option.input.checked = isSelected(value);
			if (option.count !== null) setCount(option, Object.hasOwn(counts, value) ? counts[value] : 0);
		}
	}

	// Resets the filters and builds the parts of the panel that depend on the file: folders, languages and authors. Returns
	// the facet counts for the (empty) filters, which it counted to build them.
	function buildPanel() {
		const { items, folders } = state.data;
		clearTimeout(state.searchTimer);
		state.filters = L.emptyFilters();
		els.authorFind.value = '';
		syncFields();
		const facets = L.facetCounts(items, state.filters);

		const folderEntries = [{ value: '', text: 'All', counted: false }];
		const listed = new Set(['', 'none']);
		for (const folder of folders) {
			const id = folderIdOf(folder);
			if (id === null || listed.has(id)) continue;
			listed.add(id);
			folderEntries.push({ value: id, text: folderLabel(id) });
		}
		for (const id of Object.keys(facets.folders)) if (!listed.has(id)) folderEntries.push({ value: id, text: id }); // used by bookmarks but not listed in the file
		folderEntries.push({ value: 'none', text: 'No folder' });
		state.options.folder = buildOptions(els.folderOptions, 'radio', 'folder', folderEntries);

		const languageEntries = Object.entries(facets.languages)
			.sort(([, a], [, b]) => b - a) // the most used first
			.map(([code]) => ({ value: code, text: L.languageLabel(code) }));
		state.options.language = buildOptions(els.languageOptions, 'checkbox', 'language', languageEntries);

		state.authorNames = new Map(facets.authors.map((author) => [author.handle, author.name]));
		state.authorText = new Map(facets.authors.map((author) => [author.handle, L.normalize(`${author.name} ${author.handle}`)]));
		state.authorOptions = new Map();
		els.authorOptions.replaceChildren();
		return facets;
	}

	// The text boxes, dates and "Has links" follow state.filters. Used after a chip or "Clear all" changed the filters, never
	// while typing.
	function syncFields() {
		const filters = state.filters;
		els.search.value = filters.search;
		els.dateFrom.value = filters.from ?? '';
		els.dateTo.value = filters.to ?? '';
		els.hasLinks.checked = filters.hasLinks;
	}

	// The authors that match the finder, the selected ones first, then by count; at most MAX_AUTHORS, with a note when more
	// match. A selected author is always listed, at the top, even when the finder no longer matches its name: the filter and its
	// chip stay, and so does the box that undoes it. While focus is inside the list nothing is rebuilt (the box being ticked
	// keeps its focus and its place); only counts and ticks are updated.
	function renderAuthors() {
		const { authors } = state.facets;
		const selected = new Set(state.filters.authors);
		if (els.authorOptions.contains(document.activeElement)) {
			const counts = new Map(authors.map((author) => [author.handle, author.count]));
			for (const [handle, option] of state.authorOptions) {
				option.input.checked = selected.has(handle);
				setCount(option, counts.get(handle) ?? 0);
			}
			return;
		}
		const words = L.searchWords(els.authorFind.value);
		const matching = authors.filter((author) => words.every((word) => state.authorText.get(author.handle).includes(word)));
		const pinned = authors.filter((author) => selected.has(author.handle));
		const others = matching.filter((author) => !selected.has(author.handle));
		const shown = [...pinned, ...others.slice(0, Math.max(0, MAX_AUTHORS - pinned.length))];
		state.authorOptions = new Map();
		els.authorOptions.replaceChildren(
			...shown.map((author) => {
				const text = L.normalize(author.name) === author.handle ? `@${author.handle}` : `${author.name} (@${author.handle})`;
				const option = makeOption('checkbox', 'author', author.handle, text, true);
				option.input.checked = selected.has(author.handle);
				setCount(option, author.count);
				state.authorOptions.set(author.handle, option);
				return option.row;
			}),
		);
		const hidden = others.length - (shown.length - pinned.length);
		els.authorNote.hidden = matching.length > 0 && hidden === 0;
		els.authorNote.textContent = matching.length > 0 ? `${NUMBER.format(hidden)} more, keep typing to narrow` : words.length > 0 ? 'No authors match.' : 'No authors in this file.';
	}

	function updatePanel() {
		const { filters, facets } = state;
		updateOptions(state.options.folder, facets.folders, (value) => (filters.folder ?? '') === value);
		updateOptions(state.options.kind, facets.kinds, (value) => filters.kinds.includes(value));
		updateOptions(state.options.media, facets.media, (value) => filters.media.includes(value));
		updateOptions(state.options.language, facets.languages, (value) => filters.languages.includes(value));
		renderAuthors();
		els.clearFilters.disabled = state.chips.length === 0;
	}

	// ---- results: result line, chips, and the list ------------------------------------------------------------------

	// One chip per active filter value, in the order of the panel.
	function activeChips() {
		const filters = state.filters;
		const chips = [];
		const add = (group, value, remove) => chips.push({ text: group === '' ? value : `${group}: ${value}`, name: group === '' ? value : `${group} ${value}`, remove });
		const removeFrom = (key, value) => () => {
			state.filters[key] = state.filters[key].filter((entry) => entry !== value);
		};
		if (state.words.length > 0) add('Search', collapseSpaces(filters.search), () => (state.filters.search = ''));
		if (filters.folder !== null) add('Folder', folderLabel(filters.folder), () => (state.filters.folder = null));
		for (const handle of filters.authors) add('Author', authorLabel(handle), removeFrom('authors', handle));
		for (const kind of filters.kinds) add('Type', labelOf(KIND_OPTIONS, kind), removeFrom('kinds', kind));
		for (const type of filters.media) add('Media', labelOf(MEDIA_OPTIONS, type), removeFrom('media', type));
		if (filters.hasLinks) add('', 'Has links', () => (state.filters.hasLinks = false));
		for (const code of filters.languages) add('Language', L.languageLabel(code), removeFrom('languages', code));
		if (filters.from !== null || filters.to !== null) {
			const from = filters.from === null ? '' : L.formatUtcDate(filters.from);
			const to = filters.to === null ? '' : L.formatUtcDate(filters.to);
			const range = filters.from !== null && filters.to !== null ? `${from} to ${to}` : filters.from !== null ? `from ${from}` : `to ${to}`;
			add('Posted', range, () => Object.assign(state.filters, { from: null, to: null }));
		}
		return chips;
	}

	function renderResultBar() {
		const total = state.data.items.length;
		els.resultCount.textContent = `${NUMBER.format(state.filtered.length)} of ${plural(total, 'bookmark', 'bookmarks')}`;
		els.noResults.hidden = total === 0 || state.filtered.length > 0;
		els.chips.hidden = state.chips.length === 0;
		renderFiltersToggle();
		const rows = state.chips.map((chip, index) => {
			const button = el('button', 'filter-chip');
			button.type = 'button';
			button.setAttribute('aria-label', `Remove filter: ${chip.name}`);
			const cross = el('span', 'chip-cross', '×');
			cross.setAttribute('aria-hidden', 'true');
			button.append(el('span', '', chip.text), cross);
			listen(button, 'click', () => removeChip(index));
			const item = el('li');
			item.append(button);
			return item;
		});
		if (rows.length > 0) {
			const clear = el('button', 'chips-clear', 'Clear all');
			clear.id = 'chips-clear';
			clear.type = 'button';
			listen(clear, 'click', clearAll);
			const item = el('li');
			item.append(clear);
			rows.push(item);
		}
		els.chips.replaceChildren(...rows);
	}

	// Applies state.filters everywhere: the list, the result line, the chips, and the counts in the panel. `facets` are the
	// counts for these filters when the caller already has them.
	function refreshResults(facets = L.facetCounts(state.data.items, state.filters)) {
		const { items } = state.data;
		state.words = L.searchWords(state.filters.search);
		state.filtered = L.applyFilters(items, state.filters);
		state.facets = facets;
		state.chips = activeChips();
		updatePanel();
		renderResultBar();
		renderList();
	}

	// If the results start above the top of the screen, scrolls up to them.
	function scrollToResultsTop() {
		const top = els.results.getBoundingClientRect().top;
		if (top < 0) window.scrollBy(0, top);
	}

	// The filters changed after the file was shown: show the new results from their top.
	function onFiltersChanged() {
		refreshResults();
		scrollToResultsTop();
	}

	function removeChip(index) {
		state.chips[index].remove();
		syncFields();
		onFiltersChanged();
		const buttons = els.chips.querySelectorAll('.filter-chip');
		(buttons[Math.min(index, buttons.length - 1)] ?? els.resultCount).focus({ preventScroll: true }); // the clicked chip is gone
	}

	function clearAll() {
		clearTimeout(state.searchTimer);
		state.filters = L.emptyFilters();
		els.authorFind.value = '';
		syncFields();
		onFiltersChanged();
		els.resultCount.focus({ preventScroll: true }); // the button that was clicked is gone or disabled
	}

	// ---- the filter panel on narrow screens ---------------------------------------------------------------------------
	// At 880px and below the panel folds behind the "Filters" button, which counts the active filters; wider, it always shows.

	function renderFiltersToggle() {
		const folded = NARROW.matches && !state.filtersOpen;
		els.filters.hidden = folded; // folded means out of the tab order, not just out of sight
		els.filtersToggle.setAttribute('aria-expanded', String(!folded));
		els.filtersToggle.textContent = state.chips.length > 0 ? `Filters (${NUMBER.format(state.chips.length)})` : 'Filters';
	}

	function onFiltersToggle() {
		state.filtersOpen = !state.filtersOpen;
		renderFiltersToggle();
	}

	// The screen crossed 880px (a resize or a rotation). Narrowing while working in the panel keeps it open.
	function onNarrowChange() {
		if (NARROW.matches && els.filters.contains(document.activeElement)) state.filtersOpen = true;
		renderFiltersToggle();
	}

	// ---- panel events -----------------------------------------------------------------------------------------------

	function onFilterChange(event) {
		const input = event.target;
		const filters = state.filters;
		if (input.name === 'folder') {
			filters.folder = input.value === '' ? null : input.value;
		} else if (Object.hasOwn(LIST_FILTERS, input.name)) {
			const key = LIST_FILTERS[input.name];
			const others = filters[key].filter((value) => value !== input.value);
			filters[key] = input.checked ? [...others, input.value] : others;
		} else if (input === els.hasLinks) {
			filters.hasLinks = input.checked;
		} else if (input === els.dateFrom) {
			filters.from = dayOf(input);
		} else if (input === els.dateTo) {
			filters.to = dayOf(input);
		} else {
			return;
		}
		onFiltersChanged();
	}

	// Typing waits for a pause; a burst of keys makes one update. A change that is only whitespace changes nothing and is skipped.
	function onSearchInput() {
		clearTimeout(state.searchTimer);
		state.searchTimer = setTimeout(() => {
			guarded(() => {
				const changed = collapseSpaces(els.search.value) !== collapseSpaces(state.filters.search);
				state.filters.search = els.search.value;
				if (changed) onFiltersChanged();
			});
		}, SEARCH_DELAY_MS);
	}

	// ---- group and sort events --------------------------------------------------------------------------------------

	// Only the list is drawn again: facet counts and chips do not depend on how the results are arranged. The control that
	// was used is not rebuilt, so it keeps focus.
	function onArrangementChanged() {
		renderList();
		scrollToResultsTop();
	}

	function onGroupChange() {
		state.group = els.groupBy.value;
		state.collapsed = new Set(); // closed groups belong to the grouping they were closed in
		onArrangementChanged();
	}

	function onSortChange() {
		state.sort = { key: els.sortBy.value, reversed: false }; // a new key starts in its own direction
		onArrangementChanged();
	}

	function onSortReverse() {
		state.sort.reversed = !state.sort.reversed;
		onArrangementChanged();
	}

	function onCollapseAll() {
		state.collapsed = new Set(state.groups.map((group) => group.key));
		renderList();
	}

	function onExpandAll() {
		state.collapsed = new Set();
		renderList();
	}

	// ---- events -----------------------------------------------------------------------------------------------------

	function bindEvents() {
		listen(els.chooseFile, 'click', () => els.fileInput.click());
		listen(els.fileInput, 'change', () => {
			const file = els.fileInput.files[0];
			if (file) openFile(file);
		});
		listen(els.example, 'click', openExample);
		listen(els.keepFile, 'change', onKeepChange);
		listen(els.forgetFile, 'click', () => {
			forgetStored();
			els.keepFile.focus(); // the Forget button is gone
		});
		listen(els.openSaved, 'click', async () => {
			await openStored();
			if (!els.chooser.hidden) els.chooseFile.focus(); // it was not a usable export: the button is gone
		});
		listen(els.forgetSaved, 'click', () => {
			forgetStored();
			els.chooseFile.focus();
		});
		listen(els.openAnother, 'click', () => {
			state.loadToken += 1;
			showChooser();
			els.chooseFile.focus();
		});
		listen(els.showMore, 'click', renderNextBatch);
		listen(els.filtersToggle, 'click', onFiltersToggle);
		listen(NARROW, 'change', onNarrowChange);
		listen(els.list, 'focusin', onListFocus);
		listen(els.list, 'click', onListClick);
		listen(els.list, 'play', onVideoPlay, true);
		listen(els.filters, 'change', onFilterChange);
		listen(els.search, 'input', onSearchInput);
		listen(els.authorFind, 'input', renderAuthors);
		listen(els.clearFilters, 'click', clearAll);
		listen(els.noResultsClear, 'click', clearAll);
		listen(els.groupBy, 'change', onGroupChange);
		listen(els.sortBy, 'change', onSortChange);
		listen(els.sortReverse, 'click', onSortReverse);
		listen(els.collapseAll, 'click', onCollapseAll);
		listen(els.expandAll, 'click', onExpandAll);
		bindDragAndDrop();

		if ('IntersectionObserver' in window) {
			// Where the list end is is read now, not taken from the entry: the entry can be a frame old, and a click or a key repeat
			// that closed or opened a group in that frame has moved the end far away, so it would add a batch nobody asked for.
			const observer = new IntersectionObserver(
				() => {
					if (hasMoreRows() && listEndIsNear()) guarded(renderNextBatch);
				},
				{ rootMargin: `0px 0px ${LIST_END_REACH}px 0px` },
			);
			observer.observe(els.listEnd);
			state.clamps.observer = new IntersectionObserver((entries) => guarded(() => onRowsNear(entries)), { rootMargin: CLAMP_REACH });
			state.media.gifs = new IntersectionObserver((entries) => guarded(() => onGifsSeen(entries)), { threshold: [0, GIF_PLAYS_AT] });
		}
		if ('ResizeObserver' in window) new ResizeObserver((entries) => guarded(() => onListResize(entries))).observe(els.list);
	}

	// A file dropped anywhere on the page is opened; the drop zone lights up while one is dragged over the page.
	function bindDragAndDrop() {
		const carriesFiles = (event) => event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files');
		const setDragging = (on) => els.dropZone.classList.toggle('dragging', on);
		let depth = 0;

		document.addEventListener('dragenter', (event) => {
			if (!carriesFiles(event)) return;
			depth += 1;
			setDragging(true);
		});
		document.addEventListener('dragleave', () => {
			depth = Math.max(0, depth - 1);
			if (depth === 0) setDragging(false);
		});
		document.addEventListener('dragover', (event) => {
			if (!carriesFiles(event)) return;
			event.preventDefault();
			event.dataTransfer.dropEffect = 'copy';
			setDragging(true);
		});
		document.addEventListener('drop', (event) => {
			if (!carriesFiles(event)) return;
			event.preventDefault();
			depth = 0;
			setDragging(false);
			const file = event.dataTransfer.files[0];
			if (file) openFile(file);
		});
	}

	// ---- theme ------------------------------------------------------------------------------------------------------

	// The page has three themes (styles.css). Until the person picks one, there is no data-theme on <html> and the system
	// setting decides. The pick is kept in the browser's local storage; a page that may not use storage (file:// in some
	// browsers, a sandbox, a full disk) still switches theme, only for as long as it stays open, so a failing read or write
	// is never reported.

	function storedTheme() {
		try {
			const value = window.localStorage.getItem(THEME_KEY);
			return THEMES.includes(value) ? value : 'system';
		} catch {
			return 'system';
		}
	}

	function keepTheme(choice) {
		try {
			if (choice === 'system') window.localStorage.removeItem(THEME_KEY);
			else window.localStorage.setItem(THEME_KEY, choice);
		} catch {
			// not kept: the choice holds until the page is closed
		}
	}

	// `choice` is "system" or one of THEMES; anything else counts as "system".
	function showTheme(choice) {
		if (THEMES.includes(choice)) document.documentElement.setAttribute('data-theme', choice);
		else document.documentElement.removeAttribute('data-theme');
	}

	function onThemeChange() {
		const choice = THEMES.includes(els.theme.value) ? els.theme.value : 'system';
		showTheme(choice);
		keepTheme(choice);
	}

	// Every picture, poster and video is asked for from another site, which must not be told which page asked. An <img> can say so
	// for itself (makeImage); a <video> cannot, because it has no referrerPolicy that a browser reads, so the page says it once for all.
	function noReferrer() {
		if (document.querySelector('meta[name="referrer"]') !== null) return;
		const meta = document.createElement('meta');
		meta.name = 'referrer';
		meta.content = 'no-referrer';
		document.head.append(meta);
	}

	// One <option> per key, named by `labels`.
	function fillSelect(select, keys, labels) {
		select.replaceChildren(
			...keys.map((key) => {
				const option = el('option', '', labels[key]);
				option.value = key;
				return option;
			}),
		);
	}

	function init() {
		const theme = storedTheme();
		showTheme(theme); // first of all, so the first paint is in the theme the person chose
		noReferrer();
		const ids = {
			theme: 'theme',
			chooser: 'chooser',
			dropZone: 'drop-zone',
			chooseFile: 'choose-file',
			fileInput: 'file-input',
			example: 'example',
			savedFile: 'saved-file',
			openSaved: 'open-saved',
			forgetSaved: 'forget-saved',
			loadMessage: 'load-message',
			viewer: 'viewer',
			viewerTitle: 'viewer-title',
			exampleLabel: 'example-label',
			embeddedLabel: 'embedded-label',
			summary: 'summary',
			openAnother: 'open-another',
			keep: 'keep',
			keepFile: 'keep-file',
			keepStatus: 'keep-status',
			forgetFile: 'forget-file',
			partialBanner: 'partial-banner',
			notices: 'notices',
			empty: 'empty',
			layout: 'layout',
			filtersToggle: 'filters-toggle',
			filters: 'filters',
			search: 'search',
			folderOptions: 'folder-options',
			authorFind: 'author-find',
			authorOptions: 'author-options',
			authorNote: 'author-note',
			kindOptions: 'kind-options',
			mediaOptions: 'media-options',
			hasLinks: 'has-links',
			languageOptions: 'language-options',
			dateFrom: 'date-from',
			dateTo: 'date-to',
			clearFilters: 'clear-filters',
			results: 'results',
			resultCount: 'result-count',
			groupBy: 'group-by',
			sortBy: 'sort-by',
			sortReverse: 'sort-reverse',
			groupActions: 'group-actions',
			collapseAll: 'collapse-all',
			expandAll: 'expand-all',
			groupNote: 'group-note',
			chips: 'chips',
			noResults: 'no-results',
			noResultsClear: 'no-results-clear',
			list: 'list',
			listEnd: 'list-end',
			showMore: 'show-more',
		};
		for (const [key, id] of Object.entries(ids)) els[key] = $(id);
		els.theme.value = theme;
		els.theme.addEventListener('change', onThemeChange); // not through listen(): this draws nothing and cannot fail
		els.viewerTitle.tabIndex = -1;
		fillSelect(els.groupBy, L.GROUP_KEYS, GROUP_LABELS);
		fillSelect(els.sortBy, L.SORT_KEYS, SORT_LABELS);
		state.options.kind = buildOptions(els.kindOptions, 'checkbox', 'kind', KIND_OPTIONS.map(([value, text]) => ({ value, text })));
		state.options.media = buildOptions(els.mediaOptions, 'checkbox', 'media', MEDIA_OPTIONS.map(([value, text]) => ({ value, text })));
		bindEvents();
		if (openEmbedded()) noteStored(); // the file in this page is shown, not one that was kept
		else openStored(); // if a file was kept, it opens as soon as it is read
	}

	init();
})();
