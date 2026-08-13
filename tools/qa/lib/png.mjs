/**
 * Minimal PNG reader — dimensions always, RGBA pixels when the file is in a
 * format we can decode.
 *
 * Written by hand rather than pulled from npm so the QA suite has no image
 * dependency: `dimensions()` is a header read, and `decode()` is IDAT inflate
 * plus scanline unfiltering, both of which node's built-in zlib covers.
 *
 * Supports 8-bit non-interlaced truecolour (colour type 2) and truecolour +
 * alpha (colour type 6), which is what canvas `toDataURL` and every asset in
 * `public/art/neo/` produces. Anything else returns null so callers can skip
 * the check honestly instead of asserting against garbage.
 */
import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function chunks(buf) {
  const out = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    out.push({ type, data: buf.subarray(off + 8, off + 8 + len) });
    off += 12 + len; // length + type + data + crc
    if (type === 'IEND') break;
  }
  return out;
}

/** `{ w, h, bitDepth, colorType, interlace }`, or null if not a PNG. */
export function dimensions(file) {
  const buf = readFileSync(file);
  if (!buf.subarray(0, 8).equals(SIG)) return null;
  const ihdr = chunks(buf).find((c) => c.type === 'IHDR');
  if (!ihdr) return null;
  return {
    w: ihdr.data.readUInt32BE(0),
    h: ihdr.data.readUInt32BE(4),
    bitDepth: ihdr.data[8],
    colorType: ihdr.data[9],
    interlace: ihdr.data[12],
  };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/**
 * `{ w, h, data }` with `data` as RGBA bytes, or null when the format is one we
 * deliberately do not handle (paletted, 16-bit, interlaced).
 */
export function decode(file) {
  const meta = dimensions(file);
  if (!meta) return null;
  const { w, h, bitDepth, colorType, interlace } = meta;
  if (bitDepth !== 8 || interlace !== 0) return null;
  if (colorType !== 2 && colorType !== 6) return null;

  const buf = readFileSync(file);
  const idat = Buffer.concat(chunks(buf).filter((c) => c.type === 'IDAT').map((c) => c.data));
  const raw = inflateSync(idat);

  const channels = colorType === 6 ? 4 : 3;
  const stride = w * channels;
  const out = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride); // scanline above, zeroed for row 0
  let pos = 0;

  for (let y = 0; y < h; y++) {
    const filter = raw[pos++];
    const line = Buffer.from(raw.subarray(pos, pos + stride));
    pos += stride;

    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0; // left
      const b = prev[i]; // up
      const c = i >= channels ? prev[i - channels] : 0; // up-left
      switch (filter) {
        case 1: line[i] = (line[i] + a) & 255; break;
        case 2: line[i] = (line[i] + b) & 255; break;
        case 3: line[i] = (line[i] + ((a + b) >> 1)) & 255; break;
        case 4: line[i] = (line[i] + paeth(a, b, c)) & 255; break;
        default: break; // 0 = none
      }
    }

    for (let x = 0; x < w; x++) {
      const s = x * channels;
      const d = (y * w + x) * 4;
      out[d] = line[s];
      out[d + 1] = line[s + 1];
      out[d + 2] = line[s + 2];
      out[d + 3] = channels === 4 ? line[s + 3] : 255;
    }
    prev = line;
  }

  return { w, h, data: out };
}

/** Fraction of pixels with alpha above `min` — 0 means fully transparent. */
export function alphaCoverage(img, min = 8) {
  let n = 0;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] > min) n++;
  return n / (img.w * img.h);
}

/** Max alpha found in the four corner boxes. 0 = cleanly keyed. */
export function cornerAlpha(img, box = 3) {
  const { w, h, data } = img;
  let max = 0;
  const corners = [
    [0, 0],
    [w - box, 0],
    [0, h - box],
    [w - box, h - box],
  ];
  for (const [ox, oy] of corners) {
    for (let y = oy; y < oy + box; y++) {
      for (let x = ox; x < ox + box; x++) {
        const a = data[(y * w + x) * 4 + 3];
        if (a > max) max = a;
      }
    }
  }
  return max;
}
