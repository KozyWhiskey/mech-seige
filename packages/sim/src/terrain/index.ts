/**
 * Bitmask terrain: one byte per pixel holding a `Material`, plus a cached
 * topmost-solid-y per column for O(1) ground queries.
 *
 * All queries take integer pixel coordinates unless the name says otherwise;
 * `raycastTerrain` works in Q16.16 because projectiles do.
 */

import { Material } from '../types.js';
import type { Fixed, MapDef, RleTerrain, TerrainState } from '../types.js';
import {
  DEFORM_RAY_COUNT,
  MATERIAL_POWDER,
  MATERIAL_RESISTANCE,
  POWDER_MAX_PASSES,
  POWDER_SETTLE_MAX_EXPAND,
  POWDER_SETTLE_MAX_PASSES,
  POWDER_SIDE_MARGIN,
} from '../constants.js';
import {
  FIXED_ONE,
  abs as fabs,
  atan2,
  clampInt32,
  cos,
  fromInt,
  hypot,
  sin,
} from '../fixed/index.js';

// ---------------------------------------------------------------------------
// RLE
// ---------------------------------------------------------------------------

/** Decode a run-length encoded material grid into a flat byte array. */
export function decodeRle(rle: RleTerrain): Uint8Array {
  const total = rle.width * rle.height;
  const out = new Uint8Array(total);
  let p = 0;
  for (let i = 0; i + 1 < rle.runs.length; i += 2) {
    const mat = rle.runs[i] & 0xff;
    const len = rle.runs[i + 1];
    const end = p + len > total ? total : p + len;
    if (mat !== 0) out.fill(mat, p, end);
    p = end;
    if (p >= total) break;
  }
  return out;
}

/** Encode a flat byte array back into runs. Round-trips with `decodeRle`. */
export function encodeRle(solid: Uint8Array, width: number, height: number): RleTerrain {
  const runs: number[] = [];
  const total = width * height;
  if (total === 0) return { width, height, runs };
  let cur = solid[0];
  let len = 1;
  for (let i = 1; i < total; i++) {
    const m = solid[i];
    if (m === cur) {
      len++;
    } else {
      runs.push(cur, len);
      cur = m;
      len = 1;
    }
  }
  runs.push(cur, len);
  return { width, height, runs };
}

