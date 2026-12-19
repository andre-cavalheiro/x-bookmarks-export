// Turns whatever the user pasted into the base64 "API key" that Rettiwt expects.
//
// Rettiwt's API key is just base64("auth_token=...;ct0=...;twid=...;"), so we accept either:
//   1. a ready-made API key (from the Rettiwt Auth Helper extension), or
//   2. the raw cookies (e.g. a "Cookie:" header, or "auth_token=..; ct0=..; twid=..")
// and do the encoding ourselves, so nobody has to run btoa() in a browser console.

// Rettiwt needs all three: it reads your user id out of `twid` and refuses to run without it.
const REQUIRED = ['auth_token', 'ct0', 'twid'];
const OPTIONAL = ['kdt'];

// The value of the twid cookie: u%3D123 (as sent over the wire) or u=123, optionally quoted.
const TWID_VALUE = /^"?u(?:=|%3D)(\d+)"?$/i;
// The only two spellings Rettiwt's own key parser (AuthService.getUserId) can read.
const TWID_READABLE_BY_RETTIWT = /twid="u=\d+"|twid=u%3D\d+;/;

const looksLikeCookies = (text) => /(^|[;\s])(auth_token|ct0)=/.test(text);

function parseCookies(text) {
	const cookies = {};
	for (const part of text.replace(/^\s*cookie:\s*/i, '').split(';')) {
		const eq = part.indexOf('=');
		if (eq === -1) continue;
		cookies[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
	}
	return cookies;
}

/**
 * @param {string} input An API key, or a string of cookies.
 * @returns {string} A Rettiwt API key.
 */
export function toApiKey(input) {
	const text = String(input ?? '')
		.trim()
		.replace(/^["'`]+|["'`]+$/g, '')
		.trim();

	if (!text) {
		throw new Error('The key is empty.');
	}

	if (looksLikeCookies(text)) {
		const cookies = parseCookies(text);
		for (const name of REQUIRED) {
			if (!cookies[name]) {
				throw new Error(`The cookies you pasted are missing "${name}". Copy ${REQUIRED.slice(0, -1).join(', ')} and ${REQUIRED.at(-1)} from a logged-in x.com tab.`);
			}
		}
		const twid = TWID_VALUE.exec(cookies.twid);
		if (!twid) {
			throw new Error('The "twid" cookie does not contain a user id (it should look like u%3D1234567890).');
		}
		cookies.twid = `u%3D${twid[1]}`;

		const names = [...REQUIRED, ...OPTIONAL].filter((name) => cookies[name]);
		const joined = names.map((name) => `${name}=${cookies[name]};`).join('');
		return Buffer.from(joined, 'utf8').toString('base64');
	}

	const decoded = Buffer.from(text, 'base64').toString('utf8');
	if (decoded.includes('auth_token=') && decoded.includes('ct0=') && TWID_READABLE_BY_RETTIWT.test(decoded)) {
		return text;
	}

	throw new Error(
		"That doesn't look like a Rettiwt API key or a cookie string. " +
			'Expected either the key from the Rettiwt Auth Helper extension, or text like "auth_token=...; ct0=...".',
	);
}
