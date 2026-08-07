/**
 * Shared pixel drawing primitives for Oxblood Foundry chassis / weapons.
 * Hard steps only — no gradients, no dither, no soft AA.
 * Plates interlock (staggered edges, overlaps) — never Lego stacks.
 * Void cavities + Facet chips are thickened so densify survives fitScale downscale.
 */

import { PixelBuffer } from './buffer';
import { OXBLOOD, type ToneRamp, tone } from './materials';

export type PlateOpts = {
  outline?: boolean;
  chip?: boolean;
  /** Stagger left edge per row (±px) for interlocking silhouette. */
  staggerL?: number;
  /** Stagger right edge per row. */
  staggerR?: number;
  /** Skip corner pixels for notched plate seams. */
  notch?: 'tl' | 'tr' | 'bl' | 'br' | 'tlbr' | 'trbl';
};

/** Filled rectangle with top-left light: top/left = Facet, bottom/right = Void. */
export function plate(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  ramp: ToneRamp,
  opts: PlateOpts = {},
): void {
  if (w <= 0 || h <= 0) return;
  const voidT = tone(ramp, 0);
  const mid = tone(ramp, Math.min(1, ramp.length - 1));
  const hi = tone(ramp, Math.min(2, ramp.length - 1));
  const sl = opts.staggerL ?? 0;
  const sr = opts.staggerR ?? 0;

  for (let py = 0; py < h; py++) {
    const rowL = sl !== 0 ? (py % 2 === 0 ? 0 : sl) : 0;
    const rowR = sr !== 0 ? (py % 2 === 0 ? 0 : sr) : 0;
    const x0 = x + rowL;
    const x1 = x + w - rowR;
    for (let px = x0; px < x1; px++) {
      const lx = px - x;
      let t = mid;
      // Facet band (top + leading) — 2px so chips survive densify
      if (py === 0 || (py === 1 && lx > rowL && px < x1 - 1)) t = hi;
      else if (lx === rowL || (w > 4 && lx === rowL + 1 && py < h - 1)) t = hi;
      // Void band (bottom + trailing) — 2px cavity
      else if (py >= h - 2 || px >= x1 - (w > 4 ? 2 : 1)) t = voidT;
      buf.set(px, y + py, t);
    }
  }

  applyNotch(buf, x, y, w, h, opts.notch);

  if (opts.outline !== false) {
    buf.set(x, y, OXBLOOD.plateVoid);
  }

  if (opts.chip && w > 2 && h > 2) {
    // Outer-edge Facet chips (WORLD.plateFacet) + Void pocks
    buf.set(x + w - 1, y, OXBLOOD.plateFacet);
    if (w > 3) buf.set(x + w - 2, y, OXBLOOD.plateFacet);
    if (h > 3) buf.set(x + w - 1, y + 1, OXBLOOD.plateFacet);
    if (w > 4) {
      buf.set(x + 1, y + h - 1, OXBLOOD.plateVoid);
      buf.set(x + 2, y + h - 1, OXBLOOD.plateVoid);
    }
  }
}

function applyNotch(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  notch: PlateOpts['notch'],
): void {
  if (!notch) return;
  const clear = (px: number, py: number) => {
    if (buf.inBounds(px, py)) {
      const i = buf.idx(px, py);
      buf.data[i + 3] = 0;
    }
  };
  if (notch === 'tl' || notch === 'tlbr') clear(x, y);
  if (notch === 'tr' || notch === 'trbl') clear(x + w - 1, y);
  if (notch === 'bl' || notch === 'trbl') clear(x, y + h - 1);
  if (notch === 'br' || notch === 'tlbr') clear(x + w - 1, y + h - 1);
}

/**
 * Overlapping armor shell — stacked bands with horizontal offset so seams read
 * as interlocking plates, not a single filled rect.
 */
