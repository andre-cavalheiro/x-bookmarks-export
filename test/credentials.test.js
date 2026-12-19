import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toApiKey } from '../src/credentials.js';

const decode = (key) => Buffer.from(key, 'base64').toString('utf8');
const encode = (text) => Buffer.from(text, 'utf8').toString('base64');

test('builds an API key from a pasted cookie string', () => {
	const key = toApiKey('auth_token=abc123; ct0=def456; twid=u%3D789; unrelated=zzz');
	assert.equal(decode(key), 'auth_token=abc123;ct0=def456;twid=u%3D789;');
});

test('accepts a "Cookie:" header copied from the browser network tab', () => {
	const key = toApiKey('Cookie: guest_id=1; auth_token=abc123; ct0=def456; twid=u%3D789');
	assert.equal(decode(key), 'auth_token=abc123;ct0=def456;twid=u%3D789;');
});

test('keeps an existing API key as it is', () => {
	const apiKey = encode('auth_token=abc123;ct0=def456;twid=u%3D789;');
	assert.equal(toApiKey(apiKey), apiKey);
});

test('ignores whitespace and quotes around a pasted API key', () => {
	const apiKey = encode('auth_token=abc123;ct0=def456;twid=u%3D789;');
	assert.equal(toApiKey(`  "${apiKey}"\n`), apiKey);
	assert.equal(toApiKey(`'${apiKey}'`), apiKey);
});

test('rejects text that is neither a cookie string nor an API key', () => {
	assert.throws(() => toApiKey('hello world'), /doesn't look like/);
});

test('rejects cookies that are missing ct0', () => {
	assert.throws(() => toApiKey('auth_token=abc123; twid=u%3D789'), /ct0/);
});

test('rejects cookies that are missing auth_token', () => {
	assert.throws(() => toApiKey('ct0=def456; twid=u%3D789'), /auth_token/);
});

test('rejects cookies that are missing twid, which Rettiwt needs to learn your user id', () => {
	assert.throws(() => toApiKey('auth_token=abc123; ct0=def456'), /twid/);
});

test('rewrites a decoded twid (u=123) into the form Rettiwt can read', () => {
	assert.equal(decode(toApiKey('auth_token=a; ct0=b; twid=u=123')), 'auth_token=a;ct0=b;twid=u%3D123;');
	assert.equal(decode(toApiKey('auth_token=a; ct0=b; twid="u=123"')), 'auth_token=a;ct0=b;twid=u%3D123;');
});

test('rejects a twid that does not contain a user id', () => {
	assert.throws(() => toApiKey('auth_token=a; ct0=b; twid=nonsense'), /twid/);
});

test('rejects an API key whose twid Rettiwt would not be able to read', () => {
	assert.throws(() => toApiKey(encode('auth_token=a;ct0=b;')), /doesn't look like/);
	assert.throws(() => toApiKey(encode('auth_token=a;ct0=b;twid=nonsense;')), /doesn't look like/);
});

test('accepts an API key whose twid is in the quoted form the browser extension produces', () => {
	const apiKey = encode('auth_token=a;ct0=b;twid="u=123";');
	assert.equal(toApiKey(apiKey), apiKey);
});

test('rejects an API key that does not contain the login cookies', () => {
	assert.throws(() => toApiKey(encode('just some text')), /doesn't look like/);
});

test('rejects empty input', () => {
	assert.throws(() => toApiKey('   '), /empty/i);
});
