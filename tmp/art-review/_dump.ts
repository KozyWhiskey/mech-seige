import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHASSIS, WEAPONS, DEFAULT_LOADOUTS } from '@mech/content';
import { composeMechPixels, resolveLoadoutWeapons } from '../../packages/client/src/render/pixel/compose.ts';
import { TEAM_COLORS } from '../../packages/client/src/render/palette.ts';

const outDir = dirname(fileURLToPath(import.meta.url));
mkdirSync(outDir, { recursive: true });

function crc32(buf: Buffer): number {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
function writePng(path: string, w: number, h: number, rgba: Buffer): void {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  writeFileSync(path, png);
}
function scaleNearest(src: Buffer, sw: number, sh: number, scale: number) {
  const dw = sw * scale;
  const dh = sh * scale;
  const out = Buffer.alloc(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const sx = Math.floor(x / scale);
      const sy = Math.floor(y / scale);
      const si = (sy * sw + sx) * 4;
      const di = (y * dw + x) * 4;
      out[di] = src[si]!;
      out[di + 1] = src[si + 1]!;
      out[di + 2] = src[si + 2]!;
      out[di + 3] = src[si + 3]!;
    }
  }
  return { w: dw, h: dh, data: out };
}

const SCALE = 6;

for (const [id, chassis] of Object.entries(CHASSIS)) {
  const loadout = DEFAULT_LOADOUTS[id as keyof typeof DEFAULT_LOADOUTS];
  const weapons = resolveLoadoutWeapons(loadout.hardpoints, WEAPONS);
  const bare = chassis.hardpoints.map(() => null);
  for (const [tag, fitted] of [
    ['armed', weapons],
    ['bare', bare],
  ] as const) {
    const composed = composeMechPixels(chassis, {
      className: chassis.className,
      pose: 'stand',
      deployed: chassis.canDeploy && chassis.className === 'Siege',
      destroyedSections: { legs: false, torso: false, arms: false },
      wrecked: false,
      teamAccent: TEAM_COLORS[0]!,
      weapons: fitted as any,
      aimHardpoint: null,
    });
    const full = composed.body.clone();
    const pivot = composed.aimPivot;
    const by = pivot.y - Math.floor(composed.barrel.h / 2);
    full.blit(composed.barrel, pivot.x, by);
    for (let i = 0; i < full.data.length; i += 4) {
      if (full.data[i + 3] === 0) {
        full.data[i] = 0;
        full.data[i + 1] = 0;
        full.data[i + 2] = 0;
        full.data[i + 3] = 255;
      }
    }
    const scaled = scaleNearest(Buffer.from(full.data), full.w, full.h, SCALE);
    const path = join(outDir, `${id}-${tag}.png`);
    writePng(path, scaled.w, scaled.h, scaled.data);
    console.log(
      'wrote',
      path,
      (fitted as any[]).map((w) => w?.family ?? '-').join('/'),
    );
  }
}
