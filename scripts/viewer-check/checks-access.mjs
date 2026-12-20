// Checks for keyboard use, focus rings, dimmed options and group headers' aria-controls, in each of the three themes. The
// colour contrast of everything else, and the themes themselves, are in checks-themes.mjs. Contrast is worked out in the page
// from computed colours (scripts/viewer-check/measure.mjs).
import { assert } from './expectations.mjs';
import { ROWS, chooseFile, waitForRows, loadBig, setGroup, groupHeader, resize } from './ui.mjs';
import { installMeasure } from './measure.mjs';

async function openExample(page) {
	await page.click('#example');
	await page.locator(ROWS).first().waitFor({ timeout: 10000 });
	await installMeasure(page);
}

// The page's theme: `attribute` is data-theme on <html> (null removes it), `system` the emulated colour-scheme preference.
// Each theme is set against a system setting that would give another one, so the attribute is what is being tested.
async function setTheme(page, { attribute = null, system = 'light' } = {}) {
	await page.emulateMedia({ colorScheme: system });
	await page.evaluate((value) => {
		if (value === null) delete document.documentElement.dataset.theme;
		else document.documentElement.dataset.theme = value;
	}, attribute);
}

const THEMES = [
	['Light', { attribute: 'light', system: 'dark' }],
	['Dim', { attribute: 'dim', system: 'light' }],
	['Lights Out', { attribute: 'lights-out', system: 'light' }],
];

