// Timing the page from inside the page, for the scale checks: how long a change takes from the event to the next painted
// frame, whether the page keeps answering meanwhile, and which tasks run long. Everything is read with performance.now() in
// the page (never a fixed sleep), so the numbers do not include Playwright's own round trips.

// Puts window.__probe on the page: start() begins recording the longest gap between two animation frames (a main thread kept
// busy shows as one big gap) and returns { stop }; painted() resolves after the next frame was produced (rAF runs before
// paint, the timeout after it). The timing helpers below call it from inside the page.
export async function installProbe(page) {
	await page.evaluate(() => {
		window.__probe = {
			start() {
				const state = { last: performance.now(), worst: 0, running: true };
				const tick = (now) => {
					if (!state.running) return;
					state.worst = Math.max(state.worst, now - state.last);
					state.last = now;
					requestAnimationFrame(tick);
				};
				requestAnimationFrame(tick);
				return {
					// Stops and returns the longest gap, counting the time since the last frame too.
					stop: () => {
						state.running = false;
						return Math.max(state.worst, performance.now() - state.last);
					},
				};
			},
			painted: () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
		};
	});
}

// Does one thing to the page and times it: `click` clicks the element (a checkbox, a radio, a button), `select` sets a <select>.
// Returns { sync, frame, gap }: ms until the handlers returned (the list and the panel are updated by then), ms until the next
// frame was painted, and the longest gap between animation frames meanwhile (it runs from before the action).
export function timeAction(page, { click, select, value }) {
	return page.evaluate(
		async ({ click: clickSelector, select: selectSelector, value: chosen }) => {
			const probe = window.__probe.start();
			const t0 = performance.now();
			if (clickSelector) {
				document.querySelector(clickSelector).click();
			} else {
				const node = document.querySelector(selectSelector);
				node.value = chosen;
				node.dispatchEvent(new Event('change', { bubbles: true }));
			}
			const sync = performance.now() - t0;
			await window.__probe.painted();
			const frame = performance.now() - t0;
			return { sync, frame, gap: probe.stop() };
		},
		{ click, select, value },
	);
}

// Arms a timer for the next file chosen: from the file input's change event to the first rows in the list, to the result line
// reading `line`, and to the frame painted after the rows. Read it with loadTimes().
export function armLoadTimer(page, line) {
	return page.evaluate((wanted) => {
		const times = (window.__load = { t0: null, rows: null, line: null, painted: null });
		document.getElementById('file-input').addEventListener('change', () => (times.t0 = performance.now()), { capture: true });
		new MutationObserver(() => {
			const now = performance.now();
			if (times.t0 === null) return;
			if (times.rows === null && document.querySelector('#list .bookmark') !== null) {
				times.rows = now - times.t0;
				window.__probe.painted().then(() => (times.painted = performance.now() - times.t0));
			}
			if (times.line === null && document.getElementById('result-count').textContent === wanted) times.line = now - times.t0;
		}).observe(document.body, { childList: true, subtree: true, characterData: true });
	}, line);
}

export async function loadTimes(page) {
	await page.waitForFunction(() => window.__load.painted !== null && window.__load.line !== null, null, { timeout: 15000 });
	return page.evaluate(() => window.__load);
}

// Types `word` into the search box, one key every `gap` ms (more than the debounce, so each key gives its own update), and
// returns for each key the ms from the input event to the next frame painted after the list was redrawn.
export async function timeTyping(page, word, gap) {
	await page.evaluate(() => {
		const typed = (window.__typed = { inputs: [], updates: [] });
		document.getElementById('search').addEventListener('input', () => typed.inputs.push(performance.now()), { capture: true });
		new MutationObserver(() => {
			const now = performance.now();
			window.__probe.painted().then(() => typed.updates.push({ at: now, painted: performance.now() }));
		}).observe(document.getElementById('list'), { childList: true });
	});
	await page.locator('#search').focus();
	for (const key of word) {
		await page.keyboard.type(key);
		await page.waitForTimeout(gap);
	}
	return page.evaluate(() => {
		const { inputs, updates } = window.__typed;
		return inputs.map((input) => {
			const update = updates.find((entry) => entry.at >= input);
			return update === undefined ? null : { redrawn: update.at - input, painted: update.painted - input };
		});
	});
}

// Scrolls to the end of the list, over and over, until every batch has been added (the way a person scrolling to the end does,
// one frame at a time),
// and returns how many batches that took, how long, the longest task that the browser reported (over 50 ms) and the longest gap between frames.
export function scrollToEnd(page) {
	return page.evaluate(async () => {
		const tasks = [];
		const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries().map((entry) => entry.duration)));
		observer.observe({ type: 'longtask', buffered: false });
		const probe = window.__probe.start();
		const end = document.getElementById('list-end');
		const rows = () => document.querySelectorAll('#list .bookmark').length;
		const t0 = performance.now();
		let batches = 0;
		while (!end.hidden) {
			const before = rows();
			const deadline = performance.now() + 3000;
			do {
				window.scrollTo(0, document.documentElement.scrollHeight); // again each frame: rows drawn at the bottom change the height
				await new Promise((resolve) => requestAnimationFrame(resolve));
			} while (rows() === before && !end.hidden && performance.now() < deadline);
			if (rows() === before && !end.hidden) throw new Error(`scrolling to the end of the list did not load more rows after ${rows()}`);
			batches += 1;
			await window.__probe.painted(); // a person scrolls a frame at a time: the page sees where the end of the list went
		}
		await window.__probe.painted();
		await new Promise((resolve) => setTimeout(resolve, 200)); // long tasks are reported a moment late
		const records = observer.takeRecords().map((entry) => entry.duration);
		observer.disconnect();
		return { batches, rows: rows(), ms: performance.now() - t0, longest: Math.max(0, ...tasks, ...records), tasks: tasks.length + records.length, gap: probe.stop() };
	});
}

// Asks for the next batch with the page's own button, over and over, and returns for each the ms until the handler returned and
// until the page was laid out. With `atEnd` the page is scrolled to the end of the list first, so the rows of the batch land near
// the screen and their eight-line clamps are measured as part of the handler (the rows far from the screen are left for later, and
// content-visibility keeps them out of layout). Without it the page stays at the top and the batch is only built and added.
// All of it runs in one task, so the observers cannot add batches of their own meanwhile.
export function batchCosts(page, { atEnd = false } = {}) {
	return page.evaluate((scrollFirst) => {
		const costs = [];
		const button = document.getElementById('show-more');
		const end = document.getElementById('list-end');
		while (!end.hidden && costs.length < 200) {
			if (scrollFirst) window.scrollTo(0, document.documentElement.scrollHeight);
			document.body.getBoundingClientRect(); // the page is laid out as the last batch left it
			const t0 = performance.now();
			button.click();
			const sync = performance.now() - t0;
			document.body.getBoundingClientRect(); // forces the layout the next frame would do
			costs.push({ sync, layout: performance.now() - t0 });
		}
		return { costs, rows: document.querySelectorAll('#list .bookmark').length, measured: document.querySelectorAll('#list .post-text[data-clamp-width]').length };
	}, atEnd);
}

export const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
export const ms = (value) => `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`;