/** Convenience: RLE straight from a TerrainState. */
export function encodeTerrain(t: TerrainState): RleTerrain {
  return encodeRle(t.solid, t.width, t.height);
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

export function terrainFromRle(rle: RleTerrain): TerrainState {
  const t: TerrainState = {
    width: rle.width,
    height: rle.height,
    solid: decodeRle(rle),
    columnHeight: new Int32Array(rle.width),
  };
  rebuildColumns(t, 0, t.width - 1);
  return t;
}

/**
 * Build a match's terrain from its map definition.
 *
 * Note for anyone optimising here: every shipped map's RLE contains floating
 * powder (the generators lay down strata without running the cellular rules over
 * the result), and settling it once at load is a tempting fix. It was measured
 * and rejected — a full settle costs 1.2-1.3s on ravine, canyon and
 * orbital_platform, and shots afterwards still cost 40-130ms because the
 * expensive part is the crater's own local cascade, not the latent one. Paying
 * over a second of match-start hitch to buy nothing is the wrong trade.
 */
export function createTerrain(mapDef: MapDef): TerrainState {
  return terrainFromRle(mapDef.terrainRLE);
}

/** Deep copy — used by snapshots and by the AI when it forks the sim. */
export function cloneTerrain(t: TerrainState): TerrainState {
  return {
    width: t.width,
    height: t.height,
    solid: t.solid.slice(),
    columnHeight: t.columnHeight.slice(),
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** Material at an integer pixel. Out of bounds reads as air. */
export function materialAt(t: TerrainState, x: number, y: number): Material {
  if (x < 0 || y < 0 || x >= t.width || y >= t.height) return Material.Air;
  return t.solid[y * t.width + x] as Material;
}

export function isSolid(t: TerrainState, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= t.width || y >= t.height) return false;
  return t.solid[y * t.width + x] !== Material.Air;
}

/**
 * Topmost solid y in a column, or `height` when the column is empty.
 * A mech standing on this column has its feet at exactly this y.
 */
export function groundYAt(t: TerrainState, x: number): number {
  if (x < 0) return t.columnHeight[0];
  if (x >= t.width) return t.columnHeight[t.width - 1];
  return t.columnHeight[x];
}

/** Recompute the column cache over an inclusive x range. */
export function rebuildColumns(t: TerrainState, fromX: number, toX: number): void {
  const lo = fromX < 0 ? 0 : fromX;
  const hi = toX >= t.width ? t.width - 1 : toX;
  for (let x = lo; x <= hi; x++) {
    let top = t.height;
    for (let y = 0; y < t.height; y++) {
      if (t.solid[y * t.width + x] !== Material.Air) {
        top = y;
        break;
      }
    }
    t.columnHeight[x] = top;
  }
}

// ---------------------------------------------------------------------------
// Powder settle (falling sand)
// ---------------------------------------------------------------------------

/**
 * Deterministic powder settle over an inclusive column range.
 *
 * Cellular rules (integer only, no RNG):
 *   - Dirt / Scrap (mobility 2): fall into empty below, else diagonal slip.
 *   - Rock / Concrete (mobility 1): fall straight down only (sticky shelves).
 *   - Bedrock / Air: never move.
 *
 * Scan order is fixed: bottom→top, snake x by pass parity, diagonal preference
 * from `(x + y + pass) & 1`. Bit-identical given the same mask + bounds + opts.
 * Rebuilds `columnHeight` for every column that could have changed.
 *
 * `opts` lets the presentation layer cap work — uncapped settle on a wide crater
 * used to freeze the browser mid-shot.
 */
export function settlePowder(
  t: TerrainState,
  fromX: number,
  toX: number,
  opts?: { maxPasses?: number; maxExpand?: number },
): DeformResult {
  const result: DeformResult = { changed: false, removed: 0, minX: 0, maxX: -1, reach: 0 };
  if (t.width <= 0 || t.height <= 1) return result;

  let lo = fromX < 0 ? 0 : fromX;
  let hi = toX >= t.width ? t.width - 1 : toX;
  if (hi < lo) return result;

  const W = t.width;
  const H = t.height;
  const solid = t.solid;
  const powder = MATERIAL_POWDER as Record<number, number>;
  const startLo = lo;
  const startHi = hi;
  const maxExpand = opts?.maxExpand ?? Number.POSITIVE_INFINITY;
  const passCap = opts?.maxPasses ?? POWDER_MAX_PASSES;

  let minTouched = W;
  let maxTouched = -1;
  let any = false;
  const passLimit = Math.min(passCap, H + 64);

  /**
   * Rows worth scanning this pass.
   *
   * A powder cell can only move when the cell below (or diagonally below) it is
   * Air, so a cell whose neighbourhood did not change since the last full scan
   * provably cannot move now. After the first pass establishes the baseline,
   * restricting the scan to `[minMoved - 1, maxMoved + 1]` yields bit-identical
   * results while skipping the rest of the column — and the rest of the column
   * is almost all of it. A 1600x720 map was rescanning 144k cells per pass for
   * up to 48 passes, which made a single settle cost 50-70ms: the dominant cost
   * of both a real shot and every one of the bot solver's 40 sim forks.
   *
   * Widening the x-window invalidates the baseline for the newly admitted
   * columns, so an expansion resets this to the full height.
   */
  let scanTop = 0;
  let scanBottom = H - 2;

  for (let pass = 0; pass < passLimit; pass++) {
    let moved = false;
    let edgeL = false;
    let edgeR = false;
    let movedTop = H;
    let movedBottom = -1;
    const leftToRight = (pass & 1) === 0;

    for (let y = scanBottom; y >= scanTop; y--) {
      const row = y * W;
      const rowBelow = row + W;
      const xStart = leftToRight ? lo : hi;
      const xEnd = leftToRight ? hi : lo;
      const xStep = leftToRight ? 1 : -1;

      for (let x = xStart; leftToRight ? x <= xEnd : x >= xEnd; x += xStep) {
        const mat = solid[row + x];
        const mob = powder[mat] ?? 0;
        if (mob <= 0) continue;

        // Straight down.
        if (solid[rowBelow + x] === Material.Air) {
          solid[rowBelow + x] = mat;
          solid[row + x] = Material.Air;
          moved = true;
          if (y < movedTop) movedTop = y;
          if (y > movedBottom) movedBottom = y;
          if (x < minTouched) minTouched = x;
          if (x > maxTouched) maxTouched = x;
          if (x === lo) edgeL = true;
          if (x === hi) edgeR = true;
          continue;
        }

        if (mob < 2) continue; // sticky: no diagonal slip

        const preferLeft = ((x + y + pass) & 1) === 0;
        const d0 = preferLeft ? -1 : 1;
        const d1 = -d0;
        let slipped = false;
        for (let k = 0; k < 2 && !slipped; k++) {
          const dx = k === 0 ? d0 : d1;
          const nx = x + dx;
          if (nx < 0 || nx >= W) continue;
          if (nx < lo) {
            edgeL = true;
            continue;
          }
          if (nx > hi) {
            edgeR = true;
            continue;
          }
          if (solid[rowBelow + nx] !== Material.Air) continue;
          solid[rowBelow + nx] = mat;
          solid[row + x] = Material.Air;
          moved = true;
          slipped = true;
          if (y < movedTop) movedTop = y;
          if (y > movedBottom) movedBottom = y;
          if (x < minTouched) minTouched = x;
          if (nx < minTouched) minTouched = nx;
          if (x > maxTouched) maxTouched = x;
          if (nx > maxTouched) maxTouched = nx;
          if (nx === lo || x === lo) edgeL = true;
          if (nx === hi || x === hi) edgeR = true;
        }
      }
    }

    // Grow the window when sand moves at / wants to spill past the margin.
    let expanded = false;
    if (edgeL && lo > 0 && startLo - lo < maxExpand) {
      lo--;
      expanded = true;
    }
    if (edgeR && hi < W - 1 && hi - startHi < maxExpand) {
      hi++;
      expanded = true;
    }

    if (expanded) {
      // New columns have never been scanned; take the whole height next pass.
      scanTop = 0;
      scanBottom = H - 2;
    } else if (moved) {
      // Movement can only propagate one row down, and can only newly unblock
      // the row directly above what moved.
      scanTop = movedTop > 0 ? movedTop - 1 : 0;
      scanBottom = movedBottom < H - 2 ? movedBottom + 1 : H - 2;
    }

    if (moved) {
      any = true;
      continue;
    }
    // No cell moved: stop, unless we still need a wider window to try a slip.
    if (!expanded) break;
  }

  if (!any || maxTouched < 0) return result;
  rebuildColumns(t, lo, hi);
  return { changed: true, removed: 0, minX: minTouched, maxX: maxTouched, reach: 0 };
}

/**
 * Settle powder around a deform AABB, expanding by {@link POWDER_SIDE_MARGIN}.
 * Merges the settle touch range into `base` when anything moved.
 */
function settleAfterDeform(t: TerrainState, base: DeformResult): DeformResult {
  if (!base.changed || base.maxX < base.minX) return base;
  const from = base.minX - POWDER_SIDE_MARGIN;
  const to = base.maxX + POWDER_SIDE_MARGIN;
  // Budgeted, not uncapped: see POWDER_SETTLE_MAX_PASSES. The presentation
  // mirror runs the identical budget, so authority and playback settle to the
  // same mask instead of diverging and snapping at the end of the turn.
  const settled = settlePowder(t, from, to, {
    maxPasses: POWDER_SETTLE_MAX_PASSES,
    maxExpand: POWDER_SETTLE_MAX_EXPAND,
  });
  if (!settled.changed) return base;
  return {
    changed: true,
    removed: base.removed,
    minX: settled.minX < base.minX ? settled.minX : base.minX,
    maxX: settled.maxX > base.maxX ? settled.maxX : base.maxX,
    // Settling moves powder around; it does not extend the carve.
    reach: base.reach,
  };
}

// ---------------------------------------------------------------------------
// Deformation
// ---------------------------------------------------------------------------

/** Unit direction per deformation ray, in Q16.16. */
const RAY_COS = new Int32Array(DEFORM_RAY_COUNT);
const RAY_SIN = new Int32Array(DEFORM_RAY_COUNT);
for (let i = 0; i < DEFORM_RAY_COUNT; i++) {
  const deg = clampInt32(Math.round((i * 360 * FIXED_ONE) / DEFORM_RAY_COUNT)) as Fixed;
  RAY_COS[i] = cos(deg);
  RAY_SIN[i] = sin(deg);
}

/** Budget cost per pixel travelled, in Q16.16. Bedrock is impassable. */
const MATERIAL_COST: Int32Array = (() => {
  const a = new Int32Array(8);
  for (let m = 0; m < 8; m++) {
    const r = (MATERIAL_RESISTANCE as Record<number, number>)[m];
    a[m] = r === undefined || r <= 0 ? -1 : Math.round(FIXED_ONE / r);
  }
  return a;
})();

export interface DeformResult {
  changed: boolean;
  removed: number;
  minX: number;
  maxX: number;
  /**
   * Furthest any carve ray actually reached, in whole pixels. This is the honest
   * crater radius: the requested radius is only a budget, and tough material
   * spends it faster. Presentation must draw *this*, not the request.
   */
  reach: number;
}

/**
 * Carve a circular crater.
 *
 * `radius` is the crater radius in pixels through pure dirt. `power` scales the
 * budget (weapon terrainDamage). 256 rays are cast from the centre; each spends
 * `1 / materialResistance` of its budget per pixel it passes through, so the
 * crater is visibly smaller where it bites into concrete or rock and stops dead
 * at bedrock. The rays' reach values are then interpolated to fill the shape
 * solidly, without pinholes between rays.
 */
export function deformCircle(
  t: TerrainState,
  cx: number,
  cy: number,
  radius: number,
  power: number,
): DeformResult {
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const budget = clampInt32(Math.round(radius * power * FIXED_ONE));
  const result: DeformResult = { changed: false, removed: 0, minX: 0, maxX: -1, reach: 0 };
  if (budget <= 0) return result;

  const maxSteps = Math.ceil(budget / FIXED_ONE) + 1;
  const reach = new Int32Array(DEFORM_RAY_COUNT);
  let maxReach = 0;

  for (let r = 0; r < DEFORM_RAY_COUNT; r++) {
    const dx = RAY_COS[r];
    const dy = RAY_SIN[r];
    let remaining = budget;
    let px = icx * FIXED_ONE;
    let py = icy * FIXED_ONE;
    let dist = 0;
    for (let s = 0; s < maxSteps; s++) {
      px += dx;
      py += dy;
      const ix = Math.round(px / FIXED_ONE);
      const iy = Math.round(py / FIXED_ONE);
      const m = materialAt(t, ix, iy);
      const cost = MATERIAL_COST[m];
      if (cost < 0) break; // bedrock: the ray stops here
      if (remaining < cost) break;
      remaining -= cost;
      dist += FIXED_ONE;
    }
    reach[r] = dist;
    if (dist > maxReach) maxReach = dist;
  }

  if (maxReach <= 0) return result;

  const R = Math.ceil(maxReach / FIXED_ONE);
  const x0 = Math.max(0, icx - R);
  const x1 = Math.min(t.width - 1, icx + R);
  const y0 = Math.max(0, icy - R);
  const y1 = Math.min(t.height - 1, icy + R);
  const maxReachSq = maxReach * maxReach;

  let minTouched = t.width;
  let maxTouched = -1;
  let removed = 0;

  const bucketScale = DEFORM_RAY_COUNT * FIXED_ONE; // degrees -> bucket, /360 below

  for (let y = y0; y <= y1; y++) {
    const row = y * t.width;
    const dy = y - icy;
    for (let x = x0; x <= x1; x++) {
      const m = t.solid[row + x];
      if (m === Material.Air || m === Material.Bedrock) continue;
      const dx = x - icx;
      const d2 = dx * dx + dy * dy;
      // Fast reject against the largest reach.
      if (d2 * FIXED_ONE * FIXED_ONE > maxReachSq) continue;

      let limit: number;
      if (dx === 0 && dy === 0) {
        limit = maxReach;
      } else {
        /**
         * Bucket lookup must use the SAME convention the rays were marched in.
         * `RAY_COS/RAY_SIN` are applied directly to screen-space `px/py` above
         * (`py += dy`), so bucket 64 (90°) travels *down* the screen. This used
         * to negate `dy` to convert into maths convention, which paired every
         * pixel with the reach of the ray that flew the opposite way.
         *
         * The effect was that at any impact on a *surface* — which is every
         * shot in a real match — the pixels below the blast were limited by a
         * ray that had flown up through open air on a full budget. So craters
         * reached their full nominal radius in concrete and rock exactly as
         * easily as in dirt, and MATERIAL_RESISTANCE did nothing at all. It only
         * ever worked when the centre was fully buried.
         */
        let degRaw: number = atan2(fromInt(dy), fromInt(dx));
        if (degRaw < 0) degRaw += 360 * FIXED_ONE;
        const bf = Math.floor((degRaw * bucketScale) / (360 * FIXED_ONE));
        const bi = Math.floor(bf / FIXED_ONE) % DEFORM_RAY_COUNT;
        const frac = bf - Math.floor(bf / FIXED_ONE) * FIXED_ONE;
        const a = reach[bi];
        const b = reach[(bi + 1) % DEFORM_RAY_COUNT];
        limit = a + Math.round(((b - a) * frac) / FIXED_ONE);
      }
      if (limit <= 0) continue;
      if (d2 * FIXED_ONE * FIXED_ONE > limit * limit) continue;

      t.solid[row + x] = Material.Air;
      removed++;
      if (x < minTouched) minTouched = x;
      if (x > maxTouched) maxTouched = x;
    }
  }

  if (maxTouched < 0) return result;
  rebuildColumns(t, minTouched, maxTouched);
  return settleAfterDeform(t, {
    changed: true,
    removed,
    minX: minTouched,
    maxX: maxTouched,
    reach: Math.round(maxReach / FIXED_ONE),
  });
}

/**
 * Stamp a solid rectangle (the Terraformer utility). Bedrock is never
 * overwritten. Returns the touched column range. Floating powder falls via
 * {@link settlePowder} after the stamp.
 */
export function addRect(
  t: TerrainState,
  x: number,
  y: number,
  w: number,
  h: number,
  material: Material,
): DeformResult {
  const ix = Math.round(x);
  const iy = Math.round(y);
  const x0 = Math.max(0, ix);
  const x1 = Math.min(t.width - 1, ix + Math.round(w) - 1);
  const y0 = Math.max(0, iy);
  const y1 = Math.min(t.height - 1, iy + Math.round(h) - 1);
  if (x1 < x0 || y1 < y0 || material === Material.Air) {
    return { changed: false, removed: 0, minX: 0, maxX: -1, reach: 0 };
  }
  let added = 0;
  for (let yy = y0; yy <= y1; yy++) {
    const row = yy * t.width;
    for (let xx = x0; xx <= x1; xx++) {
      if (t.solid[row + xx] === Material.Bedrock) continue;
      if (t.solid[row + xx] !== material) added++;
      t.solid[row + xx] = material;
    }
  }
  if (added <= 0) {
    return { changed: false, removed: 0, minX: 0, maxX: -1, reach: 0 };
  }
  rebuildColumns(t, x0, x1);
  return settleAfterDeform(t, { changed: true, removed: added, minX: x0, maxX: x1, reach: 0 });
}

// ---------------------------------------------------------------------------
// Raycasting
// ---------------------------------------------------------------------------

export interface RaycastHit {
  hit: boolean;
  /** Q16.16 position of the last clear point (the impact point on the surface). */
  x: Fixed;
  y: Fixed;
  /** Integer pixel of the first solid cell struck; -1 when nothing was hit. */
  cellX: number;
  cellY: number;
  material: Material;
  /** Pixels travelled from (x0,y0) to the impact, in Q16.16. */
  distance: Fixed;
}

/**
 * Swept segment test. Samples at 1px intervals (so nothing tunnels through a
 * one-pixel wall) and then binary-refines the last clear interval eight times
 * for a sub-pixel impact point.
 */
export function raycastTerrain(
  t: TerrainState,
  x0: Fixed,
  y0: Fixed,
  x1: Fixed,
  y1: Fixed,
): RaycastHit {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = hypot(fabs(dx as Fixed), fabs(dy as Fixed));
  const miss: RaycastHit = {
    hit: false,
    x: x1,
    y: y1,
    cellX: -1,
    cellY: -1,
    material: Material.Air,
    distance: len,
  };

  const steps = Math.max(1, Math.ceil(len / FIXED_ONE));
  if (isSolid(t, Math.round(x0 / FIXED_ONE), Math.round(y0 / FIXED_ONE))) {
    // Already inside terrain: report a zero-length hit at the origin.
    const cx = Math.round(x0 / FIXED_ONE);
    const cy = Math.round(y0 / FIXED_ONE);
    return {
      hit: true,
      x: x0,
      y: y0,
      cellX: cx,
      cellY: cy,
      material: materialAt(t, cx, cy),
      distance: 0 as Fixed,
    };
  }

  let prevX = x0 as number;
  let prevY = y0 as number;
  for (let s = 1; s <= steps; s++) {
    const px = x0 + Math.round((dx * s) / steps);
    const py = y0 + Math.round((dy * s) / steps);
    const ix = Math.round(px / FIXED_ONE);
    const iy = Math.round(py / FIXED_ONE);
    if (isSolid(t, ix, iy)) {
      // Binary refine between (prevX,prevY) [clear] and (px,py) [solid].
      let lox = prevX;
      let loy = prevY;
      let hix = px;
      let hiy = py;
      for (let it = 0; it < 8; it++) {
        const mx = lox + Math.round((hix - lox) / 2);
        const my = loy + Math.round((hiy - loy) / 2);
        if (isSolid(t, Math.round(mx / FIXED_ONE), Math.round(my / FIXED_ONE))) {
          hix = mx;
          hiy = my;
        } else {
          lox = mx;
          loy = my;
        }
      }
      const cx = Math.round(hix / FIXED_ONE);
      const cy = Math.round(hiy / FIXED_ONE);
      const travelled = hypot(fabs((lox - x0) as Fixed), fabs((loy - y0) as Fixed));
      return {
        hit: true,
        x: clampInt32(lox) as Fixed,
        y: clampInt32(loy) as Fixed,
        cellX: cx,
        cellY: cy,
        material: materialAt(t, cx, cy),
        distance: travelled,
      };
    }
    prevX = px;
    prevY = py;
  }
  return miss;
}

/**
 * Count how many solid pixels lie along a segment. Used by piercing weapons to
 * decide whether they punch through a wall or detonate on it.
 */
export function countSolidAlong(
  t: TerrainState,
  x0: Fixed,
  y0: Fixed,
  x1: Fixed,
  y1: Fixed,
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = hypot(fabs(dx as Fixed), fabs(dy as Fixed));
  const steps = Math.max(1, Math.ceil(len / FIXED_ONE));
  let n = 0;
  for (let s = 0; s <= steps; s++) {
    const px = x0 + Math.round((dx * s) / steps);
    const py = y0 + Math.round((dy * s) / steps);
    if (isSolid(t, Math.round(px / FIXED_ONE), Math.round(py / FIXED_ONE))) n++;
  }
  return n;
}

/** Highest (smallest y) solid pixel across the whole map, or `height` if empty. */
export function highestColumn(t: TerrainState): number {
  let best = t.height;
  for (let x = 0; x < t.width; x++) {
    if (t.columnHeight[x] < best) best = t.columnHeight[x];
  }
  return best;
}

/** Column indices sorted by height (tallest terrain first), ties broken by x. */
export function columnsByHeight(t: TerrainState): Int32Array {
  const idx = new Int32Array(t.width);
  for (let i = 0; i < t.width; i++) idx[i] = i;
  // Insertion-order-stable sort on a copy; comparator is total so the result
  // is identical on every engine regardless of the sort algorithm used.
  const arr = Array.from(idx);
  arr.sort((a, b) => {
    const ha = t.columnHeight[a];
    const hb = t.columnHeight[b];
    if (ha !== hb) return ha - hb;
    return a - b;
  });
  return Int32Array.from(arr);
}
