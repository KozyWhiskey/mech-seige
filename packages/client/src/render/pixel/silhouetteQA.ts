/**
 * Baked-sprite QA helpers — MECH-VISUAL-SPEC §6.4.
 */

import type { PixelBuffer } from './buffer';

function hexAt(data: Uint8ClampedArray, w: number, x: number, y: number): number {
  const i = (y * w + x) * 4;
  if (data[i + 3] === 0) return -1;
  return ((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!) >>> 0;
}

export function countColorPixels(buf: PixelBuffer, colorHex: number): number {
  const { w, h, data } = buf;
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (hexAt(data, w, x, y) === colorHex) n++;
    }
  }
  return n;
}

/** 4-connected opaque blobs — head/torso/legs/gun should separate at bake scale. */
export function countOpaqueComponents(buf: PixelBuffer): number {
  const { w, h, data } = buf;
  const seen = new Uint8Array(w * h);
  let components = 0;

  const stack: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (seen[start] || data[start * 4 + 3] === 0) continue;
      components++;
      stack.push(start);
      seen[start] = 1;
      while (stack.length > 0) {
        const ci = stack.pop()!;
        const cx = ci % w;
        const cy = (ci / w) | 0;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const ni = ny * w + nx;
          if (seen[ni] || data[ni * 4 + 3] === 0) continue;
          seen[ni] = 1;
          stack.push(ni);
        }
      }
    }
  }
  return components;
}

/** Solid blobs excluding Void — matches bake dilate connectivity. */
export function countSolidComponents(buf: PixelBuffer, voidHex: number): number {
  const { w, h, data } = buf;
  const seen = new Uint8Array(w * h);
  let components = 0;
  const stack: number[] = [];

  const isSolid = (x: number, y: number): boolean => {
    const i = (y * w + x) * 4;
    if (data[i + 3] === 0) return false;
    const hex = ((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!) >>> 0;
    return hex !== voidHex;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (seen[start] || !isSolid(x, y)) continue;
      components++;
      stack.push(start);
      seen[start] = 1;
      while (stack.length > 0) {
        const ci = stack.pop()!;
        const cx = ci % w;
        const cy = (ci / w) | 0;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const ni = ny * w + nx;
          if (seen[ni] || !isSolid(nx, ny)) continue;
          seen[ni] = 1;
          stack.push(ni);
        }
      }
    }
  }
  return components;
}

/**
 * True when non-void opaque mass exists above the visor band (Siege §6.1).
 * When `glow` is provided, only glowing Visor Slit pixels define the band —
 * Foundry Red paint highlights share the same hex and must not count.
 */
export function shoulderMassAboveVisor(
  buf: PixelBuffer,
  visorHex: number,
  voidHex: number,
  glow?: PixelBuffer,
): boolean {
  const { w, h, data } = buf;
  const gd = glow?.data;
  let visorMinY = h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (hexAt(data, w, x, y) !== visorHex) continue;
      if (gd) {
        const si = (y * w + x) * 4;
        if (gd[si + 3]! === 0) continue;
      }
      visorMinY = Math.min(visorMinY, y);
    }
  }
  if (visorMinY >= h) return false;
  for (let y = 0; y < visorMinY; y++) {
    for (let x = 0; x < w; x++) {
      const hex = hexAt(data, w, x, y);
      if (hex < 0 || hex === voidHex) continue;
      return true;
    }
  }
  return false;
}
