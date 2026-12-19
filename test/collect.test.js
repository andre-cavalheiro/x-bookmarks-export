import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectAll } from '../src/collect.js';

const item = (id) => ({ id });
const page = (ids, next = '') => ({ list: ids.map(item), next });
const failure = (status, message = 'boom') => Object.assign(new Error(message), { status });

/** A fetchPage that plays back scripted pages/errors and remembers which cursors it was asked for. */
function scripted(steps) {
	const queue = [...steps];
	const cursors = [];
	const fetchPage = async (cursor) => {
		cursors.push(cursor);
		const step = queue.shift();
		if (!step) throw new Error('asked for more pages than were scripted');
		if (step instanceof Error) throw step;
		return step;
	};
	return { fetchPage, cursors };
}

/** A sleep that records the delays it was asked for instead of waiting. */
function fakeSleep() {
	const delays = [];
	return { sleep: async (ms) => void delays.push(ms), delays };
}

const options = (sleep, extra = {}) => ({ keyOf: (x) => x.id, sleep, retryDelaysMs: [10, 20, 30], ...extra });

test('follows cursors page by page until X stops returning one', async () => {
	const { fetchPage, cursors } = scripted([page(['a', 'b'], 'c1'), page(['c'], 'c2'), page(['d'], '')]);
	const { sleep } = fakeSleep();

	const result = await collectAll(fetchPage, options(sleep));

	assert.deepEqual(result.items.map((x) => x.id), ['a', 'b', 'c', 'd']);
	assert.deepEqual(cursors, [undefined, 'c1', 'c2']);
	assert.equal(result.complete, true);
});

test('stops when the cursor stops changing', async () => {
	const { fetchPage, cursors } = scripted([page(['a'], 'c1'), page(['b'], 'c1')]);
	const { sleep } = fakeSleep();

	const result = await collectAll(fetchPage, options(sleep));

	assert.deepEqual(result.items.map((x) => x.id), ['a', 'b']);
	assert.deepEqual(cursors, [undefined, 'c1']);
	assert.equal(result.complete, true);
});

test('keeps only the first copy of an item that shows up twice', async () => {
	const { fetchPage } = scripted([page(['a', 'b'], 'c1'), page(['b', 'c'], '')]);
	const { sleep } = fakeSleep();

	const result = await collectAll(fetchPage, options(sleep));

	assert.deepEqual(result.items.map((x) => x.id), ['a', 'b', 'c']);
});

test('keeps going past one empty page, because Rettiwt silently drops deleted tweets', async () => {
	const { fetchPage } = scripted([page(['a'], 'c1'), page([], 'c2'), page(['b'], '')]);
	const { sleep } = fakeSleep();

	const result = await collectAll(fetchPage, options(sleep));

	assert.deepEqual(result.items.map((x) => x.id), ['a', 'b']);
	assert.equal(result.complete, true);
});

test('stops after two empty pages in a row', async () => {
	const { fetchPage, cursors } = scripted([page(['a'], 'c1'), page([], 'c2'), page([], 'c3'), page(['never'], '')]);
	const { sleep } = fakeSleep();

	const result = await collectAll(fetchPage, options(sleep));

	assert.deepEqual(result.items.map((x) => x.id), ['a']);
	assert.deepEqual(cursors, [undefined, 'c1', 'c2']);
	assert.equal(result.complete, true);
});

test('waits between pages, but not before the first one', async () => {
	const { fetchPage } = scripted([page(['a'], 'c1'), page(['b'], 'c2'), page(['c'], '')]);
	const { sleep, delays } = fakeSleep();

	await collectAll(fetchPage, options(sleep, { pageDelayMs: 50 }));

	assert.deepEqual(delays, [50, 50]);
});

test('retries a rate-limited request with growing delays, then carries on', async () => {
	const { fetchPage, cursors } = scripted([page(['a'], 'c1'), failure(429), failure(429), page(['b'], '')]);
	const { sleep, delays } = fakeSleep();
	const retries = [];

	const result = await collectAll(fetchPage, options(sleep, { onRetry: (info) => retries.push(info.delayMs) }));

	assert.deepEqual(result.items.map((x) => x.id), ['a', 'b']);
	assert.deepEqual(cursors, [undefined, 'c1', 'c1', 'c1']);
	assert.deepEqual(delays, [10, 20]);
	assert.deepEqual(retries, [10, 20]);
	assert.equal(result.complete, true);
});

test('retries network errors that have no HTTP status', async () => {
	const { fetchPage } = scripted([new Error('socket hang up'), page(['a'], '')]);
	const { sleep, delays } = fakeSleep();

	const result = await collectAll(fetchPage, options(sleep));

	assert.deepEqual(result.items.map((x) => x.id), ['a']);
	assert.deepEqual(delays, [10]);
});

test('gives up after the last retry and hands back what it already has', async () => {
	const { fetchPage } = scripted([page(['a'], 'c1'), failure(500), failure(500), failure(500), failure(500)]);
	const { sleep, delays } = fakeSleep();

	const result = await collectAll(fetchPage, options(sleep));

	assert.deepEqual(result.items.map((x) => x.id), ['a']);
	assert.equal(result.complete, false);
	assert.equal(result.error.status, 500);
	assert.deepEqual(delays, [10, 20, 30]);
});

test('does not retry when X rejects the login', async () => {
	const { fetchPage, cursors } = scripted([failure(401, 'Could not authenticate you')]);
	const { sleep, delays } = fakeSleep();

	const result = await collectAll(fetchPage, options(sleep));

	assert.equal(result.complete, false);
	assert.equal(result.error.status, 401);
	assert.deepEqual(cursors, [undefined]);
	assert.deepEqual(delays, []);
});

test('stops at the page limit and says the result is incomplete', async () => {
	const { fetchPage } = scripted([page(['a'], 'c1'), page(['b'], 'c2'), page(['c'], 'c3')]);
	const { sleep } = fakeSleep();

	const result = await collectAll(fetchPage, options(sleep, { maxPages: 2 }));

	assert.deepEqual(result.items.map((x) => x.id), ['a', 'b']);
	assert.equal(result.complete, false);
	assert.match(result.error.message, /page limit/i);
});

test('reports progress after every page', async () => {
	const { fetchPage } = scripted([page(['a', 'b'], 'c1'), page(['b', 'c'], '')]);
	const { sleep } = fakeSleep();
	const progress = [];

	await collectAll(fetchPage, options(sleep, { onPage: (info) => progress.push(info) }));

	assert.deepEqual(progress, [
		{ pageNumber: 1, newItems: 2, totalItems: 2 },
		{ pageNumber: 2, newItems: 1, totalItems: 3 },
	]);
});
