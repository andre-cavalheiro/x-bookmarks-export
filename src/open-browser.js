// Opens a file in the person's default browser (the --open option). The choice of command is a pure function so it can
// be tested without starting anything.

import { spawn } from 'node:child_process';

/**
 * The command that opens a file with whatever the system uses for it.
 * @param {string} platform A value of process.platform.
 * @param {string} path The file to open.
 * @returns {{ command: string, args: string[] }}
 */
export function openCommand(platform, path) {
	if (platform === 'darwin') return { command: 'open', args: [path] };
	// "start" treats a first quoted argument as the window title, so an empty one goes in front of the path.
	if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '""', path] };
	return { command: 'xdg-open', args: [path] };
}

/**
 * Starts the system's opener for the file and lets go of it: the browser keeps running after this program ends.
 * Resolves once the opener has started; rejects if it could not be started (for example no xdg-open).
 * @param {string} path The file to open.
 * @returns {Promise<void>}
 */
export function openBrowser(path) {
	const { command, args } = openCommand(process.platform, path);
	return new Promise((resolve, reject) => {
		let child;
		try {
			child = spawn(command, args, { detached: true, stdio: 'ignore' });
		} catch (error) {
			reject(error);
			return;
		}
		// Kept after the first event on purpose: an error event with nobody listening would crash the program.
		child.on('error', reject);
		child.once('spawn', () => {
			child.unref();
			resolve();
		});
	});
}
