import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The shared viewer artifact the README sends people to. If the owner shares it under a different link, change this
// constant and the links in README.md together: this test fails while they differ.
const VIEWER_ARTIFACT_URL = 'https://claude.ai/artifact/XKwo75RyE4pefoshuYAhGw';

test('every artifact link in the README is the one in this test, and there is at least one', async () => {
	const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
	const found = readme.match(/https?:\/\/claude\.ai\/artifact\/[^\s<>)"'`]+/g) ?? [];

	assert.ok(found.length > 0, 'the README has no artifact link, so this check would prove nothing');
	assert.deepEqual(
		found.filter((url) => url !== VIEWER_ARTIFACT_URL),
		[],
		'change the README links together with VIEWER_ARTIFACT_URL in test/readme-links.test.js',
	);
});
