// Wires the real world (terminal, Rettiwt, package versions) into the CLI. Loaded only after the Node version check.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Rettiwt } from 'rettiwt-api';
import { run } from './cli.js';
import { openBrowser } from './open-browser.js';
import { askHidden, readAllStdin } from './prompt.js';

const require = createRequire(import.meta.url);

export async function main() {
	const versions = {
		tool: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
		rettiwt: require('rettiwt-api/package.json').version,
	};

	const getKey = process.stdin.isTTY
		? () => askHidden('Paste your key or cookies, then press Enter (nothing will show while you paste): ')
		: () => readAllStdin();

	return run({
		argv: process.argv.slice(2),
		env: process.env,
		getKey,
		stdout: process.stdout,
		stderr: process.stderr,
		// maxRetries: X sometimes answers a valid request with a random 404; Rettiwt retries those itself.
		createRettiwt: (apiKey) => new Rettiwt({ apiKey, maxRetries: 3 }),
		versions,
		viewerDir: fileURLToPath(new URL('../viewer/', import.meta.url)),
		openBrowser,
	});
}
