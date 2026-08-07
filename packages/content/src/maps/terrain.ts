/**
 * Deterministic terrain authoring toolkit.
 *
 * Rules this module obeys, without exception:
 *   - No `Math.random()`. All variation comes from a seeded xorshift32.
 *   - Integer arithmetic only for anything that reaches the grid. Trigonometry
 *     uses an integer Bhaskara sine approximation (`isin`) rather than
 *     `Math.sin`, so the same seed produces byte-identical terrain on every
 *     platform and every engine version, forever.
 *   - `Math.sqrt` is used for circle spans only; IEEE-754 mandates it be
 *     correctly rounded, so it is deterministic across platforms.
 *
 * Maps are authored as a mutable `Grid` of material bytes, then frozen into an
 * `RleTerrain` for shipping.
 */

import type { RleTerrain } from '@mech/sim';
import { MATERIAL } from '../schema.js';

// ---------------------------------------------------------------------------
// Deterministic RNG
// ---------------------------------------------------------------------------

export interface Rng {
  /** Raw uint32. */
  u32(): number;
  /** Inclusive integer in [min, max]. */
  int(min: number, max: number): number;
  /** Integer in [-span, span]. */
  jitter(span: number): number;
}

export function makeRng(seed: number): Rng {
  let s = seed | 0;
  if (s === 0) s = 0x1a2b3c4d;
  const u32 = (): number => {
    s ^= s << 13;
    s |= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s |= 0;
    return s >>> 0;
  };
  // Discard the first few outputs so nearby seeds diverge immediately.
  u32();
  u32();
  u32();
  return {
    u32,
    int: (min, max) => (max <= min ? min : min + (u32() % (max - min + 1))),
    jitter: (span) => (span <= 0 ? 0 : (u32() % (span * 2 + 1)) - span),
  };
}

// ---------------------------------------------------------------------------
// Integer trigonometry
// ---------------------------------------------------------------------------

/**
 * Bhaskara I sine approximation, scaled to +/-1024. Integer in, integer out.
 * Max error ~0.16% of full scale — far below one terrain pixel at our
 * amplitudes, and identical everywhere because there are no floats involved.
 */
export function isin(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  let sign = 1;
  if (d >= 180) {
    d -= 180;
    sign = -1;
  }
  const t = d * (180 - d);
  return sign * Math.trunc((4 * t * 1024) / (40500 - t));
}

export function icos(deg: number): number {
  return isin(deg + 90);
}

/** `amplitude * sin(deg)`, truncated to an integer. */
export function wave(deg: number, amplitude: number): number {
  return Math.trunc((isin(deg) * amplitude) / 1024);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// Grid
// ---------------------------------------------------------------------------

/** Thickness of the indestructible bedrock shell on every map. */
export const BEDROCK_FLOOR = 12;
export const BEDROCK_WALL = 8;

export interface Stratum {
  mat: number;
  /** Depth in pixels. The final stratum extends to the bottom of the map. */
  depth: number;
}

export class Grid {
  readonly width: number;
  readonly height: number;
  readonly cells: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.cells = new Uint8Array(width * height); // zero-filled === Material.Air
  }

  get(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return MATERIAL.Bedrock;
    return this.cells[y * this.width + x];
  }

  set(x: number, y: number, mat: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.cells[y * this.width + x] = mat;
  }

  /** Writes only where the target cell is currently air. */
  setIfAir(x: number, y: number, mat: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = y * this.width + x;
    if (this.cells[i] === MATERIAL.Air) this.cells[i] = mat;
  }

  fillRect(x0: number, y0: number, w: number, h: number, mat: number): void {
    const xEnd = clamp(x0 + w, 0, this.width);
    const yEnd = clamp(y0 + h, 0, this.height);
    for (let y = clamp(y0, 0, this.height); y < yEnd; y++) {
      const row = y * this.width;
      for (let x = clamp(x0, 0, this.width); x < xEnd; x++) this.cells[row + x] = mat;
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, mat: number): void {
    if (rx <= 0 || ry <= 0) return;
    for (let dy = -ry; dy <= ry; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= this.height) continue;
      // half-span = rx * sqrt(1 - (dy/ry)^2), evaluated without float drift
      const inner = ry * ry - dy * dy;
      if (inner < 0) continue;
      const span = Math.trunc((rx * Math.trunc(Math.sqrt(inner) * 1024)) / (ry * 1024));
      const row = y * this.width;
      const xa = clamp(cx - span, 0, this.width - 1);
      const xb = clamp(cx + span, 0, this.width - 1);
      for (let x = xa; x <= xb; x++) this.cells[row + x] = mat;
    }
  }

  fillCircle(cx: number, cy: number, r: number, mat: number): void {
    this.fillEllipse(cx, cy, r, r, mat);
  }

  /** Carves to air, but never through bedrock. */
  carveCircle(cx: number, cy: number, r: number): void {
    if (r <= 0) return;
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= this.height) continue;
      const inner = r * r - dy * dy;
      if (inner < 0) continue;
      const span = Math.trunc(Math.sqrt(inner));
      const row = y * this.width;
      const xa = clamp(cx - span, 0, this.width - 1);
      const xb = clamp(cx + span, 0, this.width - 1);
      for (let x = xa; x <= xb; x++) {
        if (this.cells[row + x] !== MATERIAL.Bedrock) this.cells[row + x] = MATERIAL.Air;
      }
    }
  }

  /** Topmost solid y in a column, or `height` when the column is empty. */
  topSolid(x: number): number {
    if (x < 0 || x >= this.width) return this.height;
    for (let y = 0; y < this.height; y++) {
      if (this.cells[y * this.width + x] !== MATERIAL.Air) return y;
    }
    return this.height;
  }

  /** Wraps the playfield in indestructible bedrock so nothing leaves the world. */
  addBedrockShell(): void {
    this.fillRect(0, this.height - BEDROCK_FLOOR, this.width, BEDROCK_FLOOR, MATERIAL.Bedrock);
    this.fillRect(0, 0, BEDROCK_WALL, this.height, MATERIAL.Bedrock);
    this.fillRect(this.width - BEDROCK_WALL, 0, BEDROCK_WALL, this.height, MATERIAL.Bedrock);
  }

  toRle(): RleTerrain {
    const runs: number[] = [];
    const n = this.cells.length;
    let mat = this.cells[0];
    let len = 1;
    for (let i = 1; i < n; i++) {
      const c = this.cells[i];
      if (c === mat) {
        len++;
      } else {
        runs.push(mat, len);
        mat = c;
        len = 1;
      }
    }
    runs.push(mat, len);
    return { width: this.width, height: this.height, runs };
  }
}

