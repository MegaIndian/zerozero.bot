// Draws the app icon ("00" on a dark rounded square) as PNGs with no image
// tools needed: build/icons/icon.png (1024) and tray icons (16/32 px).
import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../build/icons/', import.meta.url));

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      // 4x4 supersampling for smooth edges
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const p = pixel((x + (sx + 0.5) / 4) / size, (y + (sy + 0.5) / 4) / size);
        r += p[0] * p[3]; g += p[1] * p[3]; b += p[2] * p[3]; a += p[3];
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = a ? r / a : 0; raw[o + 1] = a ? g / a : 0; raw[o + 2] = a ? b / a : 0; raw[o + 3] = (a / 16) * 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Two rings ("00"), as an ellipse band: inside outer ellipse, outside inner.
const ring = (x, y, cx, cy, rx, ry, t) => {
  const o = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
  const i = ((x - cx) / (rx - t)) ** 2 + ((y - cy) / (ry - t)) ** 2;
  return o <= 1 && i > 1;
};
const inRoundedSquare = (x, y, m, rad) => {
  const qx = Math.max(Math.abs(x - 0.5) - (0.5 - m - rad), 0);
  const qy = Math.max(Math.abs(y - 0.5) - (0.5 - m - rad), 0);
  return qx * qx + qy * qy <= rad * rad;
};

const appIcon = (x, y) => {
  if (!inRoundedSquare(x, y, 0.06, 0.18)) return [0, 0, 0, 0];
  if (ring(x, y, 0.335, 0.5, 0.15, 0.24, 0.065)) return [145, 70, 255, 1]; // Twitch purple
  if (ring(x, y, 0.665, 0.5, 0.15, 0.24, 0.065)) return [255, 48, 64, 1]; // YouTube red
  return [17, 17, 22, 1];
};
// Tray: plain black rings on transparent (macOS tints "Template" images).
const trayIcon = (x, y) =>
  ring(x, y, 0.27, 0.5, 0.21, 0.4, 0.12) || ring(x, y, 0.73, 0.5, 0.21, 0.4, 0.12) ? [0, 0, 0, 1] : [0, 0, 0, 0];
const trayColor = (x, y) =>
  ring(x, y, 0.27, 0.5, 0.21, 0.4, 0.12) ? [145, 70, 255, 1] : ring(x, y, 0.73, 0.5, 0.21, 0.4, 0.12) ? [255, 48, 64, 1] : [0, 0, 0, 0];

await mkdir(dir, { recursive: true });
await writeFile(dir + 'icon.png', png(1024, appIcon));
await writeFile(dir + 'trayTemplate.png', png(16, trayIcon));
await writeFile(dir + 'trayTemplate@2x.png', png(32, trayIcon));
await writeFile(dir + 'tray.png', png(32, trayColor));
console.log('Drew the icons into desktop/build/icons/');
