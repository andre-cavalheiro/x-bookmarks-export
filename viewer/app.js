// The viewer's DOM layer: loading a file, the header, and the bookmark list. All the data work is done by
// BookmarkLogic (logic.js); this file only turns its results into elements. Nothing from a file or from the example
// data is ever put on the page as markup: text goes in with textContent or text nodes, and the only links are
// https:// addresses that BookmarkLogic.linkify found.
(function () {
	'use strict';

	const L = globalThis.BookmarkLogic;
	const BATCH_SIZE = 100; // rows added to the list at a time
	const MAX_IMAGE_FAILURES = 5; // after this many avatar failures in a row, stop trying images
	const CLAMP_CANDIDATE_LENGTH = 160; // shorter texts with few line breaks cannot reach six lines
	const NUMBER = new Intl.NumberFormat('en');

	const state = {
		data: null, // the loaded export, from BookmarkLogic.loadExport
		isExample: false,
		folderNames: new Map(), // folder id (string) -> name
		groups: [], // what the list shows, from BookmarkLogic.groupItems
		cursor: { group: 0, item: 0 }, // the next item to render
		rowsHost: null, // where rows of the current group go
		loadToken: 0, // so a slow read of an older file cannot replace a newer one
		images: { failures: 0, disabled: false },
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

	const plural = (count, one, many) => `${NUMBER.format(count)} ${count === 1 ? one : many}`;
	const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
	const asString = (value) => (typeof value === 'string' ? value : '');

	// The value itself when it is exactly one https:// link as linkify sees it, else null. Every href and image src on
	// the page goes through linkify this way.
	function httpsUrl(value) {
		if (typeof value !== 'string') return null;
		const segments = L.linkify(value);
		return segments.length === 1 && segments[0].type === 'link' && segments[0].value === value ? value : null;
	}

	// "1.2k", "3.4M": one decimal below 100 of a unit, none above.
	function compactNumber(value) {
		if (value < 1000) return NUMBER.format(value);
		for (const [size, suffix] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']]) {
			const scaled = value / size;
			const rounded = scaled >= 99.95 ? Math.round(scaled) : Math.round(scaled * 10) / 10;
			if (rounded >= 1) return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}${suffix}`;
		}
		return NUMBER.format(value);
	}

	// Up to two letters: the first letters of the first two words of the name, else the handle's first letter, else "?".
	function initials(name, handle) {
		const words = name.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
		const letters = words.slice(0, 2).map((word) => [...word.replace(/^[^\p{L}\p{N}]+/u, '')][0]);
		if (letters.length > 0) return letters.join('').toUpperCase();
		return handle !== '' ? [...handle][0].toUpperCase() : '?';
	}

	// A hue from 0 to 359 that is always the same for the same handle.
	function hueOf(handle) {
		let hash = 0;
		for (const character of handle) hash = (Math.imul(hash, 31) + character.codePointAt(0)) | 0;
		return Math.abs(hash) % 360;
	}

	// Puts text on the page as text nodes, with https:// addresses as links.
	function appendLinkified(parent, text) {
		for (const segment of L.linkify(text)) {
			if (segment.type === 'link') {
				const link = el('a', 'text-link', segment.value);
				link.href = segment.value;
				link.target = '_blank';
				link.rel = 'noopener noreferrer';
				parent.append(link);
			} else {
				parent.append(document.createTextNode(segment.value));
			}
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
		openParsed(parsed, false);
	}

	function openExample() {
		state.loadToken += 1;
		openParsed(globalThis.BookmarkExample, true);
	}

	function openParsed(parsed, isExample) {
		const result = L.loadExport(parsed);
		if (!result.ok) {
			showMessage(result.message);
			return;
		}
		const { data } = result;
		const entries = parsed.bookmarks.length;
		if (data.items.length === 0 && entries > 0) {
			const reason = `None of the ${NUMBER.format(entries)} entries in this file could be read, so it doesn't look like an export from x-bookmarks-export.`;
			showMessage([reason, ...data.meta.warnings].join(' '));
			return;
		}
		state.data = data;
		state.isExample = isExample;
		state.folderNames = new Map();
		for (const folder of data.folders) {
			const id = typeof folder.id === 'string' || typeof folder.id === 'number' ? String(folder.id) : null;
			if (id !== null && typeof folder.name === 'string' && folder.name.trim() !== '' && !state.folderNames.has(id)) state.folderNames.set(id, folder.name);
		}
		showViewer();
	}

	// Back to the chooser, with a message saying what went wrong.
	function showMessage(text) {
		showChooser();
		els.loadMessage.textContent = text;
		els.loadMessage.hidden = false;
	}

	function showChooser() {
		state.data = null;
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
		renderList();
		window.scrollTo(0, 0);
		els.viewerTitle.focus({ preventScroll: true });
	}

	// ---- header -----------------------------------------------------------------------------------------------------

	function renderHeader() {
		const { meta, folders, items } = state.data;
		els.exampleLabel.hidden = !state.isExample;
		const parts = [plural(items.length, 'bookmark', 'bookmarks'), plural(folders.length, 'folder', 'folders')];
		const exported = L.formatUtcDate(meta.exportedAt);
		if (exported !== '') parts.push(`exported ${exported}`);
		els.summary.textContent = parts.join(' · ');

		els.partialBanner.hidden = meta.complete;
		if (!meta.complete) {
			const firstError = meta.errors.length > 0 ? asString(meta.errors[0].message).trim() : '';
			els.partialBanner.textContent = ['This is a partial export. X cut it short, so some bookmarks are missing.', firstError].filter(Boolean).join(' ');
		}

		els.notices.replaceChildren(...meta.warnings.map((warning) => el('p', 'notice', warning)));

		els.empty.hidden = items.length > 0;
		els.empty.textContent = items.length > 0 ? '' : 'This export has no bookmarks. If you expected some, run x-bookmarks-export again and open the new file.';
	}

	// ---- list -------------------------------------------------------------------------------------------------------

	function clearList() {
		state.groups = [];
		state.cursor = { group: 0, item: 0 };
		state.rowsHost = null;
		els.list.replaceChildren();
		els.listEnd.hidden = true;
	}

	function renderList() {
		clearList();
		const sorted = L.sortItems(state.data.items, 'bookmarked');
		state.groups = L.groupItems(sorted, 'none', state.data.folders);
		renderNextBatch();
	}

	const hasMoreRows = () => state.cursor.group < state.groups.length;

	// Adds up to BATCH_SIZE rows, opening group sections as it reaches them.
	function renderNextBatch() {
		const added = [];
		while (added.length < BATCH_SIZE && hasMoreRows()) {
			const group = state.groups[state.cursor.group];
			if (state.cursor.item === 0) state.rowsHost = appendGroup(group);
			const rows = [];
			while (added.length + rows.length < BATCH_SIZE && state.cursor.item < group.items.length) {
				rows.push(renderRow(group.items[state.cursor.item]));
				state.cursor.item += 1;
			}
			state.rowsHost.append(...rows);
			added.push(...rows);
			if (state.cursor.item >= group.items.length) state.cursor = { group: state.cursor.group + 1, item: 0 };
		}
		settleClamps(added);
		els.listEnd.hidden = !hasMoreRows();
	}

	// A section for a group; it gets a heading only when the group has a name (grouping is on).
	function appendGroup(group) {
		const section = el('section', 'group');
		if (group.key !== '') {
			const heading = el('h2', 'group-title', group.label);
			heading.append(' ', el('span', 'group-count', NUMBER.format(group.items.length)));
			section.append(heading);
		}
		const rows = el('div', 'group-rows');
		section.append(rows);
		els.list.append(section);
		return rows;
	}

	// ---- rows -------------------------------------------------------------------------------------------------------

	function renderRow(item) {
		const x = item.x;
		const row = el('article', 'bookmark');
		row.dataset.id = String(item.id);
		if (x.kinds.includes('repost')) row.append(el('p', 'repost-label', 'Reposted'));
		row.append(renderByline(item), renderText(x.text, 'post-body'));
		if (isObject(x.post.quoted)) row.append(renderQuoted(x.post.quoted));
		const badges = renderBadges(item);
		if (badges.childElementCount > 0) row.append(badges);
		const counts = renderCounts(x.post);
		if (counts.childElementCount > 0) row.append(counts);
		return row;
	}

	function renderByline(item) {
		const x = item.x;
		const tweetBy = isObject(x.post.tweetBy) ? x.post.tweetBy : {};
		const userName = asString(tweetBy.userName);
		const byline = el('header', 'byline');
		byline.append(renderAvatar(x.authorName, x.handle, tweetBy.profileImage));

		const who = el('div', 'who');
		who.append(el('span', 'author-name', x.authorName || 'Unknown author'));
		if (userName !== '' && L.normalize(userName) !== L.normalize(x.authorName)) who.append(el('span', 'handle', `@${userName}`));
		if (x.ts !== null) {
			const time = el('time', 'post-date', L.formatUtcDate(x.ts));
			time.dateTime = new Date(x.ts).toISOString();
			who.append(time);
		}
		byline.append(who);

		const url = httpsUrl(x.post.url) ?? httpsUrl(item.url);
		if (url !== null) {
			const open = el('a', 'open-link', 'Open on X');
			open.href = url;
			open.target = '_blank';
			open.rel = 'noopener noreferrer';
			open.setAttribute('aria-label', `Open on X: post by ${x.authorName || 'unknown author'}`);
			byline.append(open);
		}
		return byline;
	}

	// Initials on a coloured disc; the real picture goes on top if it loads. Pictures from other sites are blocked in
	// some places (such as inside Claude), so after a few failures in a row no more are tried.
	function renderAvatar(name, handle, imageUrl) {
		const avatar = el('span', 'avatar', initials(name, handle));
		avatar.setAttribute('aria-hidden', 'true');
		avatar.style.setProperty('--avatar-hue', String(hueOf(handle)));
		const src = httpsUrl(imageUrl);
		if (src !== null && !state.images.disabled) {
			const image = document.createElement('img');
			image.alt = '';
			image.decoding = 'async';
			image.referrerPolicy = 'no-referrer';
			image.addEventListener('load', onAvatarLoad);
			image.addEventListener('error', onAvatarError);
			image.src = src;
			avatar.append(image);
		}
		return avatar;
	}

	function onAvatarLoad() {
		state.images.failures = 0;
	}

	function onAvatarError(event) {
		event.currentTarget.remove();
		state.images.failures += 1;
		if (state.images.failures >= MAX_IMAGE_FAILURES) state.images.disabled = true;
	}

	// The post text, clamped to about six lines when it may be longer, with a "Show more" toggle that settleClamps
	// reveals only when the text really overflows.
	function renderText(text, className) {
		const body = el('div', className);
		const paragraph = el('p', 'post-text');
		appendLinkified(paragraph, text);
		body.append(paragraph);
		const lineBreaks = text.split('\n').length - 1;
		if (text.length > CLAMP_CANDIDATE_LENGTH || lineBreaks >= 5) {
			paragraph.classList.add('clamped');
			const toggle = el('button', 'text-toggle', 'Show more');
			toggle.type = 'button';
			toggle.hidden = true;
			toggle.setAttribute('aria-expanded', 'false');
			toggle.addEventListener('click', onToggleText);
			body.append(toggle);
		}
		return body;
	}

	// Once rows are in the page: keep the clamp (and show the toggle) only where the text really overflows.
	// All measuring happens before any change, so the page is laid out once per batch rather than once per post.
	function settleClamps(rows) {
		const paragraphs = rows.flatMap((row) => [...row.querySelectorAll('.post-text.clamped')]);
		const overflowing = paragraphs.map((paragraph) => paragraph.scrollHeight > paragraph.clientHeight + 2);
		paragraphs.forEach((paragraph, i) => {
			if (overflowing[i]) paragraph.nextElementSibling.hidden = false;
			else paragraph.classList.remove('clamped');
		});
	}

	function onToggleText(event) {
		const toggle = event.currentTarget;
		const expanded = toggle.getAttribute('aria-expanded') !== 'true';
		toggle.previousElementSibling.classList.toggle('clamped', !expanded);
		toggle.setAttribute('aria-expanded', String(expanded));
		toggle.textContent = expanded ? 'Show less' : 'Show more';
	}

	// The quoted post, one level deep: its author and text. A quote inside it is not expanded.
	function renderQuoted(quoted) {
		const box = el('div', 'quoted');
		const tweetBy = isObject(quoted.tweetBy) ? quoted.tweetBy : {};
		const userName = asString(tweetBy.userName);
		const name = asString(tweetBy.fullName).trim();
		const by = el('p', 'quoted-by');
		if (name !== '') by.append(el('span', 'author-name', name));
		if (userName !== '') by.append(el('span', 'handle', `@${userName}`));
		if (by.childElementCount === 0) by.append(el('span', 'author-name', 'Quoted post'));
		box.append(by, renderText(asString(quoted.fullText), 'quoted-body'));
		return box;
	}

	const MEDIA_LABELS = [
		['photo', 'photo', 'photos'],
		['video', 'video', 'videos'],
		['gif', 'GIF', 'GIFs'],
	];

	function renderBadges(item) {
		const x = item.x;
		const badges = el('div', 'badges');
		const media = Array.isArray(x.post.media) ? x.post.media : [];
		for (const [type, one, many] of MEDIA_LABELS) {
			const count = media.filter((entry) => isObject(entry) && typeof entry.type === 'string' && entry.type.toLowerCase() === type).length;
			if (count > 0) badges.append(el('span', 'badge', plural(count, one, many)));
		}
		if (x.domain !== null) badges.append(el('span', 'badge domain', x.domain));
		const seen = new Set();
		for (const id of x.folderIds) {
			if (typeof id !== 'string' && typeof id !== 'number') continue;
			const key = String(id);
			if (seen.has(key)) continue;
			seen.add(key);
			const chip = el('span', 'chip folder-chip', state.folderNames.get(key) ?? key);
			chip.title = 'Folder';
			badges.append(chip);
		}
		return badges;
	}

	const COUNT_FIELDS = [
		['likeCount', 'like', 'likes'],
		['retweetCount', 'repost', 'reposts'],
		['replyCount', 'reply', 'replies'],
		['viewCount', 'view', 'views'],
	];

	// Engagement counts in words with compact numbers; a screen reader hears the exact number.
	function renderCounts(post) {
		const counts = el('p', 'counts');
		for (const [field, one, many] of COUNT_FIELDS) {
			const value = post[field];
			if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
			const exact = plural(value, one, many);
			const count = el('span', 'count');
			const shown = el('span', '', `${compactNumber(value)} ${value === 1 ? one : many}`);
			if (shown.textContent !== exact) {
				shown.setAttribute('aria-hidden', 'true');
				count.title = exact;
				count.append(shown, el('span', 'visually-hidden', exact));
			} else {
				count.append(shown);
			}
			counts.append(count);
		}
		return counts;
	}

	// ---- events -----------------------------------------------------------------------------------------------------

	function bindEvents() {
		els.chooseFile.addEventListener('click', () => els.fileInput.click());
		els.fileInput.addEventListener('change', () => {
			const file = els.fileInput.files[0];
			if (file) openFile(file);
		});
		els.example.addEventListener('click', openExample);
		els.openAnother.addEventListener('click', () => {
			state.loadToken += 1;
			showChooser();
			els.chooseFile.focus();
		});
		els.showMore.addEventListener('click', renderNextBatch);
		bindDragAndDrop();

		if ('IntersectionObserver' in window) {
			const observer = new IntersectionObserver(
				(entries) => {
					if (entries.some((entry) => entry.isIntersecting) && hasMoreRows()) renderNextBatch();
				},
				{ rootMargin: '0px 0px 600px 0px' },
			);
			observer.observe(els.listEnd);
		}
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

	function init() {
		const ids = {
			chooser: 'chooser',
			dropZone: 'drop-zone',
			chooseFile: 'choose-file',
			fileInput: 'file-input',
			example: 'example',
			loadMessage: 'load-message',
			viewer: 'viewer',
			viewerTitle: 'viewer-title',
			exampleLabel: 'example-label',
			summary: 'summary',
			openAnother: 'open-another',
			partialBanner: 'partial-banner',
			notices: 'notices',
			empty: 'empty',
			list: 'list',
			listEnd: 'list-end',
			showMore: 'show-more',
		};
		for (const [key, id] of Object.entries(ids)) els[key] = $(id);
		els.viewerTitle.tabIndex = -1;
		bindEvents();
	}

	init();
})();