// ---------------------------------------------------------------------------
// Heightfield helpers
// ---------------------------------------------------------------------------

/** Fills every column from its surface height down, following a strata recipe. */
export function fillColumns(g: Grid, heights: Int32Array, strata: Stratum[]): void {
  const last = strata.length - 1;
  for (let x = 0; x < g.width; x++) {
    const top = clamp(heights[x], 0, g.height);
    let si = 0;
    let used = 0;
    for (let y = top; y < g.height; y++) {
      while (si < last && used >= strata[si].depth) {
        si++;
        used = 0;
      }
      g.cells[y * g.width + x] = strata[si].mat;
      used++;
    }
  }
}

/** Box-blur a heightfield in place. Integer averaging; deterministic. */
export function smoothHeights(heights: Int32Array, radius: number, passes = 1): void {
  const n = heights.length;
  const tmp = new Int32Array(n);
  for (let p = 0; p < passes; p++) {
    for (let x = 0; x < n; x++) {
      let sum = 0;
      let count = 0;
      for (let d = -radius; d <= radius; d++) {
        const i = clamp(x + d, 0, n - 1);
        sum += heights[i];
        count++;
      }
      tmp[x] = Math.trunc(sum / count);
    }
    heights.set(tmp);
  }
}

// ---------------------------------------------------------------------------
// Spawn selection
// ---------------------------------------------------------------------------

export interface SpawnOptions {
  count: number;
  /** Distance kept clear of the left/right bedrock walls. */
  margin: number;
  /** Half-width of the mech footprint that must be supported. */
  footprint?: number;
  /** Maximum surface height variation tolerated across the footprint. */
  maxRoughness?: number;
  /** Minimum clear air above the surface. */
  headroom?: number;
}

/**
 * Picks evenly spread spawn columns that sit on genuine terrain: solid ground
 * that is *not* just the bedrock floor, flat enough to stand on, with clear
 * air overhead. Search is deterministic (outward from the ideal position).
 */
export function pickSpawns(g: Grid, opts: SpawnOptions): { x: number }[] {
  const { count, margin } = opts;
  const footprint = opts.footprint ?? 20;
  const maxRoughness = opts.maxRoughness ?? 22;
  const headroom = opts.headroom ?? 48;
  const floorTop = g.height - BEDROCK_FLOOR;

  const viable = (x: number): boolean => {
    if (x - footprint < margin || x + footprint > g.width - margin) return false;
    let lo = g.height;
    let hi = 0;
    for (let d = -footprint; d <= footprint; d++) {
      const t = g.topSolid(x + d);
      // Must be real terrain standing above the bedrock floor, with headroom.
      if (t >= floorTop || t < headroom) return false;
      if (t < lo) lo = t;
      if (t > hi) hi = t;
    }
    return hi - lo <= maxRoughness;
  };

  const chosen: number[] = [];
  const span = g.width - 2 * margin;
  const minGap = Math.trunc(span / (count * 2));

  for (let i = 0; i < count; i++) {
    const ideal = margin + Math.trunc((span * (2 * i + 1)) / (2 * count));
    let found = -1;
    for (let radius = 0; radius <= span && found < 0; radius += 2) {
      for (const x of radius === 0 ? [ideal] : [ideal - radius, ideal + radius]) {
        if (x < 0 || x >= g.width) continue;
        if (!viable(x)) continue;
        let clash = false;
        for (const c of chosen) if (Math.abs(c - x) < minGap) clash = true;
        if (clash) continue;
        found = x;
        break;
      }
    }
    if (found >= 0) chosen.push(found);
  }

  // Relax the flatness requirement rather than ship a map with too few spawns.
  if (chosen.length < count) {
    for (let x = margin + footprint; x + footprint < g.width - margin && chosen.length < count; x++) {
      const t = g.topSolid(x);
      if (t >= floorTop || t < headroom) continue;
      let clash = false;
      for (const c of chosen) if (Math.abs(c - x) < 24) clash = true;
      if (!clash) chosen.push(x);
    }
  }

  chosen.sort((a, b) => a - b);
  return chosen.map((x) => ({ x }));
}
