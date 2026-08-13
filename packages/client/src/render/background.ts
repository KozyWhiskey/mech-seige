/**
 * Sky and parallax backdrop — Neo Foundry (docs/ART-DIRECTION.md §6).
 *
 * Cold Sky Slate zenith → Sky Ash horizon so dark sticker mechs punch. Ridges are
 * flatter low-chroma industrial silhouettes (Plate Shade → Ink Void). Dust motes
 * are Powder Ash grit flecks — hard pixels, not soft bokeh.
 *
 * Drawn in *screen* space with ridge layers offset by a fraction of the camera position.
 * One gradient sprite + three ridge Graphics + a pooled dust field. Redrawn only on resize.
 */

import { Container, Graphics, Sprite, Texture } from 'pixi.js';

import { mixHex, SKY } from './palette';
import type { Camera } from './camera';

const DUST_COUNT = 72;

interface Mote {
  x: number;
  y: number;
  z: number; // parallax factor
  r: number;
  a: number;
  drift: number;
}

/**
 * Vertical sky ramp, stop positions matched to the battle-tiny ref.
 *
 * The ref's sky is a continuous wash rather than the hard plateaus the old
 * sticker direction called for, and it brightens fast in the lower half —
 * most of the frame's light lives just above the horizon. Cloud bands are
 * drawn as soft horizontal shelves because the texture is 4px wide and
 * stretched across the viewport: anything with horizontal structure smears.
 * Horizontal stratus is what the ref has anyway.
 */
function makeGradientTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, hex(SKY.high));
  g.addColorStop(0.18, hex(SKY.high));
  g.addColorStop(0.46, hex(SKY.mid));
  g.addColorStop(0.72, hex(SKY.low));
  g.addColorStop(1, hex(SKY.low));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);

  // Cloud shelves: lighter bands high, a couple of darker underbellies. Soft
  // edges via short gradients so they read as weather, not as UI rules.
  const band = (y: number, h: number, color: number, alpha: number) => {
    const bg = ctx.createLinearGradient(0, y, 0, y + h);
    bg.addColorStop(0, 'rgba(0,0,0,0)');
    bg.addColorStop(0.5, hex(color));
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = bg;
    ctx.fillRect(0, y, 4, h);
    ctx.globalAlpha = 1;
  };
  band(26, 22, SKY.low, 0.16);
  band(58, 14, SKY.high, 0.14);
  band(78, 26, SKY.low, 0.2);
  band(116, 18, SKY.high, 0.1);
  band(132, 30, SKY.low, 0.22);

  return Texture.from(canvas);
}

export class Background {
  readonly container = new Container();

  private sky: Sprite;
  private sun: Graphics;
  private ridges: Graphics[] = [];
  private dustLayer: Graphics;
  private motes: Mote[] = [];

  private w = 1;
  private h = 1;
  private t = 0;

  /** Ridge silhouettes are generated once from a fixed seed so they never pop. */
  private seed = 20260804;

  constructor() {
    this.container.eventMode = 'none';
    this.container.interactiveChildren = false;

    this.sky = new Sprite(makeGradientTexture());
    this.container.addChild(this.sky);

    this.sun = new Graphics();
    this.container.addChild(this.sun);

    for (let i = 0; i < SKY.ridges.length; i++) {
      const g = new Graphics();
      this.ridges.push(g);
      this.container.addChild(g);
    }

    this.dustLayer = new Graphics();
    this.container.addChild(this.dustLayer);

    for (let i = 0; i < DUST_COUNT; i++) {
      this.motes.push({
        x: this.rand() * 2,
        y: this.rand(),
        z: 0.04 + this.rand() * 0.14,
        // Small hard grit flecks (Powder Ash), not soft bokeh orbs.
        r: 0.45 + this.rand() * 0.85,
        a: 0.05 + this.rand() * 0.1,
        drift: 0.3 + this.rand() * 1.1,
      });
    }
  }

  private rand(): number {
    // xorshift32 — deterministic backdrop, no Math.random pop between reloads.
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x | 0;
    return ((x >>> 0) % 100000) / 100000;
  }

  resize(width: number, height: number): void {
    this.w = width;
    this.h = height;

    this.sky.width = width;
    this.sky.height = height;

    // No sun at all. The ref's overcast is uniform — light comes from the
    // whole sky — and stacked translucent discs read as a hard-edged donut
    // rather than a glow, because Graphics circles have no falloff. The
    // gradient's cloud bands already carry the sky's variation.
    this.sun.clear();

    this.redrawRidges();
  }

