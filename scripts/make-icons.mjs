// Builds the app icons for the installable web app (PWA).
// Usage: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function writePng(file, size, pixelFn) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixelFn(x + 0.5, y + 0.5, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  writeFileSync(file, png);
}

const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const BG = hex(0x0a0d13);
const BG2 = hex(0x141a24);
const GOLD = hex(0xe2b463);
const GOLD_HI = hex(0xffd489);

function makePixel(maskable) {
  return (x, y, size) => {
    const cx = size / 2;
    const cy = size / 2;
    const u = (x - cx) / size;
    const v = (y - cy) / size;
    const r = Math.hypot(u, v);
    const inner = maskable ? 0.19 : 0.25;
    const outer = maskable ? 0.235 : 0.3;
    const lineW = maskable ? 0.022 : 0.03;

    // Rounded square mask for the normal icon.
    if (!maskable) {
      const bx = Math.abs(u);
      const by = Math.abs(v);
      const rad = 0.22;
      const qx = Math.max(bx - (0.5 - rad), 0);
      const qy = Math.max(by - (0.5 - rad), 0);
      if (Math.hypot(qx, qy) > rad) return [0, 0, 0, 0];
    }

    // Background gradient.
    const t = Math.min(1, Math.max(0, (u + v + 1.1) / 2.2));
    let col = [0, 0, 0];
    for (let i = 0; i < 3; i++) col[i] = Math.round(BG2[i] * (1 - t) + BG[i] * t);

    const inRing = r >= inner - lineW / 2 && r <= inner + lineW / 2;
    const crossV = Math.abs(u) <= lineW / 2 && Math.abs(v) >= inner * 0.45 && Math.abs(v) <= outer;
    const crossH = Math.abs(v) <= lineW / 2 && Math.abs(u) >= inner * 0.45 && Math.abs(u) <= outer;
    const inDot = r <= (maskable ? 0.035 : 0.045);

    if (inRing || crossV || crossH || inDot) {
      const hi = Math.min(1, Math.max(0, r / outer));
      col = [0, 1, 2].map((i) => Math.round(GOLD_HI[i] * (1 - hi) + GOLD[i] * hi));
      return [...col, 255];
    }
    return [...col, 255];
  };
}

writePng(join(outDir, 'icon-192.png'), 192, makePixel(false));
writePng(join(outDir, 'icon-512.png'), 512, makePixel(false));
writePng(join(outDir, 'icon-maskable-512.png'), 512, makePixel(true));
console.log('Icons written to', outDir);
