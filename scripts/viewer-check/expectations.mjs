// What the page should show, worked out here in Node from logic.js on the same synthetic exports (never by reading the
// page back), and the plain assertion the checks use.
import { loadLogic } from '../../test-helpers/load-logic.js';
import { BIG_DATA, SMALL_DATA } from './fixtures.mjs';

export const logic = loadLogic(); // the checks work out what the page should show with logic.js, in Node, not by reading the page back

export function assert(condition, message) {
	if (!condition) throw new Error(message);
}

export const number = (value) => value.toLocaleString('en');
export const filtersWith = (changes = {}) => ({ ...logic.emptyFilters(), ...changes });
export const fold = (value) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const handleOf = (bookmark) => (bookmark.retweetedTweet ?? bookmark).tweetBy.userName.toLowerCase();
export const postTime = (bookmark) => Date.parse((bookmark.retweetedTweet ?? bookmark).createdAt);
export const sameList = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// What the page should show for a set of filters, worked out here from logic.js on the same export.
export function expectedFor(filters, data = BIG_DATA) {
	const shown = logic.applyFilters(data.items, filters);
	return {
		shown: shown.length,
		total: data.items.length,
		ids: logic.sortItems(shown, 'bookmarked').slice(0, 100).map((item) => String(item.id)),
		facets: logic.facetCounts(data.items, filters),
	};
}

export const GROUP_LABELS = [['none', 'None'], ['folder', 'Folder'], ['author', 'Author'], ['month', 'Month'], ['language', 'Language'], ['domain', 'Link domain']];
export const SORT_LABELS = [['bookmarked', 'Bookmarked'], ['date', 'Post date'], ['likes', 'Likes'], ['views', 'Views'], ['author', 'Author']];
const NEWEST = ['Newest first', 'Oldest first'];
const MOST = ['Most first', 'Fewest first'];
export const DIRECTION_LABELS = { bookmarked: NEWEST, date: NEWEST, likes: MOST, views: MOST, author: ['A to Z', 'Z to A'] };
export const FOLDER_NOTE = 'A bookmark in more than one folder is listed under each of them, so group counts can add up to more than the total.';
export const BATCH = 100;

// The groups the page should show, worked out from logic.js: filter, then sort, then group.
export function expectedGroups({ filters = filtersWith(), sort = 'bookmarked', reversed = false, group = 'none', data = BIG_DATA } = {}) {
	const sorted = logic.sortItems(logic.applyFilters(data.items, filters), sort, reversed);
	return logic.groupItems(sorted, group, data.folders).map((entry) => ({ key: entry.key, label: entry.label, count: entry.items.length, ids: entry.items.map((item) => String(item.id)) }));
}

// What the list holds after `budget` rows have been asked for, from the rule alone: groups are walked in order, a group's
// header is drawn when the walk reaches it, a collapsed group is a header with no rows and costs nothing from the budget.
export function expectedBatch(groups, { collapsed = new Set(), budget = BATCH } = {}) {
	const headers = [];
	const rows = [];
	let left = budget;
	for (const group of groups) {
		if (left <= 0) break;
		const closed = collapsed.has(group.key);
		const shown = closed ? [] : group.ids.slice(0, left);
		headers.push({ label: group.label, count: group.count, expanded: !closed });
		rows.push(shown);
		left -= shown.length;
	}
	return { headers, rows, total: rows.reduce((sum, ids) => sum + ids.length, 0) };
}

const summaryOf = (data) => {
	const bookmarks = data.items.length;
	const folders = data.folders.length;
	return `${number(bookmarks)} ${bookmarks === 1 ? 'bookmark' : 'bookmarks'} · ${folders} ${folders === 1 ? 'folder' : 'folders'} · exported ${logic.formatUtcDate(data.meta.exportedAt)}`;
};
export const BIG_SUMMARY = summaryOf(BIG_DATA);
export const SMALL_SUMMARY = summaryOf(SMALL_DATA);
