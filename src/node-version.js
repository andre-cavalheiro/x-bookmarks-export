// Rettiwt needs Node 22.21 or newer. Checked before Rettiwt is loaded, so people with an old Node
// get a sentence they can act on instead of a stack trace.

const MINIMUM = [22, 21];

/** @returns {string | undefined} A message if this Node version is too old, otherwise nothing. */
export function checkNodeVersion(version) {
	const [major, minor] = version.split('.').map(Number);
	const tooOld = major < MINIMUM[0] || (major === MINIMUM[0] && minor < MINIMUM[1]);
	if (!tooOld) return undefined;
	return (
		`This tool needs Node.js ${MINIMUM.join('.')} or newer, but you have v${version}.\n` +
		'Install the current LTS version from https://nodejs.org, open a new terminal, and run this again.'
	);
}
