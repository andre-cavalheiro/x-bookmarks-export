// Measuring the page as a person sees it: colours and WCAG contrast, focus rings and what clips them, touch target sizes,
// sideways overflow and where text wraps. Everything is worked out in the page from getComputedStyle and layout boxes;
// no libraries. installMeasure puts the helpers on window.__measure (again after every navigation).

export async function installMeasure(page) {
	await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 1;
		const paint = canvas.getContext('2d', { willReadFrequently: true });

		// Any CSS colour as [r, g, b, a] with r, g, b from 0 to 255 and a from 0 to 1, by painting one pixel.
		function rgba(color) {
			paint.clearRect(0, 0, 1, 1);
			paint.fillStyle = '#000';
			paint.fillStyle = color;
			paint.fillRect(0, 0, 1, 1);
			const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
			return [r, g, b, a / 255];
		}

		// `top` (with its alpha) painted over the opaque `bottom`.
		const over = (top, bottom) => [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1);

		// The opaque colour behind `node`'s content: every background from the root down, painted over white.
		function background(node) {
			const chain = [];
			for (let at = node; at instanceof Element; at = at.parentElement) chain.unshift(at);
			return chain.reduce((below, at) => over(rgba(getComputedStyle(at).backgroundColor), below), [255, 255, 255, 1]);
		}

		// The product of the opacities of `node` and its ancestors.
		function opacity(node) {
			let value = 1;
			for (let at = node; at instanceof Element; at = at.parentElement) value *= Number(getComputedStyle(at).opacity);
			return value;
		}

		const channel = (value) => {
			const c = value / 255;
			return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		};
		const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
		function ratio(a, b) {
			const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
			return (light + 0.05) / (dark + 0.05);
		}

		// The contrast of `node`'s text against what is behind it, with the opacity of the node and its ancestors applied,
		// and whether it is large text (24px, or 18.66px bold), which needs only 3:1.
		function textContrast(node) {
			const style = getComputedStyle(node);
			const behind = background(node);
			const color = rgba(style.color);
			color[3] *= opacity(node);
			const size = parseFloat(style.fontSize);
			return { ratio: ratio(over(color, behind), behind), large: size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) };
		}

		const describe = (node) => {
			if (!(node instanceof Element)) return String(node);
			const text = (node.getAttribute('aria-label') || node.textContent || node.value || '').trim().replace(/\s+/g, ' ').slice(0, 30);
			return `${node.tagName.toLowerCase()}${node.id ? '#' + node.id : ''}${node.className && typeof node.className === 'string' ? '.' + node.className.trim().split(/\s+/).join('.') : ''}${node.type === 'radio' || node.type === 'checkbox' ? `[${node.name}=${node.value}]` : ''}${text ? ` "${text}"` : ''}`;
		};

		// Elements Tab stops at, in page order: focusable, not disabled, shown, and of each radio group only the checked
		// radio (or the first, when none is checked); the others are reached with the arrow keys.
		function tabStops(root = document.body) {
			const nodes = [...root.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')].filter(
				(node) => node.tabIndex >= 0 && !node.disabled && node.checkVisibility({ visibilityProperty: true }),
			);
			return nodes.filter((node) => {
				if (node.type !== 'radio') return true;
				const group = nodes.filter((other) => other.type === 'radio' && other.name === node.name);
				const checked = group.find((other) => other.checked);
				return node === (checked ?? group[0]);
			});
		}

		// The focus ring of the focused element: its style, width, contrast against the background around it, the opacity it
		// is drawn with, and every ancestor that clips it (scroll containers, other overflow clips and paint containment such as
		// content-visibility: auto; not the page itself).
		function ring(node = document.activeElement) {
			const style = getComputedStyle(node);
			const width = parseFloat(style.outlineWidth) || 0;
			const reach = width + (parseFloat(style.outlineOffset) || 0);
			const box = node.getBoundingClientRect();
			const outer = { left: box.left - reach, right: box.right + reach, top: box.top - reach, bottom: box.bottom + reach };
			const around = background(node.parentElement);
			const color = rgba(style.outlineColor);
			const clippedBy = [];
			for (let at = node.parentElement; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
				const clip = getComputedStyle(at);
				const rect = at.getBoundingClientRect();
				const inner = { left: rect.left + at.clientLeft, top: rect.top + at.clientTop };
				inner.right = inner.left + at.clientWidth;
				inner.bottom = inner.top + at.clientHeight;
				const paints = clip.contentVisibility === 'auto' || /paint|strict|content/.test(clip.contain); // these clip painting to the padding box too
				const cutX = (paints || clip.overflowX !== 'visible') && (outer.left < inner.left - 0.5 || outer.right > inner.right + 0.5);
				const cutY = (paints || clip.overflowY !== 'visible') && (outer.top < inner.top - 0.5 || outer.bottom > inner.bottom + 0.5);
				if (cutX || cutY) clippedBy.push(`${describe(at)} (${cutX ? 'sides' : 'top or bottom'})`);
			}
			return { element: describe(node), style: style.outlineStyle, width, contrast: ratio(over(color, around), around), opacity: opacity(node), clippedBy };
		}

		// How tall the place to tap is: the label around a checkbox or radio, else the element itself.
		function target(node) {
			const label = node.closest('label');
			const box = (label ?? node).getBoundingClientRect();
			return { element: describe(node), height: box.height, width: box.width };
		}

		// Shown elements under `root` whose box reaches past the right or left edge of the screen.
		function pastEdges(root = document.body) {
			return [root, ...root.querySelectorAll('*')]
				.filter((node) => node.checkVisibility())
				.filter((node) => {
					const box = node.getBoundingClientRect();
					return box.width > 0 && (box.right > innerWidth + 0.5 || box.left < -0.5);
				})
				.map(describe);
		}

		// How many lines the first occurrence of `part` in `node`'s text is spread over.
		function linesOf(node, part) {
			const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
			const texts = [];
			let whole = '';
			for (let text = walker.nextNode(); text; text = walker.nextNode()) {
				texts.push({ text, start: whole.length });
				whole += text.data;
			}
			const start = whole.indexOf(part);
			if (start < 0) return 0;
			const end = start + part.length;
			const locate = (at) => {
				const found = texts.findLast((entry) => entry.start <= at && (entry.start < at || entry.text.data.length > 0));
				return [found.text, Math.min(at - found.start, found.text.data.length)];
			};
			const range = document.createRange();
			range.setStart(...locate(start));
			range.setEnd(...locate(end));
			const tops = [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => rect.top).sort((a, b) => a - b);
			return tops.filter((top, i) => i === 0 || top - tops[i - 1] > 4).length; // rects less than 4px apart are on one line
		}

		window.__measure = { rgba, background, ratio, textContrast, describe, tabStops, ring, target, pastEdges, linesOf };
	});
}
