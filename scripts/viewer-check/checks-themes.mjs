// Checks for the three themes (Light, Dim, Lights Out), the control that chooses between them, and the colour contrast of
// everything in each of them. Contrast is worked out in the page from computed colours (scripts/viewer-check/measure.mjs).
// Every name here contains "themes:", so `node scripts/check-viewer.mjs theme` (or `themes`) runs exactly these.
import { assert } from './expectations.mjs';
import { ROWS, chooseFile, waitForMessage, waitForRows, setGroup, resize, visible } from './ui.mjs';
import { installMeasure } from './measure.mjs';

const STORAGE_KEY = 'bookmarks-viewer-theme';

// What each theme must be: the five values the design fixes (X's own), as the custom properties say them and as they are
// painted, and the colour-scheme that makes the page's own controls (select pop-ups, scroll bars, date pickers) match.
const THEMES = {
	light: { label: 'Light', scheme: 'light', paper: '#ffffff', ink: '#0f1419', muted: '#536471', line: '#eff3f4', accent: '#1d9bf0' },
	dim: { label: 'Dim', scheme: 'dark', paper: '#15202b', ink: '#f7f9f9', muted: '#8b98a5', line: '#38444d', accent: '#1d9bf0' },
	'lights-out': { label: 'Lights Out', scheme: 'dark', paper: '#000000', ink: '#e7e9ea', muted: '#71767b', line: '#2f3336', accent: '#1d9bf0' },
};
const OPTIONS = [['system', 'System'], ['light', 'Light'], ['dim', 'Dim'], ['lights-out', 'Lights Out']]; // as the control lists them

// Every custom property a theme must give (the five above and the ones worked out from them).
const TOKENS = ['--paper', '--ink', '--muted', '--dimmed', '--line', '--accent', '--accent-text', '--on-accent', '--control-line', '--alert'];

// The page's theme as it is now: the attribute, the colour-scheme, every token and what is painted with the five fixed ones.
const readTheme = (page) =>
	page.evaluate((names) => {
		const root = document.documentElement;
		const style = getComputedStyle(root);
		const hex = (css) => '#' + css.match(/[\d.]+/g).slice(0, 3).map((part) => Number(part).toString(16).padStart(2, '0')).join('');
		const painted = (selector, property) => hex(getComputedStyle(document.querySelector(selector))[property]); // also of an element that is not shown now
		return {
			attribute: root.getAttribute('data-theme'),
			scheme: style.colorScheme,
			tokens: Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name).trim().toLowerCase()])),
			paint: { paper: painted('body', 'backgroundColor'), ink: painted('body', 'color'), muted: painted('#summary', 'color'), line: painted('#viewer-header', 'borderBottomColor'), accent: painted('#choose-file', 'backgroundColor') },
		};
	}, TOKENS);

// The page uses theme `name` ('light', 'dim' or 'lights-out'): reached through `attribute` (null when only the system setting gave it).
async function assertTheme(page, name, attribute, what) {
	const want = THEMES[name];
	const got = await readTheme(page);
	assert(got.attribute === attribute, `${what}: data-theme is ${JSON.stringify(got.attribute)}, expected ${JSON.stringify(attribute)}`);
	assert(got.scheme === want.scheme, `${what}: color-scheme is ${got.scheme}, expected ${want.scheme} (${want.label})`);
	for (const key of ['paper', 'ink', 'muted', 'line', 'accent']) {
		assert(got.tokens[`--${key}`] === want[key], `${what}: --${key} is ${got.tokens[`--${key}`]}, expected ${want[key]} (${want.label})`);
		assert(got.paint[key] === want[key], `${what}: what is painted for ${key} is ${got.paint[key]}, expected ${want[key]} (${want.label})`);
	}
	const empty = TOKENS.filter((token) => got.tokens[token] === '');
	assert(empty.length === 0, `${what}: ${want.label} gives no value for ${empty.join(', ')}`);
	return got;
}

// The theme the page is showing and the choice kept for next time (null: none).
const stored = (page) => page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);

// The page as the data-theme attribute and the system setting leave it, without going through the control.
async function setBoth(page, { attribute, system }) {
	await page.emulateMedia({ colorScheme: system });
	await page.evaluate((value) => {
		if (value === null) document.documentElement.removeAttribute('data-theme');
		else document.documentElement.setAttribute('data-theme', value);
	}, attribute);
}

