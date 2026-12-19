// Walks through a cursor-paginated X endpoint until everything has been fetched.
//
// Rettiwt's CLI returns a single page per call; this is the loop it doesn't have.
// It never throws: on failure it returns what it collected so far, so the caller can still save a partial export.

const DEFAULT_RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 180_000, 300_000];

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Worth retrying: rate limits (429), X's random 404s, timeouts, server errors, and network errors with no status. */
function isRetryable(error) {
	const status = error?.status;
	if (typeof status !== 'number') return true;
	if (status >= 500) return true;
	return status === 404 || status === 408 || status === 429;
}

/**
 * @template T
 * @param {(cursor?: string) => Promise<{ list: T[], next?: string }>} fetchPage
 * @param {object} options
 * @param {(item: T) => string} options.keyOf  Identifies an item, so repeats can be dropped.
 * @param {number} [options.pageDelayMs]       Pause between pages, to stay gentle with X.
 * @param {number} [options.maxPages]          Safety stop.
 * @param {number} [options.maxEmptyPages]     Stop after this many pages in a row with nothing new.
 * @param {number[]} [options.retryDelaysMs]   How long to wait before each retry; its length is the retry count.
 * @param {(info: { pageNumber: number, newItems: number, totalItems: number }) => void} [options.onPage]
 * @param {(info: { attempt: number, delayMs: number, error: Error }) => void} [options.onRetry]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @returns {Promise<{ items: T[], complete: boolean, error?: Error }>}
 */
export async function collectAll(fetchPage, options) {
	const {
		keyOf,
		pageDelayMs = 0,
		maxPages = 1000,
		maxEmptyPages = 2,
		retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
		onPage,
		onRetry,
		sleep = defaultSleep,
	} = options;

	const items = [];
	const seen = new Set();

	async function fetchWithRetries(cursor) {
		for (let attempt = 0; ; attempt++) {
			try {
				return await fetchPage(cursor);
			} catch (error) {
				const delayMs = retryDelaysMs[attempt];
				if (!isRetryable(error) || delayMs === undefined) throw error;
				onRetry?.({ attempt: attempt + 1, delayMs, error });
				await sleep(delayMs);
			}
		}
	}

	let cursor;
	let pageNumber = 0;
	let emptyPagesInARow = 0;

	try {
		for (;;) {
			if (pageNumber >= maxPages) {
				return { items, complete: false, error: new Error(`Stopped at the page limit (${maxPages} pages).`) };
			}
			if (pageNumber > 0 && pageDelayMs > 0) await sleep(pageDelayMs);

			const page = await fetchWithRetries(cursor);
			pageNumber++;

			let newItems = 0;
			for (const entry of page.list) {
				const key = keyOf(entry);
				if (seen.has(key)) continue;
				seen.add(key);
				items.push(entry);
				newItems++;
			}
			onPage?.({ pageNumber, newItems, totalItems: items.length });

			// Rettiwt silently skips tweets it can't read (deleted, unavailable), so a page can come back
			// empty while more pages remain. Only give up after several such pages in a row.
			emptyPagesInARow = newItems === 0 ? emptyPagesInARow + 1 : 0;

			const next = page.next;
			if (!next || next === cursor || emptyPagesInARow >= maxEmptyPages) {
				return { items, complete: true };
			}
			cursor = next;
		}
	} catch (error) {
		return { items, complete: false, error };
	}
}
