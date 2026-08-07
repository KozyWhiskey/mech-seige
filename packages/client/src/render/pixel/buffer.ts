/**
 * Integer-coordinate pixel buffer. All painters write here; nearest-neighbour
 * textures are built from the resulting ImageData / canvas.
 */

export class PixelBuffer {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8ClampedArray;

  constructor(w: number, h: number, data?: Uint8ClampedArray) {
    this.w = w;
    this.h = h;
    this.data = data ?? new Uint8ClampedArray(w * h * 4);
  }

  static from(size: { w: number; h: number }): PixelBuffer {
    return new PixelBuffer(size.w, size.h);
  }

  clear(r = 0, g = 0, b = 0, a = 0): void {
    const d = this.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = a;
    }
  }

  clone(): PixelBuffer {
    return new PixelBuffer(this.w, this.h, new Uint8ClampedArray(this.data));
  }

  idx(x: number, y: number): number {
    return (y * this.w + x) * 4;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  /** Packed 0xRRGGBB write. Alpha defaults opaque. */
  set(x: number, y: number, hex: number, a = 255): void {
    if (!this.inBounds(x, y)) return;
    const i = this.idx(x, y);
    this.data[i] = (hex >> 16) & 255;
    this.data[i + 1] = (hex >> 8) & 255;
    this.data[i + 2] = hex & 255;
    this.data[i + 3] = a;
  }

  /** Only paint if destination is currently empty (alpha 0). */
  setIfEmpty(x: number, y: number, hex: number, a = 255): void {
    if (!this.inBounds(x, y)) return;
    const i = this.idx(x, y);
    if (this.data[i + 3] !== 0) return;
    this.data[i] = (hex >> 16) & 255;
    this.data[i + 1] = (hex >> 8) & 255;
    this.data[i + 2] = hex & 255;
    this.data[i + 3] = a;
  }

  getAlpha(x: number, y: number): number {
    if (!this.inBounds(x, y)) return 0;
    return this.data[this.idx(x, y) + 3];
  }

  fillRect(x: number, y: number, w: number, h: number, hex: number, a = 255): void {
    const x1 = Math.min(this.w, x + w);
    const y1 = Math.min(this.h, y + h);
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) this.set(px, py, hex, a);
    }
  }

  /** Horizontal span helper used by most limb/armor strokes. */
  hline(x0: number, x1: number, y: number, hex: number, a = 255): void {
    if (x1 < x0) [x0, x1] = [x1, x0];
    for (let x = x0; x <= x1; x++) this.set(x, y, hex, a);
  }

  vline(x: number, y0: number, y1: number, hex: number, a = 255): void {
    if (y1 < y0) [y0, y1] = [y1, y0];
    for (let y = y0; y <= y1; y++) this.set(x, y, hex, a);
  }

  /** Soft diamond / circle stamp for joints and muzzle flares. */
  disc(cx: number, cy: number, r: number, hex: number, a = 255): void {
    const r2 = r * r;
    for (let y = -r; y <= r; y++) {
      for (let x = -r; x <= r; x++) {
        if (x * x + y * y <= r2) this.set(cx + x, cy + y, hex, a);
      }
    }
  }

  /** Alpha-over blit of another buffer. */
  blit(src: PixelBuffer, dx: number, dy: number): void {
    for (let y = 0; y < src.h; y++) {
      const ty = y + dy;
      if (ty < 0 || ty >= this.h) continue;
      for (let x = 0; x < src.w; x++) {
        const tx = x + dx;
        if (tx < 0 || tx >= this.w) continue;
        const si = src.idx(x, y);
        const sa = src.data[si + 3];
        if (sa === 0) continue;
        const di = this.idx(tx, ty);
        if (sa === 255 || this.data[di + 3] === 0) {
          this.data[di] = src.data[si];
          this.data[di + 1] = src.data[si + 1];
          this.data[di + 2] = src.data[si + 2];
          this.data[di + 3] = sa;
        } else {
          const inv = 1 - sa / 255;
          this.data[di] = (src.data[si] * sa + this.data[di] * inv * 255) / 255;
          this.data[di + 1] = (src.data[si + 1] * sa + this.data[di + 1] * inv * 255) / 255;
          this.data[di + 2] = (src.data[si + 2] * sa + this.data[di + 2] * inv * 255) / 255;
          this.data[di + 3] = Math.min(255, sa + this.data[di + 3] * inv);
        }
      }
    }
  }

  /** Replace any opaque pixel with solid white (hit-flash silhouette). */
  toWhiteMask(): PixelBuffer {
    const out = new PixelBuffer(this.w, this.h);
    for (let i = 0; i < this.data.length; i += 4) {
      if (this.data[i + 3] === 0) continue;
      out.data[i] = 255;
      out.data[i + 1] = 255;
      out.data[i + 2] = 255;
      out.data[i + 3] = this.data[i + 3];
    }
    return out;
  }

  /**
   * Morphological dilate of opaque alpha by `radius` px (Chebyshev).
   * Empty cells that touch an opaque neighbour copy that neighbour's RGB
   * (nearest by squared Euclidean among candidates in the kernel).
   */
  dilateOpaque(radius = 1): void {
    const r = Math.max(0, radius | 0);
    if (r === 0) return;
    const { w, h, data } = this;
    const wasOpaque = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      wasOpaque[i] = data[i * 4 + 3]! !== 0 ? 1 : 0;
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pi = y * w + x;
        if (wasOpaque[pi]) continue;
        let bestDist = Infinity;
        let bestSi = -1;
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            if (!wasOpaque[ny * w + nx]) continue;
            const dist = dx * dx + dy * dy;
            if (dist < bestDist) {
              bestDist = dist;
              bestSi = (ny * w + nx) * 4;
            }
          }
        }
        if (bestSi < 0) continue;
        const di = pi * 4;
        data[di] = data[bestSi]!;
        data[di + 1] = data[bestSi + 1]!;
        data[di + 2] = data[bestSi + 2]!;
        data[di + 3] = 255;
      }
    }
  }

  /**
   * Dilate solid pixels but never use Void-colored pixels as sources and never
   * overwrite Void. Keeps intentional Void gaps from bridging separate limbs.
   */
  dilateOpaqueRespectingVoid(radius = 1, voidHex: number): void {
    const r = Math.max(0, radius | 0);
    if (r === 0) return;
    const { w, h, data } = this;

    const isVoidAt = (pi: number): boolean => {
      if (data[pi * 4 + 3]! === 0) return false;
      const hex =
        ((data[pi * 4]! << 16) | (data[pi * 4 + 1]! << 8) | data[pi * 4 + 2]!) >>> 0;
      return hex === voidHex;
    };
    const isSourceAt = (pi: number): boolean => data[pi * 4 + 3]! !== 0 && !isVoidAt(pi);

    const wasSource = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) wasSource[i] = isSourceAt(i) ? 1 : 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pi = y * w + x;
        if (wasSource[pi] || isVoidAt(pi)) continue;
        let bestDist = Infinity;
        let bestSi = -1;
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (!wasSource[ni]) continue;
            const dist = dx * dx + dy * dy;
            if (dist < bestDist) {
              bestDist = dist;
              bestSi = ni * 4;
            }
          }
        }
        if (bestSi < 0) continue;
        const di = pi * 4;
        data[di] = data[bestSi]!;
        data[di + 1] = data[bestSi + 1]!;
        data[di + 2] = data[bestSi + 2]!;
        data[di + 3] = 255;
      }
    }
  }

  /**
   * Dilate each solid connected component independently so Void gaps do not
   * get bridged across limbs. Void pixels are preserved and excluded from
   * connectivity.
   */
  dilateOpaquePerComponent(radius = 1, voidHex = 0x1a1b1f): void {
    const r = Math.max(0, radius | 0);
    if (r === 0) return;
    const { w, h, data } = this;

    const isVoidAt = (pi: number): boolean => {
      if (data[pi * 4 + 3]! === 0) return false;
      const hex =
        ((data[pi * 4]! << 16) | (data[pi * 4 + 1]! << 8) | data[pi * 4 + 2]!) >>> 0;
      return hex === voidHex;
    };
    const isSolidAt = (pi: number): boolean =>
      data[pi * 4 + 3]! !== 0 && !isVoidAt(pi);

    const labels = new Int32Array(w * h);
    let nextLabel = 0;
    const stack: number[] = [];

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const start = y * w + x;
        if (labels[start] || !isSolidAt(start)) continue;
        nextLabel++;
        stack.push(start);
        labels[start] = nextLabel;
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
            if (labels[ni] || !isSolidAt(ni)) continue;
            labels[ni] = nextLabel;
            stack.push(ni);
          }
        }
      }
    }
    if (nextLabel === 0) return;

    const labelSizes = new Int32Array(nextLabel + 1);
    for (let i = 0; i < w * h; i++) {
      if (labels[i] > 0) labelSizes[labels[i]]!++;
    }
    const labelOrder = Array.from({ length: nextLabel }, (_, i) => i + 1);
    labelOrder.sort((a, b) => labelSizes[b]! - labelSizes[a]!);

    const out = new PixelBuffer(w, h);
    out.clear();
    const outData = out.data;

    for (let i = 0; i < w * h; i++) {
      if (!isVoidAt(i)) continue;
      const di = i * 4;
      outData[di] = data[di]!;
      outData[di + 1] = data[di + 1]!;
      outData[di + 2] = data[di + 2]!;
      outData[di + 3] = data[di + 3]!;
    }

    for (const label of labelOrder) {
      const layer = new PixelBuffer(w, h);
      layer.clear();
      for (let i = 0; i < w * h; i++) {
        if (labels[i] !== label) continue;
        const si = i * 4;
        const di = si;
        layer.data[di] = data[si]!;
        layer.data[di + 1] = data[si + 1]!;
        layer.data[di + 2] = data[si + 2]!;
        layer.data[di + 3] = data[si + 3]!;
      }
      layer.dilateOpaque(r);
      for (let i = 0; i < w * h; i++) {
        if (isVoidAt(i)) continue;
        const li = i * 4;
        if (layer.data[li + 3]! === 0) continue;
        // Never stomp another component's core pixels (visor/brass islands).
        if (labels[i] !== 0 && labels[i] !== label) continue;
        outData[li] = layer.data[li]!;
        outData[li + 1] = layer.data[li + 1]!;
        outData[li + 2] = layer.data[li + 2]!;
        outData[li + 3] = layer.data[li + 3]!;
      }
    }

    this.data.set(outData);
  }

  /** Integer nearest-neighbour resize into a new buffer of size (tw, th). */
  scaleNearest(tw: number, th: number): PixelBuffer {
    const dw = Math.max(1, tw | 0);
    const dh = Math.max(1, th | 0);
    if (dw === this.w && dh === this.h) return this.clone();
    const out = new PixelBuffer(dw, dh);
    const sw = this.w;
    const sh = this.h;
    const src = this.data;
    const dst = out.data;
    for (let y = 0; y < dh; y++) {
      const sy = Math.min(sh - 1, Math.floor((y * sh) / dh));
      for (let x = 0; x < dw; x++) {
        const sx = Math.min(sw - 1, Math.floor((x * sw) / dw));
        const si = (sy * sw + sx) * 4;
        const di = (y * dw + x) * 4;
        dst[di] = src[si]!;
        dst[di + 1] = src[si + 1]!;
        dst[di + 2] = src[si + 2]!;
        dst[di + 3] = src[si + 3]!;
      }
    }
    return out;
  }

  toImageData(): ImageData {
    // Copy into a fresh ArrayBuffer-backed view — TS DOM typings reject SharedArrayBuffer.
    const copy = new Uint8ClampedArray(this.data);
    return new ImageData(copy, this.w, this.h);
  }

  toCanvas(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.w;
    c.height = this.h;
    const ctx = c.getContext('2d')!;
    ctx.putImageData(this.toImageData(), 0, 0);
    return c;
  }
}

/** Mix two 0xRRGGBB colours. */
export function mixTone(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  return (
    ((((ar + (br - ar) * t) | 0) << 16) |
      (((ag + (bg - ag) * t) | 0) << 8) |
      ((ab + (bb - ab) * t) | 0)) >>>
    0
  );
}

/** Softly push a material tone toward a team accent without nuking value. */
export function tintAccent(base: number, accent: number, amount: number): number {
  const br = (base >> 16) & 255;
  const bg = (base >> 8) & 255;
  const bb = base & 255;
  const lum = (br * 0.3 + bg * 0.59 + bb * 0.11) / 255;
  const ar = (accent >> 16) & 255;
  const ag = (accent >> 8) & 255;
  const ab = accent & 255;
  const r = (br * (1 - amount) + ar * amount * (0.45 + lum * 0.7)) | 0;
  const g = (bg * (1 - amount) + ag * amount * (0.45 + lum * 0.7)) | 0;
  const b = (bb * (1 - amount) + ab * amount * (0.45 + lum * 0.7)) | 0;
  return ((Math.min(255, r) << 16) | (Math.min(255, g) << 8) | Math.min(255, b)) >>> 0;
}