export function shell(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  ramp: ToneRamp,
  opts: { bands?: number; chip?: boolean; paintInset?: { dx: number; dy: number; w: number; h: number; ramp: ToneRamp } } = {},
): void {
  const bands = Math.max(2, opts.bands ?? Math.max(2, Math.floor(h / 4)));
  const bandH = Math.max(2, Math.ceil(h / bands) + 1);
  for (let b = 0; b < bands; b++) {
    const by = y + Math.floor((b * (h - bandH)) / Math.max(1, bands - 1));
    const ox = b % 2 === 0 ? 0 : 1;
    const bw = w - (b % 3 === 2 ? 2 : 0);
    plate(buf, x + ox, by, bw, bandH, ramp, {
      chip: opts.chip && b === 0,
      staggerL: b % 2,
      notch: b % 2 === 0 ? 'tr' : 'tl',
    });
    // Deep Void seam recess between bands (2px so it densifies)
    if (b > 0) {
      buf.hline(x + ox + 1, x + ox + bw - 2, by, OXBLOOD.plateVoid);
      if (bandH > 2) buf.hline(x + ox + 2, x + ox + bw - 3, by + 1, OXBLOOD.plateVoid);
    }
  }
  if (opts.paintInset) {
    const p = opts.paintInset;
    plate(buf, x + p.dx, y + p.dy, p.w, p.h, p.ramp, { chip: true, staggerR: 1 });
  }
}

/** Trapezoid / wedge plate (forward-canted torso language). */
export function wedge(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  ramp: ToneRamp,
  opts: { lean?: number; chip?: boolean } = {},
): void {
  const lean = opts.lean ?? 2;
  const voidT = tone(ramp, 0);
  const mid = tone(ramp, Math.min(1, ramp.length - 1));
  const hi = tone(ramp, Math.min(2, ramp.length - 1));
  for (let py = 0; py < h; py++) {
    const t = py / Math.max(1, h - 1);
    const insetL = Math.floor(lean * (1 - t));
    const insetR = Math.floor((lean + 1) * (1 - t));
    const x0 = x + insetL;
    const x1 = x + w - insetR;
    for (let px = x0; px < x1; px++) {
      let c = mid;
      if (py <= 1 || px === x0 || (px === x0 + 1 && x1 - x0 > 4)) c = hi;
      else if (py >= h - 2 || px >= x1 - 2) c = voidT;
      buf.set(px, y + py, c);
    }
  }
  buf.set(x + lean, y, OXBLOOD.plateVoid);
  if (opts.chip && w > 3) {
    buf.set(x + w - lean - 1, y, OXBLOOD.plateFacet);
    buf.set(x + w - lean - 2, y, OXBLOOD.plateFacet);
  }
}

/** Rounded pauldron mass — overhanging shoulder shelf with deep Void under-lip. */
export function pauldron(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  ramp: ToneRamp,
  opts: { trim?: ToneRamp; chip?: boolean } = {},
): void {
  const voidT = tone(ramp, 0);
  const mid = tone(ramp, Math.min(1, ramp.length - 1));
  const hi = tone(ramp, Math.min(2, ramp.length - 1));
  for (let py = 0; py < h; py++) {
    const t = py / Math.max(1, h - 1);
    // Round top: inset corners on upper rows
    let inset = 0;
    if (py === 0) inset = Math.max(2, Math.floor(w * 0.2));
    else if (py === 1) inset = Math.max(1, Math.floor(w * 0.12));
    else if (py === 2) inset = 1;
    // Flare at bottom for overhang over arm (reads after densify)
    const flare = t > 0.55 ? (t > 0.78 ? 2 : 1) : 0;
    const x0 = x + inset - flare;
    const x1 = x + w - inset + flare;
    for (let px = x0; px < x1; px++) {
      let c = mid;
      if (py <= 1 || px === x0 || (px === x0 + 1 && x1 - x0 > 5)) c = hi;
      else if (py >= h - 2 || px >= x1 - 2) c = voidT;
      buf.set(px, y + py, c);
    }
  }
  // Deep Void cavity under overhang lip (2 rows)
  buf.hline(x + 1, x + w - 2, y + h - 1, OXBLOOD.plateVoid);
  buf.hline(x + 2, x + w - 3, y + h - 2, OXBLOOD.plateVoid);
  // Dark trim ridge under top lip
  if (opts.trim) {
    buf.hline(x + 2, x + w - 3, y + 2, OXBLOOD.plateVoid);
    buf.hline(x + 3, x + w - 4, y + 3, tone(opts.trim, 0));
    buf.hline(x + 4, x + w - 5, y + 4, tone(opts.trim, 1));
  }
  if (opts.chip) {
    buf.set(x + w - 2, y + 1, OXBLOOD.plateFacet);
    buf.set(x + w - 3, y, OXBLOOD.plateFacet);
    buf.set(x + 2, y + 1, OXBLOOD.plateFacet);
    buf.set(x + 2, y + h - 2, OXBLOOD.plateVoid);
  }
}