export function accessChecks(check) {
	// Tabs through the controls of the viewer once, in the theme now set: each one in page order, with a ring that is drawn,
	// 2px or more, 3:1 against what is around it, at full strength and not cut off by anything around it.
	async function tabThrough(page, what) {
		const total = await page.evaluate(() => {
			window.__stops = window.__measure.tabStops(document.getElementById('viewer'));
			const positive = document.querySelectorAll('[tabindex]:not([tabindex="-1"]):not([tabindex="0"])').length;
			document.getElementById('viewer-title').focus();
			return { stops: window.__stops.length, positive };
		});
		assert(total.positive === 0, `${what}: ${total.positive} elements have a positive tabindex, which breaks the page order`);
		assert(total.stops > 40, `${what}: only ${total.stops} controls to tab through`);
		const failures = [];
		let reached = 0;
		for (let presses = 0; presses < total.stops * 2 + 10; presses += 1) { // a date input takes three presses
			await page.keyboard.press('Tab');
			const step = await page.evaluate(() => {
				const node = document.activeElement;
				if (!document.getElementById('viewer').contains(node)) return null;
				return { index: window.__stops.indexOf(node), ring: window.__measure.ring(node) };
			});
			if (step === null) break;
			if (step.index >= 0 && step.index === reached - 1) continue; // the next part of the same control: a date's day, month and year
			const { ring } = step;
			if (step.index !== reached) failures.push(`stop ${reached + 1} is ${ring.element}, expected ${step.index < 0 ? 'a listed control' : `control ${reached + 1}`}`);
			reached = Math.max(reached, step.index) + 1;
			if (ring.style === 'none' || ring.width < 2) failures.push(`${ring.element}: ring ${ring.style} ${ring.width}px`);
			if (ring.contrast < 3) failures.push(`${ring.element}: ring contrast ${ring.contrast.toFixed(2)}:1`);
			if (ring.opacity < 1) failures.push(`${ring.element}: drawn at opacity ${ring.opacity.toFixed(2)}`);
			if (ring.clippedBy.length > 0) failures.push(`${ring.element}: ring cut by ${ring.clippedBy.join(', ')}`);
		}
		assert(failures.length === 0, `${what}: ${failures.length} problems: ${failures.slice(0, 6).join('; ')}`);
		assert(reached === total.stops, `${what}: Tab reached ${reached} of ${total.stops} controls`);
	}

	check('keyboard: Tab reaches every control in page order, each with a visible, unclipped focus ring of at least 3:1, in Light, Dim and Lights Out, at 1200px and at 390px', async ({ page }) => {
		await openExample(page);
		await setGroup(page, 'folder'); // group headers
		await page.check('#has-links'); // a chip, dimmed options in the panel, and the long post with a link past its clamp
		const setup = await page.evaluate(() => ({ dimmed: document.querySelectorAll('#filters .option.is-empty').length, hiddenLinks: document.querySelectorAll('#list .post-text.clamped a').length }));
		assert(setup.dimmed > 0 && setup.hiddenLinks > 0, `the example does not give dimmed options and a link in clamped text: ${JSON.stringify(setup)}`);
		for (const width of [1200, 390]) {
			await resize(page, width, width === 390 ? 844 : 900);
			if ((await page.getAttribute('#filters-toggle', 'aria-expanded')) === 'false') await page.click('#filters-toggle'); // the phone layout folds the panel behind "Filters"
			for (const [theme, setting] of THEMES) {
				await setTheme(page, setting);
				await tabThrough(page, `${width}px, ${theme}`);
			}
		}
	});

	check('dimmed options: only their text and count are dimmed (still at least 3:1); the box and its focus ring keep full strength', async ({ page, files }) => {
		await loadBig(page, files);
		await installMeasure(page);
		await page.fill('#search', 'ñandú'); // Spanish: the other languages drop to 0 and are dimmed
		await page.waitForFunction(() => document.querySelectorAll('#language-options .option.is-empty').length >= 2, null, { timeout: 5000 });
		for (const [theme, setting] of THEMES) {
			await setTheme(page, setting);
			await page.evaluate(() => document.querySelector('#language-options .option.is-empty input').focus());
			await page.keyboard.press('Shift+Tab');
			await page.keyboard.press('Tab'); // focus from the keyboard, so the ring shows
			const seen = await page.evaluate(() => {
				const m = window.__measure;
				const empty = document.querySelector('#language-options .option.is-empty');
				const full = document.querySelector('#language-options .option:not(.is-empty)');
				return {
					focused: document.activeElement === empty.querySelector('input'),
					ring: m.ring(),
					text: m.textContrast(empty.querySelector('.option-text')).ratio,
					count: m.textContrast(empty.querySelector('.option-count')).ratio,
					fullText: m.textContrast(full.querySelector('.option-text')).ratio,
				};
			});
			assert(seen.focused, `${theme}: the dimmed option's box did not take focus`);
			assert(seen.ring.opacity === 1 && seen.ring.contrast >= 3 && seen.ring.width >= 2, `${theme}: the dimmed option's ring is ${JSON.stringify(seen.ring)}`);
			assert(seen.text >= 3 && seen.count >= 3, `${theme}: dimmed text is ${seen.text.toFixed(2)}:1 and its count ${seen.count.toFixed(2)}:1, under 3:1`);
			assert(seen.text < seen.fullText - 0.5, `${theme}: the dimmed text (${seen.text.toFixed(2)}:1) is not dimmer than a usual option (${seen.fullText.toFixed(2)}:1)`);
		}
	});

	check('group headers name their rows with aria-controls, whether the group is open or closed', async ({ page, files }) => {
		await chooseFile(page, files.groups);
		await waitForRows(page, 6);
		await setGroup(page, 'folder');
		await groupHeader(page, 1).click(); // closed: its rows container is still there, empty
		const headers = await page.evaluate(() =>
			[...document.querySelectorAll('#list .group-toggle')].map((button) => {
				const id = button.getAttribute('aria-controls');
				const target = id ? document.getElementById(id) : null;
				return { id, expanded: button.getAttribute('aria-expanded'), own: target !== null && target === button.closest('section').querySelector(':scope > .group-rows'), rows: target?.querySelectorAll('.bookmark').length ?? -1 };
			}),
		);
		assert(headers.length >= 3, `only ${headers.length} group headers`);
		const wrong = headers.filter((header) => !header.own);
		assert(wrong.length === 0, `${wrong.length} headers do not point at their own rows container: ${JSON.stringify(wrong.slice(0, 3))}`);
		assert(new Set(headers.map((header) => header.id)).size === headers.length, 'two headers point at the same id');
		const closed = headers.filter((header) => header.expanded === 'false');
		assert(closed.length === 1 && closed[0].rows === 0, `the closed group: ${JSON.stringify(closed)}`);
	});
}
