/**
 * Seeded xorshift128 PRNG.
 *
 * Every function is pure: it takes an `RngState` and returns a NEW state
 * alongside the drawn value. Nothing here mutates its input and
 * `Math.random()` is never called.
 */

import type { Fixed, RngState } from '../types.js';
import { FIXED_ONE } from '../types.js';

export interface RngResult<T> {
  state: RngState;
  value: T;
}

/** splitmix32 — used only to expand a single 32-bit seed into four words. */
function splitmix32(x: number): number {
  let z = (x + 0x9e3779b9) | 0;
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
  return (z ^ (z >>> 15)) >>> 0;
}

/**
 * Build an RngState from a 32-bit seed. The all-zero state is degenerate for
 * xorshift, so it is nudged to a fixed non-zero constant.
 */
export function createRng(seed: number): RngState {
  let s = seed | 0;
  const a = splitmix32(s);
  s = a | 0;
  const b = splitmix32(s);
  s = b | 0;
  const c = splitmix32(s);
  s = c | 0;
  const d = splitmix32(s);
  if ((a | b | c | d) === 0) {
    return { a: 0x9e3779b9, b: 0x243f6a88, c: 0xb7e15162, d: 0x85ebca6b };
  }
  return { a: a >>> 0, b: b >>> 0, c: c >>> 0, d: d >>> 0 };
}

export function cloneRng(s: RngState): RngState {
  return { a: s.a, b: s.b, c: s.c, d: s.d };
}

/** Marsaglia xorshift128. Returns an unsigned 32-bit integer. */
export function nextU32(s: RngState): RngResult<number> {
  const x = s.a | 0;
  let t = x ^ (x << 11);
  t = t ^ (t >>> 8);
  const w = s.d | 0;
  const nw = (w ^ (w >>> 19) ^ t) >>> 0;
  return {
    state: { a: s.b >>> 0, b: s.c >>> 0, c: s.d >>> 0, d: nw },
    value: nw,
  };
}

/**
 * Uniform integer in [min, max) — max exclusive, matching array indexing.
 * Uses rejection sampling so the distribution is exactly uniform (and the
 * rejection loop is itself deterministic).
 */
export function nextInt(s: RngState, min: number, max: number): RngResult<number> {
  const lo = Math.trunc(min);
  const hi = Math.trunc(max);
  const range = hi - lo;
  if (range <= 1) return { state: s, value: lo };

  // Largest multiple of `range` that fits in 2^32; anything above is rejected.
  const limit = 4294967296 - (4294967296 % range);
  let st = s;
  for (let guard = 0; guard < 64; guard++) {
    const r = nextU32(st);
    st = r.state;
    if (r.value < limit) return { state: st, value: lo + (r.value % range) };
  }
  // Statistically unreachable; keep it deterministic rather than looping forever.
  const r = nextU32(st);
  return { state: r.state, value: lo + (r.value % range) };
}

/** Uniform integer in [min, max] — max inclusive. */
export function nextIntInclusive(s: RngState, min: number, max: number): RngResult<number> {
  return nextInt(s, min, max + 1);
}

/** Uniform Fixed in [0, 1). Resolution is 1/65536, the full Q16.16 mantissa. */
export function nextFixed01(s: RngState): RngResult<Fixed> {
  const r = nextU32(s);
  return { state: r.state, value: (r.value >>> 16) as Fixed };
}

/** Uniform Fixed in [lo, hi]. */
export function nextFixedRange(s: RngState, lo: Fixed, hi: Fixed): RngResult<Fixed> {
  const r = nextFixed01(s);
  const span = hi - lo;
  const v = lo + Math.round((span * r.value) / FIXED_ONE);
  return { state: r.state, value: v as Fixed };
}

export function nextBool(s: RngState): RngResult<boolean> {
  const r = nextU32(s);
  return { state: r.state, value: (r.value >>> 31) === 1 };
}

/** Fisher-Yates. Returns a NEW array; the input is not mutated. */
export function shuffle<T>(s: RngState, items: readonly T[]): RngResult<T[]> {
  const out = items.slice();
  let st = s;
  for (let i = out.length - 1; i > 0; i--) {
    const r = nextInt(st, 0, i + 1);
    st = r.state;
    const j = r.value;
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return { state: st, value: out };
}

/** Draw one element uniformly. Returns undefined for an empty array. */
export function pick<T>(s: RngState, items: readonly T[]): RngResult<T | undefined> {
  if (items.length === 0) return { state: s, value: undefined };
  const r = nextInt(s, 0, items.length);
  return { state: r.state, value: items[r.value] };
}