/** Digitigrade / biped clawed foot — long forward talons + heel spur (match-scale tell). */
export function clawFoot(
  buf: PixelBuffer,
  ankleX: number,
  ankleY: number,
  ramp: ToneRamp,
  opts: { dir?: 1 | -1; heavy?: boolean } = {},
): void {
  const dir = opts.dir ?? 1;
  const heavy = opts.heavy ?? false;
  const w = heavy ? 11 : 8;
  const h = heavy ? 4 : 3;
  plate(buf, ankleX - Math.floor(w / 2), ankleY, w, h, ramp, { chip: true, notch: 'tl' });
  // Three forward talons — 2px spikes so claws survive densify
  const tipY = ankleY + h;
  const mid = tone(ramp, 1);
  buf.set(ankleX + dir * 2, tipY, OXBLOOD.plateVoid);
  buf.set(ankleX + dir * 3, tipY, OXBLOOD.plateVoid);
  buf.set(ankleX + dir * 4, tipY, mid);
  buf.set(ankleX + dir * 4, tipY + 1, OXBLOOD.plateVoid);
  buf.set(ankleX, tipY, OXBLOOD.plateVoid);
  buf.set(ankleX + dir, tipY + 1, OXBLOOD.plateVoid);
  buf.set(ankleX - dir * 2, tipY, OXBLOOD.plateVoid);
  buf.set(ankleX - dir * 2, tipY + 1, tone(ramp, 0));
  // Heel spur aft
  const heel = heavy ? 5 : 4;
  buf.set(ankleX - dir * heel, ankleY + 1, tone(ramp, 0));
  buf.set(ankleX - dir * (heel + 1), ankleY + 1, OXBLOOD.plateVoid);
  buf.set(ankleX - dir * (heel + 1), ankleY + 2, OXBLOOD.plateVoid);
}

/** Armored limb segment with plate breaks (not a smooth taper stick). */
export function armoredLimb(
  buf: PixelBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  halfW: number,
  ramp: ToneRamp,
  opts: { plates?: number; shade?: boolean } = {},
): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  const plates = opts.plates ?? 3;
  const shade = opts.shade ?? false;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    const w = Math.max(1, Math.round(halfW * (1 - t * 0.2)));
    const plateBreak = Math.floor(t * plates);
    for (let dx = -w; dx <= w; dx++) {
      let c = tone(ramp, shade ? 0 : 1);
      // Leading Facet / trailing Void — thickened for densify
      if (dx <= -w + (w > 2 ? 1 : 0)) c = tone(ramp, shade ? 0 : 2);
      if (dx >= w - (w > 2 ? 1 : 0)) c = tone(ramp, 0);
      // Plate seam every segment — Plate Void cavity
      if (s > 0 && s % Math.max(1, Math.floor(steps / plates)) === 0 && Math.abs(dx) < w) {
        c = OXBLOOD.plateVoid;
      }
      const ox = plateBreak % 2 === 0 ? 0 : 0;
      buf.set(x + dx + ox, y, c);
    }
  }
}

/** Short scratch along plate grain. */
export function scratch(buf: PixelBuffer, x: number, y: number, len: number, hex: number): void {
  for (let i = 0; i < len; i++) buf.set(x + i, y, hex);
}

/** Diagonal scratch (combat wear X / slash). */
export function slash(buf: PixelBuffer, x: number, y: number, len: number, hex: number, dir: 1 | -1 = 1): void {
  for (let i = 0; i < len; i++) buf.set(x + i, y + i * dir, hex);
}

/** Horizontal Visor Bleed slit — the only concentrated albedo emissive. */
export function visorSlit(
  buf: PixelBuffer,
  glow: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  color: number,
): void {
  const hh = Math.max(1, h);
  // Thick Plate Void recess so the slit reads as a cut sensor after densify.
  buf.fillRect(x - 2, y - 2, w + 4, hh + 4, OXBLOOD.plateVoid);
  buf.fillRect(x - 1, y - 1, w + 2, hh + 2, OXBLOOD.plateVoid);
  buf.fillRect(x, y, w, hh, color);
  glow.fillRect(x, y, w, hh, 0xffffff);
}

