// BookmarkStore: keeps the text of one export file in this browser's IndexedDB, so the viewer can offer it again next
// time. It is a convenience only: storage may be missing, blocked or full, and the page works the same without it. So no
// call here ever rejects or throws. A failure of any kind (no IndexedDB, a security error, a failed or blocked open, a
// full disk, an aborted transaction, a request that never answers) gives the failure value: false, null, undefined.
// Every call settles within about three seconds. The only thing stored is the file's text, as the string it was read as.
(function () {
	'use strict';

	const DB_NAME = 'x-bookmarks-viewer';
	const DB_VERSION = 1;
	const STORE_NAME = 'files';
	const KEY = 'last-export'; // one saved slot: saving replaces it
	const TIMEOUT_MS = 3000;

	// Opens the database and runs `work(transaction, end)` in a transaction of the given mode. `end(value)` ends the call
	// with that value; the database is closed whenever the call ends, however it ends. Resolves `failure` if the database
	// cannot be opened, the transaction fails, `work` throws, or nothing happens within TIMEOUT_MS. An answer that comes
	// after the call has ended is ignored.
	function run(mode, failure, work) {
		return new Promise((resolve) => {
			let ended = false;
			let db = null;
			const end = (value) => {
				if (ended) return;
				ended = true;
				clearTimeout(timer);
				closeQuietly(db);
				resolve(value);
			};
			const timer = setTimeout(() => end(failure), TIMEOUT_MS);
			try {
				const request = indexedDB.open(DB_NAME, DB_VERSION);
				request.onupgradeneeded = () => {
					try {
						request.result.createObjectStore(STORE_NAME);
					} catch {
						end(failure);
					}
				};
				request.onerror = () => end(failure);
				request.onblocked = () => end(failure);
				request.onsuccess = () => {
					db = request.result;
					if (ended) {
						closeQuietly(db); // opened after the call gave up
						return;
					}
					try {
						const transaction = db.transaction(STORE_NAME, mode);
						transaction.onabort = () => end(failure);
						transaction.onerror = () => end(failure);
						work(transaction, end);
					} catch {
						end(failure);
					}
				};
			} catch {
				end(failure);
			}
		});
	}

	function closeQuietly(db) {
		try {
			db?.close();
		} catch {
			// nothing to do: the connection is gone or was never made
		}
	}

	// Resolves true once `text` is stored (replacing what was stored before), false if it could not be.
	function save(text) {
		if (typeof text !== 'string') return Promise.resolve(false);
		return run('readwrite', false, (transaction, end) => {
			transaction.objectStore(STORE_NAME).put(text, KEY);
			transaction.oncomplete = () => end(true);
		});
	}

	// Resolves the stored text, or null when there is none or it cannot be read.
	function load() {
		return run('readonly', null, (transaction, end) => {
			const request = transaction.objectStore(STORE_NAME).get(KEY);
			request.onsuccess = () => end(typeof request.result === 'string' ? request.result : null);
		});
	}

	// Resolves once the stored text is gone. When storage cannot be reached it resolves all the same: there is nothing to report.
	function forget() {
		return run('readwrite', undefined, (transaction, end) => {
			transaction.objectStore(STORE_NAME).delete(KEY);
			transaction.oncomplete = () => end(undefined);
		});
	}

	globalThis.BookmarkStore = { save, load, forget };
})();
