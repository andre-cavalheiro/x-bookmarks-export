import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkNodeVersion } from '../src/node-version.js';

test('accepts the Node versions Rettiwt supports, and newer ones', () => {
	for (const version of ['22.21.0', '22.23.5', '24.0.0', '24.11.1', '25.0.0', '26.1.0']) {
		assert.equal(checkNodeVersion(version), undefined, version);
	}
});

test('explains what to do when Node is too old', () => {
	for (const version of ['22.20.9', '22.0.0', '21.7.1', '20.11.0', '18.19.0']) {
		const message = checkNodeVersion(version);
		assert.match(message, new RegExp(`v${version.replace(/\./g, '\\.')}`), version);
		assert.match(message, /22\.21/);
		assert.match(message, /nodejs\.org/);
	}
});