  /**
   * A dead industrial city dissolving into haze at the horizon.
   *
   * Drawn as architecture — a run of rectangular blocks along a flat baseline,
   * punctuated by chimneys and lattice towers — rather than as a wavy
   * roofline. The old version was a hill profile with stacks glued on top,
   * which reads as landscape; the ref reads as a skyline, and the difference
   * is almost entirely that buildings have vertical sides and share a ground
   * line.
   *
   * All three layers sit ABOVE the terrain's usual height and are pale, so
   * they recede. Farther layers are lighter and more transparent — that is
   * the whole haze effect.
   */
  private redrawRidges(): void {
    for (let layer = 0; layer < this.ridges.length; layer++) {
      this.seed = 20260804 + layer * 7919;
      const g = this.ridges[layer];
      const color = SKY.ridges[layer];
      const alpha = 0.4 + layer * 0.18;
      // Nearer layers sit slightly lower and build taller.
      const groundY = this.h * (0.6 + layer * 0.035);
      const maxH = this.h * (0.05 + layer * 0.028);
      const span = this.w * 2.4;
      const left = -this.w * 0.7;

      g.clear();

      // A receding plain, not a flat slab. Filling from the skyline straight
      // to the bottom of the canvas at one alpha turns every part of the frame
      // the terrain doesn't cover into uniform pale fog — and with three
      // layers stacking, that fog was washing out the whole lower half. Banding
      // it darker with depth reads as ground running away toward the ruins and
      // meets the terrain instead of floating over it.
      const PLAIN_BANDS = 7;
      const plainH = this.h - groundY + 40;
      for (let b = 0; b < PLAIN_BANDS; b++) {
        const t = b / (PLAIN_BANDS - 1);
        const by = groundY + (plainH * b) / PLAIN_BANDS;
        const bh = plainH / PLAIN_BANDS + 1;
        g.rect(left, by, span - left, bh).fill({
          // Toward the warm ground tone as it comes forward, and thinner too,
          // so the terrain's own silhouette stays the darkest thing low down.
          color: mixHex(color, 0x2a2620, t * 0.85),
          alpha: alpha * (0.55 - t * 0.22),
        });
      }

      let x = left;
      while (x < span) {
        const bw = 18 + this.rand() * 74;
        const bh = maxH * (0.25 + this.rand() * 0.75);
        const top = groundY - bh;
        g.rect(x, top, bw, bh + 4).fill({ color, alpha });

        // Roof furniture: a chimney, a lattice mast, or nothing. Sparse on
        // purpose — a skyline of towers reads as a fence.
        const roll = this.rand();
        if (roll > 0.82) {
          const cw = 3 + this.rand() * 4;
          const ch = maxH * (0.5 + this.rand() * 0.9);
          g.rect(x + bw * 0.35, top - ch, cw, ch).fill({ color, alpha: alpha * 1.1 });
        } else if (roll > 0.72) {
          // Lattice mast: two legs and a couple of cross-braces.
          const mw = 7 + this.rand() * 6;
          const mh = maxH * (0.7 + this.rand() * 1.0);
          const mx = x + bw * 0.4;
          g.rect(mx, top - mh, 1.5, mh).fill({ color, alpha: alpha * 1.1 });
          g.rect(mx + mw, top - mh, 1.5, mh).fill({ color, alpha: alpha * 1.1 });
          for (let b = 1; b <= 3; b++) {
            g.rect(mx, top - (mh * b) / 4, mw, 1.2).fill({ color, alpha: alpha * 0.9 });
          }
        }

        // Gaps between blocks are what make it read as a city rather than a wall.
        x += bw + (this.rand() > 0.7 ? 4 + this.rand() * 26 : 0);
      }
    }
  }

  update(dt: number, camera: Camera): void {
    this.t += dt;

    // Ridges track the camera at a fraction of its motion; deeper layers move less.
    for (let i = 0; i < this.ridges.length; i++) {
      const p = 0.03 + i * 0.045;
      this.ridges[i].position.set(
        -((camera.x * p) % (this.w * 1.2)),
        -camera.y * p * 0.35 + (camera.effectiveZoom - 1) * -18 * (i + 1),
      );
    }
    this.sun.position.set(-camera.x * 0.012, -camera.y * 0.006);

    // Dust: one Graphics rebuild per frame for ~72 circles is well inside budget and
    // avoids keeping N display objects alive.
    const g = this.dustLayer;
    g.clear();
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      const px = (((m.x * this.w + this.t * m.drift * 9 - camera.x * m.z) % (this.w * 2)) + this.w * 2) % (this.w * 2) - this.w * 0.5;
      const py = m.y * this.h - camera.y * m.z * 0.4 + Math.sin(this.t * 0.5 + i) * 5;
      if (px < -20 || px > this.w + 20 || py < -20 || py > this.h + 20) continue;
      g.circle(px, py, m.r).fill({ color: SKY.dust, alpha: m.a });
    }
  }

  destroy(): void {
    this.sky.texture.destroy(true);
    this.container.destroy({ children: true });
  }
}