/** Brass pivot disc. */
export function brassJoint(
  buf: PixelBuffer,
  cx: number,
  cy: number,
  r: number,
  brass: ToneRamp,
  spec: number,
): void {
  const shade = tone(brass, 0);
  const mid = tone(brass, 1);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      let c = mid;
      if (dx * dx + dy * dy > (r - 0.5) * (r - 0.5)) c = shade;
      else if (dx === -1 && dy === -1) c = spec;
      buf.set(cx + dx, cy + dy, c);
    }
  }
  // Hub ring cue
  if (r >= 2) buf.set(cx, cy, OXBLOOD.plateVoid);
}

/** Sparse cable in Plate Void / dark steel. */
export function cable(buf: PixelBuffer, points: Array<[number, number]>): void {
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      buf.set(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), OXBLOOD.plateVoid);
    }
  }
}

/** Tapered limb segment (digitigrade / biped) — kept for thin joints. */
export function limbSeg(
  buf: PixelBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  halfW: number,
  ramp: ToneRamp,
): void {
  armoredLimb(buf, x0, y0, x1, y1, halfW, ramp, { plates: 2 });
}

/** Jagged break for destroyed section. */
export function breakLine(buf: PixelBuffer, x: number, y: number, w: number, torn: number): void {
  for (let i = 0; i < w; i++) {
    const oy = i % 2 === 0 ? 0 : 1;
    buf.set(x + i, y + oy, torn);
    buf.set(x + i, y + oy + 1, OXBLOOD.plateVoid);
  }
}

/** Team stencil strip (accent only — never full-body). */
export function teamStrip(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  accent: number,
): void {
  buf.fillRect(x, y, w, h, accent);
  for (let i = 0; i < w; i++) {
    buf.set(x + i, y, OXBLOOD.plateVoid);
    buf.set(x + i, y + h - 1, OXBLOOD.plateVoid);
  }
}

/**
 * Dual-ring exterior silhouette — outermost opaque→transparent edge is Plate Void
 * (black cutout); the next inward opaque ring is Plate Facet highlight.
 * `thickness` widens the Void outer band only (1 = 1px Void; 2 = 2px Void on
 * Bulwark/Siege). Facet is always a single ring inward of that Void band.
 */
export function outlineFacetRim(buf: PixelBuffer, thickness = 1): void {
  const voidT = Math.max(1, Math.min(2, thickness | 0));
  const { w, h, data } = buf;
  const opaque = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      opaque[y * w + x] = data[buf.idx(x, y) + 3] !== 0 ? 1 : 0;
    }
  }
  const voidRing = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!opaque[i]) continue;
      let edge = false;
      for (let dy = -voidT; dy <= voidT && !edge; dy++) {
        for (let dx = -voidT; dx <= voidT; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !opaque[ny * w + nx]) {
            edge = true;
            break;
          }
        }
      }
      if (edge) voidRing[i] = 1;
    }
  }
  const voidC = OXBLOOD.plateVoid;
  const facetC = OXBLOOD.plateFacet;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (voidRing[i]) {
        buf.set(x, y, voidC);
        continue;
      }
      if (!opaque[i]) continue;
      // Facet: opaque inward neighbor of Void ring (8-connected), one ring only.
      let nextToVoid = false;
      for (let dy = -1; dy <= 1 && !nextToVoid; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          if (voidRing[ny * w + nx]) {
            nextToVoid = true;
            break;
          }
        }
      }
      if (nextToVoid) buf.set(x, y, facetC);
    }
  }
}

/** Predator jaw teeth under snout. */
export function jawTeeth(buf: PixelBuffer, x: number, y: number, count: number, ramp: ToneRamp): void {
  for (let i = 0; i < count; i++) {
    buf.set(x + i * 2, y, OXBLOOD.plateVoid);
    buf.set(x + i * 2 + 1, y + 1, tone(ramp, 0));
    buf.set(x + i * 2, y + 1, OXBLOOD.plateVoid);
  }
}

/** Ear / antenna spike (Scout predator tell). */
export function earSpike(
  buf: PixelBuffer,
  x: number,
  yBase: number,
  h: number,
  ramp: ToneRamp,
): void {
  for (let i = 0; i < h; i++) {
    buf.set(x, yBase - i, tone(ramp, i === h - 1 ? 2 : 0));
    if (i > 1 && i < h - 1) buf.set(x + 1, yBase - i, tone(ramp, 1));
  }
  buf.set(x, yBase - h, OXBLOOD.plateFacet);
}
