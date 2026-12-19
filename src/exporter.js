// Fetches every bookmark plus the user's bookmark folders, and combines them into one JSON-friendly object.
//
// X's "all bookmarks" list doesn't say which folder a bookmark is in, so we also read each folder's own list
// and match the two up by tweet id.

import { collectAll } from './collect.js';

export const SCHEMA_VERSION = 1;

/**
 * @param {object} options
 * @param {object} options.user Rettiwt's `rettiwt.user` service.
 * @param {number} [options.pageSize]
 * @param {number} [options.pageDelayMs]
 * @param {number[]} [options.retryDelaysMs]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {(info: object) => void} [options.onProgress]  Called after every page: { stage, label, pageNumber, newItems, totalItems }.
 * @param {(info: object) => void} [options.onRetry]     Called before waiting to retry: { stage, label, attempt, delayMs, error }.
 * @param {() => Date} [options.now]
 * @param {string} [options.toolVersion]
 * @param {string} [options.rettiwtVersion]
 */
export async function exportBookmarks({
	user,
	pageSize = 100,
	pageDelayMs = 0,
	retryDelaysMs,
	sleep,
	onProgress,
	onRetry,
	now = () => new Date(),
	toolVersion = 'unknown',
	rettiwtVersion = 'unknown',
}) {
	const errors = [];

	/** Collects one paginated list; if it fails, notes the error and returns what it got. */
	async function collect(stage, label, fetchPage, keyOf) {
		const result = await collectAll(fetchPage, {
			keyOf,
			pageDelayMs,
			retryDelaysMs,
			sleep,
			onPage: (info) => onProgress?.({ stage, label, ...info }),
			onRetry: (info) => onRetry?.({ stage, label, ...info }),
		});
		if (!result.complete) {
			errors.push({ stage, message: result.error.message, status: result.error.status });
		}
		return result;
	}

	const tweetId = (tweet) => tweet.id;
	const bookmarks = await collect('bookmarks', 'Bookmarks', (cursor) => user.bookmarks(pageSize, cursor), tweetId);

	const folders = [];
	const folderIdsByTweet = new Map();
	const folderOnlyTweets = [];

	// If the main list failed, X is probably rate-limiting us; don't pile more requests on.
	if (bookmarks.complete) {
		const folderList = await collect('folders', 'Folder list', (cursor) => user.bookmarkFolders(cursor), (folder) => folder.id);

		const knownTweets = new Set(bookmarks.items.map(tweetId));
		for (const folder of folderList.items) {
			const contents = await collect(
				`folder:${folder.id}`,
				`Folder "${folder.name}"`,
				(cursor) => user.bookmarkFolderTweets(folder.id, pageSize, cursor),
				tweetId,
			);
			folders.push({ id: folder.id, name: folder.name, bookmarkCount: contents.items.length });

			for (const tweet of contents.items) {
				folderIdsByTweet.set(tweet.id, [...(folderIdsByTweet.get(tweet.id) ?? []), folder.id]);
				if (!knownTweets.has(tweet.id)) {
					knownTweets.add(tweet.id);
					folderOnlyTweets.push(tweet);
				}
			}
			if (!contents.complete) break;
		}
	}

	return {
		schemaVersion: SCHEMA_VERSION,
		complete: errors.length === 0,
		exportedAt: now().toISOString(),
		source: { tool: 'x-bookmarks-export', toolVersion, rettiwtVersion },
		errors,
		folders,
		bookmarks: [...bookmarks.items, ...folderOnlyTweets].map((tweet, position) => ({
			position,
			folderIds: folderIdsByTweet.get(tweet.id) ?? [],
			...tweet.toJSON(),
		})),
	};
}
