import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCommand } from '../src/open-browser.js';

// Only the pure part is tested: choosing the command. Starting a real browser is not something a test should do.

test('on macOS the page is opened with "open", the path as one argument', () => {
	assert.deepEqual(openCommand('darwin', '/a b/c.html'), { command: 'open', args: ['/a b/c.html'] });
});

test('on Linux the page is opened with xdg-open', () => {
	assert.deepEqual(openCommand('linux', '/a b/c.html'), { command: 'xdg-open', args: ['/a b/c.html'] });
});

test('on Windows the page is opened with cmd /c start, and the empty window title cmd expects', () => {
	assert.deepEqual(openCommand('win32', 'C:\\a b\\c.html'), {
		command: 'cmd',
		args: ['/c', 'start', '""', 'C:\\a b\\c.html'],
	});
	assert.deepEqual(openCommand('win32', '/a b/c.html').args, ['/c', 'start', '""', '/a b/c.html']);
});

test('any other system gets xdg-open too', () => {
	for (const platform of ['freebsd', 'openbsd', 'sunos', 'aix']) {
		assert.deepEqual(openCommand(platform, '/x.html'), { command: 'xdg-open', args: ['/x.html'] }, platform);
	}
});

test('the path is passed through untouched, whatever is in it', () => {
	const path = '/tmp/it\'s "mine" & $HOME;ls/bookmarks.html';
	for (const platform of ['darwin', 'linux', 'win32']) {
		assert.equal(openCommand(platform, path).args.at(-1), path, platform);
	}
});