async function openExample(page) {
	await page.click('#example');
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
	await installMeasure(page);
}

// ---- contrast -------------------------------------------------------------------------------------------------------

// [what, selector, least ratio]: body-size text needs 4.5:1 (large text 3:1); dimmed text 3:1.
const VIEWER_COLOURS = [
	['body text', 'body'],
	['header summary', '#summary'],
	['result line', '#result-count'],
	['handle', '#list .handle'],
	['post date', '#list .post-date'],
	['engagement counts', '#list .actions .num'],
	['"Open on X" link', '#list .open-link'],
	['link in a post', '#list .text-link'],
	['highlighted word', '#list mark'],
	['highlighted word in a link', '#list a mark'],
	['"Show more"', '#list .text-toggle'],
	['button', '#open-another'],
	['direction button', '#sort-reverse'],
	['"Filters" button', '#filters-toggle'],
	['filter chip', '#chips .filter-chip'],
	['"Clear all" beside the chips', '#chips-clear'],
	['folder chip', '#list .folder-chip'],
	['badge', '#list .badge'],
	['panel heading', '#filters legend'],
	['option text', '#filters .option:not(.is-empty) .option-text'],
	['option count', '#filters .option:not(.is-empty) .option-count'],
	['dimmed option text', '#filters .option.is-empty .option-text', 3],
	['dimmed option count', '#filters .option.is-empty .option-count', 3],
	['group count', '#list .group-count'],
	['folder note', '#group-note'],
	['theme label', '#theme-bar label'],
	['theme control', '#theme'],
	['group-by control', '#group-by'],
	['date field', '#date-from'],
];

// [what, selector]: the line that makes a control out against the page (3:1), worked out from its border.
const VIEWER_OUTLINES = [
	['theme control', '#theme'],
	['group-by control', '#group-by'],
	['search field', '#search'],
	['date field', '#date-from'],
	['button', '#open-another'],
];

const CHOOSER_COLOURS = [
	['body text', 'body'],
	['lead', '#drop-zone .lead'],
	['hint', '#drop-zone .hint'],
	['"Choose file" (text on fill)', '#choose-file'],
	['"See an example"', '#example'],
	['saved-file line', '#saved-file'],
	['"Open it"', '#open-saved'],
	['"Forget"', '#forget-saved'],
	['file message', '#load-message'],
	['theme label', '#theme-bar label'],
	['theme control', '#theme'],
];
const CHOOSER_OUTLINES = [
	['theme control', '#theme'],
	['drop zone', '#drop-zone'],
	['button', '#example'],
];

