// Helpers for the "keep this file in this browser" checks: what the keep control shows, what is stored in IndexedDB
// (read straight from the database, not through the page's own code), and ways to slow or break storage.
import { assert } from './expectations.mjs';

export const KEEP_LABEL = 'Keep this file in this browser for next time';
export const SAVED_STATUS = 'Saved in this browser.';
export const SAVED_LINE = 'A file is saved in this browser.';

// What the keep control shows right now.
export const keepUi = (page) =>
	page.evaluate(() => {
		const status = document.getElementById('keep-status');
		return {
			control: document.getElementById('keep').checkVisibility(),
			checked: document.getElementById('keep-file').checked,
			status: status.checkVisibility() ? status.textContent.trim() : '',
			forget: document.getElementById('forget-file').checkVisibility(),
		};
	});

export async function assertKeepUi(page, expected, what) {
	const ui = await keepUi(page);
	for (const [key, value] of Object.entries(expected)) assert(ui[key] === value, `${what}: the keep control shows ${JSON.stringify(ui)}, expected ${key} ${JSON.stringify(value)}`);
}

// Ticks the box and waits until "Saved in this browser." shows.
export async function keepIt(page) {
	await page.click('#keep-file');
	await page.waitForFunction((saved) => document.getElementById('keep-status').textContent.trim() === saved, SAVED_STATUS);
}

// The text stored in the browser, read straight from IndexedDB (null when there is none), so a check does not depend on the
// page's own code for what it asserts about it.
export const storedText = (page) =>
	page.evaluate(
		() =>
			new Promise((resolve) => {
				const open = indexedDB.open('x-bookmarks-viewer');
				open.onupgradeneeded = () => open.transaction.abort(); // there is no such database yet: do not create it
				open.onerror = () => resolve(null);
				open.onsuccess = () => {
					const db = open.result;
					if (!db.objectStoreNames.contains('files')) {
						db.close();
						resolve(null);
						return;
					}
					const get = db.transaction('files').objectStore('files').get('last-export');
					get.onsuccess = () => {
						db.close();
						resolve(get.result ?? null);
					};
					get.onerror = () => {
						db.close();
						resolve(null);
					};
				};
			}),
	);

export async function waitForStored(page, expected, what) {
	const deadline = Date.now() + 5000;
	for (;;) {
		const now = await storedText(page);
		if (now === expected) return;
		if (Date.now() > deadline) throw new Error(`${what}: the stored text is ${now === null ? 'empty' : `${now.length} characters`}, expected ${expected === null ? 'nothing' : `${expected.length} characters`}`);
		await page.waitForTimeout(50);
	}
}

// Puts `value` where the viewer keeps its file, as an older visit or another version might have left it.
export const seedStored = (page, value) =>
	page.evaluate(
		(stored) =>
			new Promise((resolve, reject) => {
				const open = indexedDB.open('x-bookmarks-viewer', 1);
				open.onupgradeneeded = () => open.result.createObjectStore('files');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const db = open.result;
					const transaction = db.transaction('files', 'readwrite');
					transaction.objectStore('files').put(stored, 'last-export');
					transaction.oncomplete = () => {
						db.close();
						resolve();
					};
					transaction.onerror = () => reject(transaction.error);
				};
			}),
		value,
	);

// The databases this origin has, as name@version, listed without opening any of them (so none is created by looking).
export const databaseNames = (page) => page.evaluate(async () => (await indexedDB.databases()).map((entry) => `${entry.name}@${entry.version}`));

// The object stores and the keys in the viewer's database, read the way storedText reads: null when there is no database.
export const storedShape = (page) =>
	page.evaluate(
		() =>
			new Promise((resolve) => {
				const open = indexedDB.open('x-bookmarks-viewer');
				open.onupgradeneeded = () => open.transaction.abort(); // there is no such database yet: do not create it
				open.onerror = () => resolve(null);
				open.onsuccess = () => {
					const db = open.result;
					const stores = [...db.objectStoreNames];
					if (!stores.includes('files')) {
						db.close();
						resolve({ stores, keys: [] });
						return;
					}
					const request = db.transaction('files').objectStore('files').getAllKeys();
					request.onsuccess = () => {
						db.close();
						resolve({ stores, keys: request.result });
					};
					request.onerror = () => {
						db.close();
						resolve(null);
					};
				};
			}),
	);

// Deletes the viewer's database, if there is one, so the next open has to make it. Resolves true when the delete was blocked,
// which means a connection to the database was left open.
export const deleteDatabase = (page) =>
	page.evaluate(
		() =>
			new Promise((resolve) => {
				const request = indexedDB.deleteDatabase('x-bookmarks-viewer');
				request.onblocked = () => resolve(true);
				request.onsuccess = () => resolve(false);
				request.onerror = () => resolve(null);
			}),
	);

