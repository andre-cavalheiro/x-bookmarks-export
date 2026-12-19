import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const LOGIC_PATH = new URL('../viewer/logic.js', import.meta.url);

let logic;

// viewer/logic.js is a classic browser script that sets globalThis.BookmarkLogic, so run it the way a browser would.
export function loadLogic() {
	if (!logic) {
		vm.runInThisContext(readFileSync(LOGIC_PATH, 'utf8'), { filename: LOGIC_PATH.pathname });
		logic = globalThis.BookmarkLogic;
	}
	return logic;
}