// What the page is showing now, once per theme in `settings`: the contrast of the text of each of `colours` and the outline of
// each of `outlines`. Two kinds are measured wherever they are, so a new one cannot be missed: every placeholder of a field
// that shows one (the browser's own grey is a different grey in each theme), and every highlighted word in the list, grouped
// by what it is inside of (a handle is --muted text, which is not 4.5:1 on the highlight in the dark themes; names and posts
// are ink). Resolves to the list of problems.
async function measureContrast(page, settings, colours, outlines) {
	const failures = [];
	for (const [theme, setting] of settings) {
		await setBoth(page, setting);
		const results = await page.evaluate(
			([texts, lines]) => {
				const m = window.__measure;
				const text = texts.map(([what, selector, least]) => {
					const node = document.querySelector(selector);
					if (node === null) return { what, missing: selector };
					const { ratio, large } = m.textContrast(node);
					return { what, ratio, least: least ?? (large ? 3 : 4.5) };
				});
				const outline = lines.map(([what, selector]) => {
					const node = document.querySelector(selector);
					if (node === null) return { what: `${what} outline`, missing: selector };
					const style = getComputedStyle(node);
					const color = m.rgba(style.borderTopColor);
					const behind = m.background(node.parentElement);
					return { what: `${what} outline`, ratio: color[3] === 1 && parseFloat(style.borderTopWidth) > 0 ? m.ratio(color, behind) : 0, least: 3 };
				});
				const placeholders = [...document.querySelectorAll('input[placeholder], textarea[placeholder]')]
					.filter((node) => node.value === '')
					.map((node) => {
						const pseudo = getComputedStyle(node, '::placeholder');
						const color = m.rgba(pseudo.color);
						const behind = m.background(node);
						const alpha = color[3] * Number(pseudo.opacity); // some browsers draw their placeholder faded
						const shown = [0, 1, 2].map((i) => color[i] * alpha + behind[i] * (1 - alpha)).concat(1);
						return { what: `placeholder of ${m.describe(node)}`, ratio: m.ratio(shown, behind), least: 4.5 };
					});
				const worst = new Map(); // what a highlighted word is inside of -> its lowest ratio
				for (const node of document.querySelectorAll('#list mark')) {
					const parent = node.parentElement;
					const inside = `${parent.tagName.toLowerCase()}${parent.className ? '.' + parent.className.trim().split(/\s+/).join('.') : ''}${parent.closest('.quoted') ? ' in a quoted post' : ''}`;
					const { ratio } = m.textContrast(node);
					worst.set(inside, Math.min(worst.get(inside) ?? Infinity, ratio));
				}
				const marks = [...worst].map(([inside, ratio]) => ({ what: `highlighted word in ${inside}`, ratio, least: 4.5 }));
				return [...text, ...outline, ...placeholders, ...marks];
			},
			[colours, outlines],
		);
		for (const result of results) {
			if (result.missing) failures.push(`${theme}: nothing matches ${result.missing} (${result.what})`);
			else if (result.ratio < result.least) failures.push(`${theme}: ${result.what} is ${result.ratio.toFixed(2)}:1, needs ${result.least}:1`);
		}
	}
	return failures;
}

// Every piece of text the page is showing now (each element that holds text of its own, once), in each of `settings`: 4.5:1, or
// 3:1 for large text and for the dimmed options with no results; a disabled control is left out, as WCAG does. Where the tables
// above name the parts a person would think of, this finds the ones nobody did (text on a tint, in a state, in a new place).
async function sweepText(page, settings) {
	const failures = [];
	for (const [theme, setting] of settings) {
		await setBoth(page, setting);
		const found = await page.evaluate(() => {
			const m = window.__measure;
			const bad = [];
			const seen = new Set();
			const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
			for (let text = walker.nextNode(); text; text = walker.nextNode()) {
				const node = text.parentElement;
				if (text.data.trim() === '' || seen.has(node) || ['SCRIPT', 'STYLE', 'OPTION'].includes(node.tagName)) continue;
				seen.add(node);
				if (!node.checkVisibility({ visibilityProperty: true }) || node.closest('.visually-hidden, :disabled')) continue;
				const { ratio, large } = m.textContrast(node);
				const least = large || node.closest('.is-empty') ? 3 : 4.5;
				const what = node.tagName === 'MARK' ? `a highlighted word in ${m.describe(node.parentElement).replace(/ ".*$/, '')}` : m.describe(node); // a match is told by what it is in, once
				if (ratio < least) bad.push(`${what} is ${ratio.toFixed(2)}:1, needs ${least}:1`);
			}
			return { count: seen.size, bad: [...new Set(bad)] };
		});
		if (found.count < 5) failures.push(`${theme}: only ${found.count} texts were looked at`);
		for (const line of found.bad) failures.push(`${theme}: ${line}`);
	}
	return failures;
}

// The three themes (chosen with data-theme, against the system setting that would give another one), and Dim from the system alone.
const SETTINGS = [
	['Light', { attribute: 'light', system: 'dark' }],
	['Dim', { attribute: 'dim', system: 'light' }],
	['Lights Out', { attribute: 'lights-out', system: 'light' }],
	['Dim (system setting)', { attribute: null, system: 'dark' }],
	['Light (system setting)', { attribute: null, system: 'light' }],
];

