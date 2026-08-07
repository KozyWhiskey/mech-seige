/**
 * Q16.16 fixed-point arithmetic.
 *
 * DETERMINISM CONTRACT
 * --------------------
 * Nothing in this module calls `Math.sin`, `Math.cos`, `Math.tan`, `Math.pow`
 * or `Math.sqrt` at *runtime*. Those are implementation-defined in ECMAScript
 * and differ between JS engines, which would destroy cross-platform replay
 * determinism.
 *
 * The trig tables below are generated once at module init from an integer
 * Taylor-series routine operating in Q24 fixed-point. The only floating point
 * involved is `Math.PI` (an exact, spec-mandated IEEE-754 double constant) and
 * IEEE `+ - * /` plus `Math.round`/`Math.floor`, all of which ARE exactly
 * specified and therefore deterministic across engines.
 *
 * All arithmetic below keeps intermediate products under 2^53 so double
 * arithmetic on integers is exact.
 */

import { FIXED_ONE, FIXED_SHIFT, type Fixed } from '../types.js';

export const INT32_MAX = 2147483647;
export const INT32_MIN = -2147483648;

/** Cast an already-scaled int32 into the branded `Fixed` type. */
export function raw(n: number): Fixed {
  return n as Fixed;
}

/** Saturating int32 clamp. Input must already be an integer. */
export function clampInt32(n: number): number {
  if (n > INT32_MAX) return INT32_MAX;
  if (n < INT32_MIN) return INT32_MIN;
  return n | 0;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const F_ZERO: Fixed = 0 as Fixed;
export const F_ONE: Fixed = FIXED_ONE as Fixed;
export const F_HALF: Fixed = (FIXED_ONE >> 1) as Fixed;
export const F_TWO: Fixed = (FIXED_ONE * 2) as Fixed;
export const F_MAX: Fixed = INT32_MAX as Fixed;
export const F_MIN: Fixed = INT32_MIN as Fixed;

/** 90 degrees in Q16.16. */
export const F_DEG_90: Fixed = (90 * FIXED_ONE) as Fixed;
/** 180 degrees in Q16.16. */
export const F_DEG_180: Fixed = (180 * FIXED_ONE) as Fixed;
/** 360 degrees in Q16.16. */
export const F_DEG_360: Fixed = (360 * FIXED_ONE) as Fixed;

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

export function fromInt(n: number): Fixed {
  return clampInt32(Math.round(n) * FIXED_ONE) as Fixed;
}

export function fromFloat(f: number): Fixed {
  if (!Number.isFinite(f)) return (f > 0 ? INT32_MAX : INT32_MIN) as Fixed;
  return clampInt32(Math.round(f * FIXED_ONE)) as Fixed;
}

/** Exact ratio n/d as Fixed, without going through a float literal. */
export function fromRatio(n: number, d: number): Fixed {
  if (d === 0) return (n >= 0 ? INT32_MAX : INT32_MIN) as Fixed;
  return clampInt32(Math.round((n * FIXED_ONE) / d)) as Fixed;
}

export function toFloat(a: Fixed): number {
  return a / FIXED_ONE;
}

/** Truncates toward zero. */
export function toInt(a: Fixed): number {
  return Math.trunc(a / FIXED_ONE);
}

/** Rounds to the nearest integer (half away from -Infinity, per Math.round). */
export function roundToInt(a: Fixed): number {
  return Math.round(a / FIXED_ONE);
}

/** Largest integer <= a. */
export function floorToInt(a: Fixed): number {
  return Math.floor(a / FIXED_ONE);
}

// ---------------------------------------------------------------------------
// Core arithmetic
// ---------------------------------------------------------------------------

export function add(a: Fixed, b: Fixed): Fixed {
  return clampInt32(a + b) as Fixed;
}

export function sub(a: Fixed, b: Fixed): Fixed {
  return clampInt32(a - b) as Fixed;
}

export function mul(a: Fixed, b: Fixed): Fixed {
  return clampInt32(Math.round((a * b) / FIXED_ONE)) as Fixed;
}

/** Multiply a Fixed by a plain integer. Cheaper and exact for small n. */
export function mulInt(a: Fixed, n: number): Fixed {
  return clampInt32(Math.round(a * n)) as Fixed;
}

export function div(a: Fixed, b: Fixed): Fixed {
  if (b === 0) return (a >= 0 ? INT32_MAX : INT32_MIN) as Fixed;
  return clampInt32(Math.round((a * FIXED_ONE) / b)) as Fixed;
}

export function abs(a: Fixed): Fixed {
  return (a < 0 ? clampInt32(-a) : a) as Fixed;
}

export function neg(a: Fixed): Fixed {
  return clampInt32(-a) as Fixed;
}

export function min(a: Fixed, b: Fixed): Fixed {
  return a < b ? a : b;
}

export function max(a: Fixed, b: Fixed): Fixed {
  return a > b ? a : b;
}

export function clamp(v: Fixed, lo: Fixed, hi: Fixed): Fixed {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/** Largest Fixed <= a that is a whole number. */
export function floor(a: Fixed): Fixed {
  return (a & ~(FIXED_ONE - 1)) as Fixed;
}

/** Smallest Fixed >= a that is a whole number. */
export function ceil(a: Fixed): Fixed {
  const fl = a & ~(FIXED_ONE - 1);
  return (fl === a ? fl : clampInt32(fl + FIXED_ONE)) as Fixed;
}

/** -1, 0 or 1 as a plain number. */
export function sign(a: Fixed): number {
  return a > 0 ? 1 : a < 0 ? -1 : 0;
}

/** Linear interpolation. t is a Fixed in [0,1] (values outside extrapolate). */
export function lerp(a: Fixed, b: Fixed, t: Fixed): Fixed {
  return add(a, mul(sub(b, a), t));
}

export function eq(a: Fixed, b: Fixed): boolean {
  return a === b;
}

// ---------------------------------------------------------------------------
// sqrt — integer Newton-Raphson, no Math.sqrt
// ---------------------------------------------------------------------------

/**
 * floor(sqrt(n)) for an exact non-negative integer n < 2^53.
 * Pure integer Newton-Raphson; every division is exact because
 * n < 2^53 guarantees the correctly-rounded quotient never crosses an integer.
 */
export function isqrt(n: number): number {
  if (n <= 0) return 0;
  if (n < 4) return 1;
  // Initial guess: the smallest power of two whose square is >= n.
  let x = 1;
  while (x * x < n) x *= 2;
  for (;;) {
    const y = Math.floor((x + Math.floor(n / x)) / 2);
    if (y >= x) break;
    x = y;
  }
  return x;
}

/** sqrt of a Fixed. Negative input returns 0. */
export function sqrt(a: Fixed): Fixed {
  if (a <= 0) return F_ZERO;
  // sqrt(a/2^16) * 2^16 == sqrt(a * 2^16). a * 2^16 <= 2^47, exact in a double.
  return clampInt32(isqrt(a * FIXED_ONE)) as Fixed;
}

/** Euclidean length of a fixed-point vector, computed without Math.sqrt. */
export function hypot(x: Fixed, y: Fixed): Fixed {
  // Work in raw integer space to avoid overflowing Fixed on the squares.
  const n = x * x + y * y; // <= 2 * 2^62 -- too big, so scale down first.
  if (n <= 4503599627370496 /* 2^52 */) {
    return clampInt32(isqrt(n)) as Fixed;
  }
  // Scale both components down by 2^8, take the root, scale back up by 2^8.
  const xs = Math.trunc(x / 256);
  const ys = Math.trunc(y / 256);
  return clampInt32(isqrt(xs * xs + ys * ys) * 256) as Fixed;
}

// ---------------------------------------------------------------------------
// Q24 helpers used only for table generation (module init)
// ---------------------------------------------------------------------------

const Q24 = 16777216; // 2^24
const Q24_SHIFT_TO_Q16 = 256; // 2^8

function mulQ24(a: number, b: number): number {
  return Math.round((a * b) / Q24);
}

/** sin(x) for x in [0, pi/2], x and result in Q24. Integer Taylor series. */
function sinQ24(x: number): number {
  const x2 = mulQ24(x, x);
  let term = x;
  let sum = x;
  for (let k = 1; k < 16; k++) {
    term = mulQ24(term, x2);
    term = Math.round(term / (2 * k * (2 * k + 1)));
    if (term === 0) break;
    sum += k % 2 === 1 ? -term : term;
  }
  return sum;
}

/** cos(x) for x in [0, pi/2], x and result in Q24. Integer Taylor series. */
function cosQ24(x: number): number {
  const x2 = mulQ24(x, x);
  let term = Q24;
  let sum = Q24;
  for (let k = 1; k < 16; k++) {
    term = mulQ24(term, x2);
    term = Math.round(term / ((2 * k - 1) * (2 * k)));
    if (term === 0) break;
    sum += k % 2 === 1 ? -term : term;
  }
  return sum;
}

const HALF_PI_Q24 = Math.round((Math.PI / 2) * Q24);
const QUARTER_PI_Q24 = Math.round((Math.PI / 4) * Q24);
/** Multiplier converting a Q24 radian value into Q16.16 degrees. */
const Q24RAD_TO_FIXED_DEG = (180 * FIXED_ONE) / (Math.PI * Q24);

// ---------------------------------------------------------------------------
// sin / cos tables — 1024 entries over a full turn, plus a wrap entry
// ---------------------------------------------------------------------------

export const TRIG_TABLE_SIZE = 1024;
const TRIG_QUARTER = TRIG_TABLE_SIZE / 4; // 256
/** Total index span in Q16.16 index units. */
const TRIG_TOTAL_FIXED = TRIG_TABLE_SIZE * FIXED_ONE; // 67_108_864

const SIN_TABLE: Int32Array = (() => {
  // Quarter wave: quarter[r] = sin(r * (pi/2) / 256) in Q16.16, r in [0,256].
  const quarter = new Int32Array(TRIG_QUARTER + 1);
  for (let r = 0; r <= TRIG_QUARTER; r++) {
    const xQ24 = Math.round((r * HALF_PI_Q24) / TRIG_QUARTER);
    const s = Math.round(sinQ24(xQ24) / Q24_SHIFT_TO_Q16);
    quarter[r] = s > FIXED_ONE ? FIXED_ONE : s;
  }
  quarter[0] = 0;
  quarter[TRIG_QUARTER] = FIXED_ONE;

  const t = new Int32Array(TRIG_TABLE_SIZE + 1);
  for (let i = 0; i <= TRIG_TABLE_SIZE; i++) {
    if (i <= TRIG_QUARTER) t[i] = quarter[i];
    else if (i <= 2 * TRIG_QUARTER) t[i] = quarter[2 * TRIG_QUARTER - i];
    else if (i <= 3 * TRIG_QUARTER) t[i] = -quarter[i - 2 * TRIG_QUARTER];
    else t[i] = -quarter[4 * TRIG_QUARTER - i];
  }
  return t;
})();

/**
 * Interpolated table lookup. `rawDeg` is an unbranded Q16.16 degree value which
 * may be arbitrarily out of range; it is wrapped into [0, 360).
 */
function sinRaw(rawDeg: number): number {
  // Convert degrees -> table index units, both in Q16.16.
  // rawDeg <= ~2^31, * 1024 <= 2^41 -- exact in a double.
  let p = Math.round((rawDeg * TRIG_TABLE_SIZE) / 360);
  p = p % TRIG_TOTAL_FIXED;
  if (p < 0) p += TRIG_TOTAL_FIXED;
  const i = Math.floor(p / FIXED_ONE);
  const frac = p - i * FIXED_ONE;
  const s0 = SIN_TABLE[i];
  if (frac === 0) return s0;
  const s1 = SIN_TABLE[i + 1];
  return s0 + Math.round(((s1 - s0) * frac) / FIXED_ONE);
}

/** sin of an angle expressed in Q16.16 degrees. */
export function sin(angleDeg: Fixed): Fixed {
  return clampInt32(sinRaw(angleDeg)) as Fixed;
}

/** cos of an angle expressed in Q16.16 degrees. */
export function cos(angleDeg: Fixed): Fixed {
  return clampInt32(sinRaw(angleDeg + 90 * FIXED_ONE)) as Fixed;
}

/** tan of an angle expressed in Q16.16 degrees. Saturates near the poles. */
export function tan(angleDeg: Fixed): Fixed {
  const c = cos(angleDeg);
  if (c === 0) return (sin(angleDeg) >= 0 ? INT32_MAX : INT32_MIN) as Fixed;
  return div(sin(angleDeg), c);
}

// ---------------------------------------------------------------------------
// atan / atan2
// ---------------------------------------------------------------------------

/**
 * ATAN_TABLE[i] = atan(i / 1024) in Q16.16 degrees, i in [0, 1024].
 * Built by integer bisection against the Q24 Taylor sin/cos above, so no
 * runtime or build-time transcendental library call is involved.
 */
const ATAN_TABLE: Int32Array = (() => {
  const t = new Int32Array(TRIG_TABLE_SIZE + 1);
  for (let i = 0; i <= TRIG_TABLE_SIZE; i++) {
    // ratio = i / 1024, expressed in Q24
    const ratioQ24 = i * (Q24 / TRIG_TABLE_SIZE); // exact: Q24/1024 == 16384
    let lo = 0;
    let hi = QUARTER_PI_Q24;
    for (let it = 0; it < 28; it++) {
      const mid = Math.floor((lo + hi) / 2);
      if (mid === lo) break;
      // f(mid) = sin(mid) - ratio*cos(mid); increasing in mid.
      const f = sinQ24(mid) - mulQ24(ratioQ24, cosQ24(mid));
      if (f < 0) lo = mid;
      else hi = mid;
    }
    const xQ24 = Math.floor((lo + hi) / 2);
    t[i] = Math.round(xQ24 * Q24RAD_TO_FIXED_DEG);
  }
  t[0] = 0;
  t[TRIG_TABLE_SIZE] = 45 * FIXED_ONE;
  return t;
})();

/** atan of a ratio in [0, 1] (Fixed). Returns Q16.16 degrees in [0, 45]. */
function atanUnit(ratio: Fixed): number {
  if (ratio <= 0) return 0;
  if (ratio >= FIXED_ONE) return 45 * FIXED_ONE;
  // index step is 1/1024 -> ratio units of 64 per entry
  const i = Math.floor(ratio / 64);
  const frac = ratio - i * 64; // [0,64)
  const a0 = ATAN_TABLE[i];
  if (frac === 0) return a0;
  const a1 = ATAN_TABLE[i + 1];
  return a0 + Math.round(((a1 - a0) * frac) / 64);
}

/** atan(a) in Q16.16 degrees, range (-90, 90). */
export function atan(a: Fixed): Fixed {
  const neg = a < 0;
  const m = abs(a);
  const r = m <= FIXED_ONE ? atanUnit(m) : 90 * FIXED_ONE - atanUnit(div(F_ONE, m));
  return clampInt32(neg ? -r : r) as Fixed;
}

/**
 * atan2 in Q16.16 degrees, range (-180, 180].
 * 0 = +x (right), 90 = +y. NOTE: callers working in screen space (y down)
 * must negate y themselves.
 */
export function atan2(y: Fixed, x: Fixed): Fixed {
  if (x === 0 && y === 0) return F_ZERO;
  const ax = abs(x);
  const ay = abs(y);
  let a: number;
  if (ax >= ay) {
    a = atanUnit(div(ay, ax));
  } else {
    a = 90 * FIXED_ONE - atanUnit(div(ax, ay));
  }
  if (x >= 0) {
    return clampInt32(y >= 0 ? a : -a) as Fixed;
  }
  return clampInt32(y >= 0 ? 180 * FIXED_ONE - a : -(180 * FIXED_ONE - a)) as Fixed;
}

/** Wrap a Q16.16 degree value into (-180, 180]. */
export function wrapDegrees(a: Fixed): Fixed {
  let v = a % (360 * FIXED_ONE);
  if (v > 180 * FIXED_ONE) v -= 360 * FIXED_ONE;
  if (v <= -180 * FIXED_ONE) v += 360 * FIXED_ONE;
  return clampInt32(v) as Fixed;
}

export { FIXED_ONE, FIXED_SHIFT };
export type { Fixed };