// After a reload: lets the startup restore run its course, so "nothing was restored" can be asserted.
export async function settleRestore(page) {
	await page.evaluate(() => BookmarkStore.load());
	await page.waitForTimeout(250);
}

// Slows the store's calls from the next page load on, by wrapping BookmarkStore as store.js assigns it.
export const slowStore = (page, { load = 0, save = 0 }) =>
	page.addInitScript(
		(delays) => {
			let real;
			const later = (fn, ms) => (...args) => new Promise((resolve) => setTimeout(resolve, ms)).then(() => fn(...args));
			Object.defineProperty(globalThis, 'BookmarkStore', {
				configurable: true,
				get: () => real,
				set: (value) => {
					real = { ...value, load: later(value.load, delays.load), save: later(value.save, delays.save) };
				},
			});
		},
		{ load, save },
	);

// From the next page load on: while window.__openDelay is above 0, the answer to indexedDB.open reaches the page's own handler
// that many milliseconds late. The database itself opens at once, so its connection stays open until that handler lets go of
// it. window.__lateAnswers counts the late handlers that have run.
export const delayOpenAnswers = (page) =>
	page.addInitScript(() => {
		window.__openDelay = 0;
		window.__lateAnswers = 0;
		const realOpen = indexedDB.open.bind(indexedDB);
		indexedDB.open = (...args) => {
			const request = realOpen(...args);
			return new Proxy(request, {
				get: (target, name) => (typeof target[name] === 'function' ? target[name].bind(target) : target[name]),
				set: (target, name, value) => {
					const delay = window.__openDelay;
					if (name === 'onsuccess' && typeof value === 'function' && delay > 0) {
						target.onsuccess = (event) =>
							setTimeout(() => {
								window.__lateAnswers += 1;
								value.call(request, event);
							}, delay);
					} else {
						target[name] = value;
					}
					return true;
				},
			});
		};
	});

// Holds the viewer's store busy from the page itself for `ms` milliseconds (creating the database if it is missing): a
// read-write transaction that keeps asking for more, so another write has to wait its turn behind it. Resolves once the hold
// has begun; `window.__released` is a promise that settles when it ends and the connection is closed.
export const holdStore = (page, ms) =>
	page.evaluate(
		(duration) =>
			new Promise((resolve, reject) => {
				const open = indexedDB.open('x-bookmarks-viewer', 1);
				open.onupgradeneeded = () => open.result.createObjectStore('files');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const db = open.result;
					const transaction = db.transaction('files', 'readwrite');
					const store = transaction.objectStore('files');
					const until = performance.now() + duration;
					const keepBusy = () => {
						if (performance.now() < until) store.get('last-export').onsuccess = keepBusy; // each answer asks again, so the transaction stays open
					};
					window.__released = new Promise((released) => {
						transaction.oncomplete = () => {
							db.close();
							released();
						};
					});
					keepBusy();
					resolve();
				};
			}),
		ms,
	);

// Makes IndexedDB fail in one way, on the next page load.
export const breakIndexedDb = (page, mode) =>
	page.addInitScript((how) => {
		const answers = (handler) => () => {
			const request = {};
			setTimeout(() => request[handler]?.(new Event(handler)), 0);
			return request;
		};
		if (how === 'no-indexeddb') Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });
		else if (how === 'throws') indexedDB.open = () => { throw new DOMException('refused by the check', 'SecurityError'); };
		else if (how === 'open-error') indexedDB.open = answers('onerror');
		else if (how === 'blocked') indexedDB.open = answers('onblocked');
		else if (how === 'never') indexedDB.open = () => ({}); // a request that never answers
		else if (how === 'create-throws') {
			window.__createObjectStore = IDBDatabase.prototype.createObjectStore; // the cause can be taken away again from the check
			IDBDatabase.prototype.createObjectStore = function () { throw new DOMException('refused by the check', 'ConstraintError'); };
		}
		else if (how === 'quota-throws') IDBObjectStore.prototype.put = function () { throw new DOMException('refused by the check', 'QuotaExceededError'); };
		else if (how === 'quota-aborts') {
			const put = IDBObjectStore.prototype.put; // the real put, then the transaction fails the way a full disk makes it fail
			IDBObjectStore.prototype.put = function (...args) {
				const request = put.apply(this, args);
				queueMicrotask(() => this.transaction.abort());
				return request;
			};
		}
	}, mode);