export function themeChecks(check) {
	// ---- which theme the page is in -------------------------------------------------------------------------------

	check('themes: a light system setting and no choice give Light (#ffffff page, #0f1419 text, #536471 secondary, #eff3f4 border, #1d9bf0 accent)', async ({ page }) => {
		for (const system of ['light', 'no-preference']) {
			await page.emulateMedia({ colorScheme: system });
			await assertTheme(page, 'light', null, `system "${system}"`);
		}
		assert((await page.inputValue('#theme')) === 'system' && (await stored(page)) === null, 'the control or the storage shows a choice nobody made');
	});

	check('themes: a dark system setting and no choice give Dim (#15202b page, #f7f9f9 text, #8b98a5 secondary, #38444d border, #1d9bf0 accent)', async ({ page }) => {
		await page.emulateMedia({ colorScheme: 'dark' });
		const system = await assertTheme(page, 'dim', null, 'dark system setting');
		// the same tokens as when Dim is chosen: the two places that give them cannot drift apart
		await setBoth(page, { attribute: 'dim', system: 'light' });
		const chosen = await assertTheme(page, 'dim', 'dim', 'data-theme="dim"');
		assert(JSON.stringify(system.tokens) === JSON.stringify(chosen.tokens), `Dim from the system differs from Dim chosen: ${JSON.stringify(system.tokens)} against ${JSON.stringify(chosen.tokens)}`);
	});

	check('themes: data-theme="light" beats a dark system setting, "dim" and "lights-out" beat a light one, and with no data-theme the system decides', async ({ page }) => {
		for (const [attribute, system, theme] of [
			['light', 'dark', 'light'],
			['light', 'light', 'light'],
			['dim', 'light', 'dim'],
			['dim', 'dark', 'dim'],
			['lights-out', 'light', 'lights-out'],
			['lights-out', 'dark', 'lights-out'],
			[null, 'light', 'light'],
			[null, 'dark', 'dim'],
		]) {
			await setBoth(page, { attribute, system });
			await assertTheme(page, theme, attribute, `data-theme=${JSON.stringify(attribute)} with a ${system} system setting`);
		}
	});

	// ---- the control ------------------------------------------------------------------------------------------------

	check('themes: choosing a theme in the control sets data-theme and the colours (Lights Out: data-theme="lights-out", background #000000), and System removes both choice and attribute', async ({ page }) => {
		for (const system of ['light', 'dark']) {
			await page.emulateMedia({ colorScheme: system });
			for (const name of ['lights-out', 'dim', 'light']) {
				await page.selectOption('#theme', name);
				await assertTheme(page, name, name, `${THEMES[name].label} chosen under a ${system} system setting`);
				assert((await stored(page)) === name, `after choosing ${THEMES[name].label} the stored choice is ${JSON.stringify(await stored(page))}`);
			}
			await page.selectOption('#theme', 'lights-out');
			assert((await readTheme(page)).paint.paper === '#000000', 'Lights Out is not on a #000000 page');
			await page.selectOption('#theme', 'system');
			await assertTheme(page, system === 'dark' ? 'dim' : 'light', null, `System chosen under a ${system} system setting`);
			assert((await stored(page)) === null, `after choosing System the stored choice is ${JSON.stringify(await stored(page))}, expected none`);
		}
	});

	check('themes: the control is on the chooser and on the viewer, named, listing System, Light, Dim and Lights Out, and the choice carries over from one screen to the other', async ({ page, files }) => {
		const control = () =>
			page.evaluate(() => {
				const select = document.getElementById('theme');
				const box = select.getBoundingClientRect();
				return {
					count: document.querySelectorAll('#theme').length,
					shown: select.checkVisibility() && box.width > 0 && box.height > 0,
					options: [...select.options].map((option) => [option.value, option.textContent]),
					labels: [...select.labels].map((label) => label.textContent.trim()),
					ariaLabel: select.getAttribute('aria-label'),
					value: select.value,
					enabled: !select.disabled,
				};
			});
		const assertControl = (seen, where, value) => {
			assert(seen.count === 1 && seen.shown && seen.enabled, `${where}: the theme control is ${seen.count === 1 ? 'not shown or not usable' : `on the page ${seen.count} times`}`);
			assert(JSON.stringify(seen.options) === JSON.stringify(OPTIONS), `${where}: the options are ${JSON.stringify(seen.options)}, expected ${JSON.stringify(OPTIONS)}`);
			assert(seen.labels.includes('Theme') || (seen.ariaLabel ?? '').length > 0, `${where}: a screen reader has no name for the control (labels ${JSON.stringify(seen.labels)}, aria-label ${JSON.stringify(seen.ariaLabel)})`);
			assert(seen.value === value, `${where}: the control shows "${seen.value}", expected "${value}"`);
		};
		assert(await visible(page, '#chooser'), 'the chooser is not showing');
		assertControl(await control(), 'chooser', 'system');
		await page.selectOption('#theme', 'dim');
		await chooseFile(page, files.small);
		await waitForRows(page, 30);
		assert(await visible(page, '#viewer'), 'the viewer is not showing');
		assertControl(await control(), 'viewer', 'dim');
		await assertTheme(page, 'dim', 'dim', 'the viewer after choosing Dim on the chooser');
		await page.selectOption('#theme', 'lights-out'); // changed on the viewer ...
		await page.click('#open-another'); // ... and the chooser it returns to has the same choice
		assert(await visible(page, '#chooser'), 'the chooser did not come back');
		assertControl(await control(), 'chooser again', 'lights-out');
		await assertTheme(page, 'lights-out', 'lights-out', 'the chooser after choosing Lights Out on the viewer');
	});

	check('themes: the control is reached with Tab, changes with the arrow keys, and shows the focus ring (2px, 3:1, not cut off) in every theme', async ({ page }) => {
		await installMeasure(page);
		for (const [name, system] of [['light', 'dark'], ['dim', 'light'], ['lights-out', 'light']]) {
			await page.emulateMedia({ colorScheme: system });
			await page.selectOption('#theme', name);
			await page.focus('#choose-file');
			await page.keyboard.press('Shift+Tab'); // the control is the stop before "Choose file": reached from the keyboard, so the ring shows
			const seen = await page.evaluate(() => ({ focused: document.activeElement?.id, ring: window.__measure.ring() }));
			assert(seen.focused === 'theme', `${THEMES[name].label}: Shift+Tab from "Choose file" went to "${seen.focused}", expected the theme control`);
			const { ring } = seen;
			assert(ring.style !== 'none' && ring.width >= 2, `${THEMES[name].label}: the ring is ${ring.style} ${ring.width}px`);
			assert(ring.contrast >= 3, `${THEMES[name].label}: the ring is ${ring.contrast.toFixed(2)}:1, needs 3:1`);
			assert(ring.opacity === 1 && ring.clippedBy.length === 0, `${THEMES[name].label}: the ring is drawn at opacity ${ring.opacity} and cut by ${ring.clippedBy.join(', ') || 'nothing'}`);
		}
		await page.selectOption('#theme', 'system');
		await page.focus('#choose-file');
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.press('ArrowDown'); // System -> Light
		assert((await page.inputValue('#theme')) === 'light' && (await readTheme(page)).attribute === 'light', 'ArrowDown did not choose Light');
		await page.keyboard.press('ArrowDown'); // Light -> Dim
		await assertTheme(page, 'dim', 'dim', 'ArrowDown twice');
		assert((await stored(page)) === 'dim', 'the choice made with the keyboard was not kept');
		await page.keyboard.press('Tab');
		assert((await page.evaluate(() => document.activeElement.id)) === 'choose-file', 'Tab from the control did not go on to "Choose file"');
	});

	check('themes: the control is as large to touch as the other controls: as tall as the group and sort selects on a desktop, 44px on a phone', async ({ page }) => {
		await openExample(page);
		const heights = () => page.evaluate(() => Object.fromEntries(['theme', 'group-by', 'sort-by'].map((id) => [id, document.getElementById(id).getBoundingClientRect().height])));
		const wide = await heights();
		assert(wide.theme >= wide['group-by'] - 0.5 && wide.theme >= wide['sort-by'] - 0.5, `at 1200px the control is ${wide.theme}px tall, the group and sort selects ${wide['group-by']}px and ${wide['sort-by']}px`);
		for (const width of [390, 320]) {
			await resize(page, width, 844);
			const phone = await heights();
			assert(phone.theme >= 44 && phone.theme >= phone['group-by'] - 0.5, `at ${width}px the control is ${phone.theme}px tall, needs 44px (the group select is ${phone['group-by']}px)`);
			const edges = await page.evaluate(() => window.__measure.pastEdges(document.getElementById('theme-bar')));
			assert(edges.length === 0, `at ${width}px the control bar reaches past the screen edge: ${edges.join(', ')}`);
		}
	});

	// ---- the choice is kept -----------------------------------------------------------------------------------------

	check('themes: the choice survives a reload over http, is applied while the page is still loading, and choosing System forgets it', async ({ page }) => {
		await page.addInitScript(() => {
			// When data-theme first appears on <html>: while the page is still being read (no flash of another theme) or later.
			window.__themeSetWhile = null;
			new MutationObserver(() => {
				if (window.__themeSetWhile === null && document.documentElement?.hasAttribute('data-theme')) window.__themeSetWhile = document.readyState;
			}).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-theme'] });
		});
		await page.selectOption('#theme', 'lights-out');
		await page.reload();
		await page.waitForFunction(() => document.readyState === 'complete');
		await assertTheme(page, 'lights-out', 'lights-out', 'after a reload');
		assert((await page.inputValue('#theme')) === 'lights-out', `after a reload the control shows "${await page.inputValue('#theme')}"`);
		const when = await page.evaluate(() => window.__themeSetWhile);
		assert(when === 'loading', `the stored theme was applied while the document was "${when}", expected while it was still "loading"`);
		// the light system setting would have given Light: the stored choice wins at once
		await page.emulateMedia({ colorScheme: 'light' });
		await page.reload();
		await assertTheme(page, 'lights-out', 'lights-out', 'after a second reload under a light system setting');
		await page.selectOption('#theme', 'light');
		await page.reload();
		await assertTheme(page, 'light', 'light', 'Light after a reload');
		await page.selectOption('#theme', 'system');
		await page.reload();
		await page.emulateMedia({ colorScheme: 'dark' });
		await assertTheme(page, 'dim', null, 'System after a reload, under a dark system setting');
		assert((await page.inputValue('#theme')) === 'system' && (await stored(page)) === null, 'choosing System left a stored choice or the wrong value in the control');
	});

	check('themes: a stored value that is not a theme is ignored, and a second page at the same address starts in the chosen theme', async ({ page, origin }) => {
		await page.emulateMedia({ colorScheme: 'light' });
		for (const value of ['dark', '', 'LIGHT', 'constructor', '{"theme":"dim"}']) {
			await page.evaluate(([key, stale]) => window.localStorage.setItem(key, stale), [STORAGE_KEY, value]);
			await page.reload();
			await assertTheme(page, 'light', null, `a stored ${JSON.stringify(value)}`);
			assert((await page.inputValue('#theme')) === 'system', `a stored ${JSON.stringify(value)} gives the control "${await page.inputValue('#theme')}"`);
		}
		await page.selectOption('#theme', 'dim');
		const other = await page.context().newPage();
		await other.goto(origin + '/');
		assert((await other.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dim', 'a second page at the same address does not start in the chosen theme');
		await other.close();
	});

	check('themes: a localStorage that throws when it is read is silent: no error, the page is themed from the system, and the control still switches for this page', async ({ page, origin, problems }) => {
		await page.addInitScript(() => {
			Object.defineProperty(window, 'localStorage', {
				configurable: true,
				get() {
					throw new DOMException('The operation is insecure.', 'SecurityError');
				},
			});
		});
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.goto(origin + '/');
		await page.waitForFunction(() => document.readyState === 'complete');
		await assertTheme(page, 'dim', null, 'storage unavailable, dark system setting');
		await page.selectOption('#theme', 'lights-out');
		await assertTheme(page, 'lights-out', 'lights-out', 'storage unavailable, Lights Out chosen');
		await page.selectOption('#theme', 'light');
		await assertTheme(page, 'light', 'light', 'storage unavailable, Light chosen');
		await page.selectOption('#theme', 'system');
		await assertTheme(page, 'dim', null, 'storage unavailable, System chosen');
		await page.click('#example'); // the rest of the page does not care
		await page.locator(ROWS).first().waitFor();
		assert(problems.length === 0, `errors were reported: ${problems.join('; ')}`);
	});

	check('themes: storage that refuses every read and write (disabled, or full) is silent too, and the page still starts in the system theme', async ({ page, origin, problems }) => {
		await page.addInitScript(() => {
			const refuse = () => {
				throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
			};
			for (const method of ['getItem', 'setItem', 'removeItem']) Storage.prototype[method] = refuse;
		});
		await page.emulateMedia({ colorScheme: 'light' });
		await page.goto(origin + '/');
		await page.waitForFunction(() => document.readyState === 'complete');
		await assertTheme(page, 'light', null, 'storage refusing, light system setting');
		for (const name of ['dim', 'lights-out', 'light']) {
			await page.selectOption('#theme', name);
			await assertTheme(page, name, name, `storage refusing, ${THEMES[name].label} chosen`);
		}
		await page.selectOption('#theme', 'system');
		await assertTheme(page, 'light', null, 'storage refusing, System chosen');
		assert(problems.length === 0, `errors were reported: ${problems.join('; ')}`);
	});

	// ---- contrast ---------------------------------------------------------------------------------------------------

	check('themes: contrast of text, links, buttons, chips, badges, option counts and the control itself on the example, in Light, Dim, Lights Out and Dim from the system', async ({ page }) => {
		await openExample(page);
		await setGroup(page, 'folder');
		await page.fill('#search', 'read'); // highlighted words (also inside links), a chip, and dimmed options
		await page.waitForFunction(() => document.querySelector('#list mark') !== null && document.querySelector('#filters .option.is-empty') !== null, null, { timeout: 5000 });
		await page.evaluate(() => {
			for (const node of document.querySelectorAll('#list .text-toggle')) node.hidden = false; // measured even when not needed here
		});
		assert((await page.getAttribute('#author-find', 'placeholder')) !== null, 'the author finder has no placeholder, so none is measured here');
		const failures = await measureContrast(page, SETTINGS, [...VIEWER_COLOURS, ['primary button (text on fill)', '#choose-file'], ['"Example data" badge', '#example-label'], ['partial-export banner', '#partial-banner'], ['file message', '#load-message']], VIEWER_OUTLINES);
		// A search that hits an author's name and handle: a handle is --muted text, so its highlighted word is the pair to look at.
		await page.fill('#search', 'mara');
		await page.waitForFunction(() => document.querySelector('#list .handle mark') !== null && document.querySelector('#list .author-name mark') !== null, null, { timeout: 5000 });
		const names = await measureContrast(page, SETTINGS, [['highlighted word in a handle', '#list .handle mark'], ['highlighted word in an author name', '#list .author-name mark']], []);
		const all = failures.concat(names);
		assert(all.length === 0, `${all.length} problems: ${all.slice(0, 12).join('; ')}`);
	});

	check('themes: every visible text on the chooser and on the example, with a search that marks names, handles, posts, quotes and links, is 4.5:1 in every theme (dimmed options 3:1)', async ({ page, files }) => {
		await chooseFile(page, files.notExport); // a message under the drop zone
		await waitForMessage(page);
		await installMeasure(page);
		await page.evaluate(() => {
			document.getElementById('saved-file').hidden = false; // shown only when a file is kept; looked at here all the same
		});
		let failures = (await sweepText(page, SETTINGS)).map((line) => `chooser: ${line}`);
		await page.evaluate(() => document.getElementById('drop-zone').classList.add('dragging'));
		failures = failures.concat((await sweepText(page, SETTINGS)).map((line) => `chooser, dragging: ${line}`));
		await openExample(page);
		failures = failures.concat((await sweepText(page, SETTINGS)).map((line) => `example: ${line}`));
		for (const search of ['e', 'mara']) {
			await page.fill('#search', search);
			await page.waitForFunction((word) => {
				const marks = [...document.querySelectorAll('#list mark')];
				return marks.length > 0 && marks.every((mark) => mark.textContent.toLowerCase().split(word).join('') === ''); // only this search's words are marked: the list was drawn again
			}, search, { timeout: 5000 });
			const contexts = await page.evaluate(() => Object.fromEntries(Object.entries({ handle: '.handle', name: '.author-name', post: '.card-main > .post-body .post-text', quoted: '.quoted .post-text', link: 'a' }).map(([key, inside]) => [key, document.querySelector(`#list ${inside} mark`) !== null])));
			const wanted = search === 'e' ? ['handle', 'name', 'post', 'quoted', 'link'] : ['handle', 'name'];
			const missing = wanted.filter((key) => !contexts[key]);
			assert(missing.length === 0, `the search "${search}" marks no word in: ${missing.join(', ')}, so those are not looked at`);
			failures = failures.concat((await sweepText(page, SETTINGS)).map((line) => `example, search "${search}": ${line}`));
		}
		assert(failures.length === 0, `${failures.length} problems: ${failures.slice(0, 8).join('; ')}`);
	});

	check(
		'themes: contrast of the "Embedded in this page" label, the partial-export banner and the rest of the header and list on an embedded page, in every theme',
		async ({ page }) => {
			await waitForRows(page, 40);
			await installMeasure(page);
			await page.evaluate(() => {
				for (const node of document.querySelectorAll('#list .text-toggle')) node.hidden = false;
			});
			assert((await visible(page, '#embedded-label')) && (await visible(page, '#partial-banner')), 'the page shows no "Embedded" label or no partial-export banner');
			const colours = [
				['"Embedded in this page" label', '#embedded-label'],
				['partial-export banner', '#partial-banner'],
				['header summary', '#summary'],
				['"Open another file"', '#open-another'],
				['handle', '#list .handle'],
				['post date', '#list .post-date'],
				['engagement counts', '#list .actions .num'],
				['"Open on X" link', '#list .open-link'],
				['badge', '#list .badge'],
				['option text', '#filters .option:not(.is-empty) .option-text'],
				['option count', '#filters .option:not(.is-empty) .option-count'],
				['theme label', '#theme-bar label'],
				['theme control', '#theme'],
			];
			const failures = await measureContrast(page, SETTINGS, colours, VIEWER_OUTLINES);
			assert(failures.length === 0, `${failures.length} problems: ${failures.slice(0, 8).join('; ')}`);
			// the label's own border and the banner's bar are the parts that make them out: 3:1 against the page
			for (const [theme, setting] of SETTINGS) {
				await setBoth(page, setting);
				const edges = await page.evaluate(() => {
					const m = window.__measure;
					const around = m.background(document.getElementById('viewer-header'));
					const label = getComputedStyle(document.getElementById('embedded-label'));
					const banner = getComputedStyle(document.getElementById('partial-banner'));
					return { label: m.ratio(m.rgba(label.borderTopColor), around), banner: m.ratio(m.rgba(banner.borderLeftColor), m.background(document.getElementById('partial-banner').parentElement)) };
				});
				assert(edges.label >= 3 && edges.banner >= 3, `${theme}: the label's border is ${edges.label.toFixed(2)}:1 and the banner's bar ${edges.banner.toFixed(2)}:1 against the page, needs 3:1`);
			}
		},
		{ open: 'embeddedPartial' },
	);

	check('themes: contrast of the chooser (drop zone, hint, buttons, saved-file line, message, the control) in every theme, also while a file is dragged over it and a button is hovered', async ({ page, files }) => {
		await chooseFile(page, files.notExport); // a message under the drop zone
		await waitForMessage(page);
		await installMeasure(page);
		await page.evaluate(() => {
			document.getElementById('saved-file').hidden = false; // shown only when a file is kept; measured here all the same
		});
		let failures = await measureContrast(page, SETTINGS, CHOOSER_COLOURS, CHOOSER_OUTLINES);
		await page.evaluate(() => document.getElementById('drop-zone').classList.add('dragging'));
		failures = failures.concat((await measureContrast(page, SETTINGS, CHOOSER_COLOURS.filter(([, selector]) => selector.startsWith('#drop-zone') || selector === 'body'), [])).map((line) => `dragging: ${line}`));
		await page.evaluate(() => document.getElementById('drop-zone').classList.remove('dragging'));
		await page.hover('#choose-file'); // the lighter fill of a hovered primary button, under the same words
		failures = failures.concat((await measureContrast(page, SETTINGS, [['"Choose file" hovered', '#choose-file']], [])).map((line) => `hovered: ${line}`));
		assert(failures.length === 0, `${failures.length} problems: ${failures.slice(0, 8).join('; ')}`);
	});
}
