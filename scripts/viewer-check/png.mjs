// A tiny PNG maker for the fake X image server (browser.mjs): one flat colour at any size, a valid PNG made with Node's own zlib.
import { deflateSync } from 'node:zlib';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});

function crc32(bytes) {
	let crc = 0xffffffff;
	for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

// One PNG chunk: length, type, data, CRC of type and data.
function chunk(type, data) {
	const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(typed));
	return Buffer.concat([length, typed, crc]);
}

// A `width` by `height` PNG (8-bit RGB) filled with `rgb`, [r, g, b] from 0 to 255.
export function makePng(width, height, rgb) {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8; // bits per sample
	header[9] = 2; // colour type: RGB
	const row = Buffer.alloc(1 + width * 3); // filter byte 0, then the pixels
	for (let x = 0; x < width; x += 1) row.set(rgb, 1 + x * 3);
	const raw = Buffer.alloc(row.length * height);
	for (let y = 0; y < height; y += 1) row.copy(raw, y * row.length);
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
