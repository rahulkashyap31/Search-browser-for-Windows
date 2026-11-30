'use strict';

// Pure-Node PNG + multi-resolution Windows ICO generator (no native/GPU deps).
// Draws Search's signature white rounded-square plate with dark pill & "S" cutout.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// CRC32 table for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8);  // bit depth
  ihdr.writeUInt8(6, 9);  // RGBA
  ihdr.writeUInt8(0, 10); // compression
  ihdr.writeUInt8(0, 11); // filter
  ihdr.writeUInt8(0, 12); // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

// Signed distance to a rounded rectangle centered at (cx, cy) with half-size (hx, hy) and radius r
function sdRoundedBox(px, py, cx, cy, hx, hy, r) {
  const dx = Math.abs(px - cx) - hx + r;
  const dy = Math.abs(py - cy) - hy + r;
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return out + inside - r;
}

// Signed distance to a capsule/pill horizontally
function sdCapsule(px, py, ax, ay, bx, by, r) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay || 1)));
  return Math.hypot(pax - bax * h, pay - bay * h) - r;
}

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

// Crisp Search icon rasterizer with 4x4 supersampling
function renderSearchIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const sub = 4;
  const invSub2 = 1 / (sub * sub);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let accR = 0, accG = 0, accB = 0, accA = 0;

      for (let sy = 0; sy < sub; sy++) {
        for (let sx = 0; sx < sub; sx++) {
          // Normalized coordinates in [0, 1]
          const u = (px + (sx + 0.5) / sub) / size;
          const v = (py + (sy + 0.5) / sub) / size;

          // Plate: 82% of icon, rounded corners (22.37% of plate)
          const plateHalf = 0.41;
          const plateRad = 0.82 * 0.2237;
          const dPlate = sdRoundedBox(u, v, 0.5, 0.5, plateHalf, plateHalf, plateRad);
          const dShadow = sdRoundedBox(u, v, 0.5, 0.515, plateHalf, plateHalf, plateRad);

          // Pill mark inside plate (width ~0.62, height ~0.28)
          const dPill = sdRoundedBox(u, v, 0.5, 0.5, 0.31, 0.14, 0.14);

          // Minimalist "S" cutout inside left side of pill (centered at 0.34, 0.5)
          const sTopArc = Math.abs(Math.hypot(u - 0.335, v - 0.468) - 0.036) - 0.013;
          const sBotArc = Math.abs(Math.hypot(u - 0.335, v - 0.532) - 0.036) - 0.013;
          const topMask = v <= 0.49 ? sTopArc : 1;
          const botMask = v >= 0.51 ? sBotArc : 1;
          const diag = sdCapsule(u, v, 0.305, 0.478, 0.365, 0.522, 0.013);
          const dCutout = Math.min(topMask, botMask, diag);

          let r = 0, g = 0, b = 0, a = 0;

          // Subtle drop shadow
          if (dShadow < 0.03 && dPlate > 0) {
            const sa = clamp01(1 - dShadow / 0.03) * 0.16;
            r = 0; g = 0; b = 0; a = sa;
          }

          // White plate + subtle border
          if (dPlate <= 0.004) {
            const plateAlpha = clamp01((0.004 - dPlate) / 0.008);
            const border = dPlate > -0.008 ? 0.91 : 1.0;
            const pr = 255 * border;
            const pg = 255 * border;
            const pb = 255 * border;

            // Blend plate over shadow
            a = plateAlpha + a * (1 - plateAlpha);
            r = pr * plateAlpha + r * (1 - plateAlpha);
            g = pg * plateAlpha + g * (1 - plateAlpha);
            b = pb * plateAlpha + b * (1 - plateAlpha);

            // Dark ink pill (#171717 = 23,23,23) minus "S" cutout
            if (dPill <= 0.003 && dCutout > 0) {
              const pillAlpha = clamp01((0.003 - dPill) / 0.006) * clamp01(dCutout / 0.006);
              r = 23 * pillAlpha + r * (1 - pillAlpha);
              g = 23 * pillAlpha + g * (1 - pillAlpha);
              b = 23 * pillAlpha + b * (1 - pillAlpha);
            }
          }

          accR += r * a;
          accG += g * a;
          accB += b * a;
          accA += a;
        }
      }

      const outA = accA * invSub2;
      const idx = (py * size + px) * 4;
      if (outA > 0.001) {
        rgba[idx + 0] = Math.round(clamp01(accR / accA) * 255 / 255);
        rgba[idx + 1] = Math.round(clamp01(accG / accA) * 255 / 255);
        rgba[idx + 2] = Math.round(clamp01(accB / accA) * 255 / 255);
        // accR already in 0..255 scale
        rgba[idx + 0] = Math.min(255, Math.round(accR / accA));
        rgba[idx + 1] = Math.min(255, Math.round(accG / accA));
        rgba[idx + 2] = Math.min(255, Math.round(accB / accA));
        rgba[idx + 3] = Math.min(255, Math.round(outA * 255));
      }
    }
  }

  return encodePng(size, size, rgba);
}

function packIco(entries) {
  const count = entries.length;
  const headerSize = 6 + count * 16;
  let offset = headerSize;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const payloads = [];
  entries.forEach(({ size, buffer }, i) => {
    const pos = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, pos + 0);
    header.writeUInt8(size >= 256 ? 0 : size, pos + 1);
    header.writeUInt8(0, pos + 2);
    header.writeUInt8(0, pos + 3);
    header.writeUInt16LE(1, pos + 4);
    header.writeUInt16LE(32, pos + 6);
    header.writeUInt32LE(buffer.length, pos + 8);
    header.writeUInt32LE(offset, pos + 12);
    offset += buffer.length;
    payloads.push(buffer);
  });
  return Buffer.concat([header, ...payloads]);
}

function generateIcons(outDir = path.join(__dirname, '..', 'build')) {
  fs.mkdirSync(outDir, { recursive: true });
  const sizes = [16, 32, 48, 64, 256];
  const entries = sizes.map((size) => ({
    size,
    buffer: renderSearchIcon(size)
  }));
  const png256 = entries.find((e) => e.size === 256).buffer;
  const ico = packIco(entries);
  fs.writeFileSync(path.join(outDir, 'icon.png'), png256);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
  return {
    pngPath: path.join(outDir, 'icon.png'),
    icoPath: path.join(outDir, 'icon.ico')
  };
}

if (require.main === module) {
  const outDir = path.join(__dirname, '..', 'build');
  const force = process.argv.includes('--force');
  const icoPath = path.join(outDir, 'icon.ico');
  const pngPath = path.join(outDir, 'icon.png');
  if (!force && fs.existsSync(icoPath) && fs.existsSync(pngPath)) {
    console.log('Icons already exist (pass --force to regenerate):', pngPath, icoPath);
  } else {
    const res = generateIcons(outDir);
    console.log('Generated:', res.pngPath, res.icoPath);
  }
}

module.exports = { generateIcons, renderSearchIcon, packIco };
