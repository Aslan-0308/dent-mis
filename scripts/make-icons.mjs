import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, '..', 'public');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(w, h, pixel) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (w * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// "D" glyph coverage at normalized coords (0..1)
function insideD(u, v) {
  const stem = u >= 0.30 && u <= 0.405 && v >= 0.255 && v <= 0.745;
  const du = u - 0.405, dv = v - 0.5;
  const dist = Math.sqrt(du * du + dv * dv);
  const outer = du >= 0 && dist <= 0.245;
  const inner = du >= 0 && dist <= 0.145;
  return stem || (outer && !inner);
}

function makeIcon(size) {
  const SS = 3; // supersampling
  return encodePng(size, size, (x, y) => {
    // background gradient
    const u = x / size, v = y / size;
    const t = Math.min(1, Math.max(0, (u + v) / 2));
    let r = Math.round(26 + (17 - 26) * t);
    let g = Math.round(166 + (110 - 166) * t);
    let b = Math.round(166 + (126 - 166) * t);
    // soft highlight top-left
    const hx = u - 0.2, hy = v - 0.15;
    const hl = Math.max(0, 1 - Math.sqrt(hx * hx + hy * hy) * 1.7);
    r = Math.min(255, Math.round(r + hl * 26));
    g = Math.min(255, Math.round(g + hl * 26));
    b = Math.min(255, Math.round(b + hl * 26));

    // white glyph with antialiasing
    let hits = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        if (insideD((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size)) hits++;
      }
    }
    const a = hits / (SS * SS);
    r = Math.round(r * (1 - a) + 255 * a);
    g = Math.round(g * (1 - a) + 255 * a);
    b = Math.round(b * (1 - a) + 255 * a);
    return [r, g, b, 255];
  });
}

for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  fs.writeFileSync(path.join(outDir, name), makeIcon(size));
  console.log('wrote', name, size + 'x' + size);
}
