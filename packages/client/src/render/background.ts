/**
 * Sky and parallax backdrop — Oxblood Foundry (docs/ART-DIRECTION.md §6).
 *
 * Cold slate zenith → bright Powder Ash horizon so dark mechs punch. Ridges are flat
 * low-chroma silhouettes (Predator Steel → Plate Void). Dust motes are Powder Ash grit.
 *
 * Drawn in *screen* space with ridge layers offset by a fraction of the camera position.
 * One gradient sprite + three ridge Graphics + a pooled dust field. Redrawn only on resize.
 */

import { Container, Graphics, Sprite, Texture } from 'pixi.js';

import { SKY } from './palette';
import type { Camera } from './camera';

const DUST_COUNT = 90;

interface Mote {
  x: number;
  y: number;
  z: number; // parallax factor
  r: number;
  a: number;
  drift: number;
}

function makeGradientTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
  // Cold slate → bright powder horizon (harder bands, less soft pastoral blend).
  g.addColorStop(0, hex(SKY.high));
  g.addColorStop(0.38, hex(SKY.mid));
  g.addColorStop(0.72, hex(SKY.mid));
  g.addColorStop(0.88, hex(SKY.low));
  g.addColorStop(1, hex(SKY.low));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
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
        z: 0.04 + this.rand() * 0.16,
        // Small hard grit flecks (Powder Ash), not soft bokeh orbs.
        r: 0.5 + this.rand() * 1.1,
        a: 0.06 + this.rand() * 0.12,
        drift: 0.35 + this.rand() * 1.4,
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

    const sunX = width * 0.72;
    const sunY = height * 0.22;
    this.sun.clear();
    // Hard foundry disc — one faint stepped ring, no soft bloom soup.
    this.sun.circle(sunX, sunY, 28).fill({ color: SKY.sun, alpha: 0.06 });
    this.sun.circle(sunX, sunY, 20).fill({ color: SKY.sun, alpha: 0.55 });

    this.redrawRidges();
  }

  private redrawRidges(): void {
    // Industrial ridge silhouette — ash hills + chimney / gantry stacks like battle-tiny.
    for (let layer = 0; layer < this.ridges.length; layer++) {
      this.seed = 20260804 + layer * 7919;
      const g = this.ridges[layer];
      const baseY = this.h * (0.52 + layer * 0.09);
      const amp = this.h * (0.11 - layer * 0.02);
      const step = 28 + layer * 14;
      const span = this.w * 2.4;

      g.clear();
      g.moveTo(-this.w * 0.7, this.h + 40);
      let y = baseY;
      for (let x = -this.w * 0.7; x <= span; x += step) {
        y += (this.rand() - 0.5) * amp * 0.9;
        y = Math.max(baseY - amp, Math.min(baseY + amp * 0.45, y));
        const q = Math.round(y / 5) * 5;
        // Occasional foundry stack / bunker block punched into the ridge.
        if (((x / step) | 0) % (7 + layer) === 0) {
          const stackH = amp * (0.55 + this.rand() * 0.7);
          const stackW = step * (0.35 + this.rand() * 0.35);
          g.lineTo(x, q);
          g.lineTo(x, q - stackH);
          g.lineTo(x + stackW, q - stackH);
          g.lineTo(x + stackW, q - stackH * 0.35);
          g.lineTo(x + stackW + step * 0.25, q - stackH * 0.35);
          g.lineTo(x + stackW + step * 0.25, q);
        } else {
          g.lineTo(x, q);
        }
      }
      g.lineTo(span, this.h + 40);
      g.closePath();
      g.fill({ color: SKY.ridges[layer], alpha: 0.7 + layer * 0.12 });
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

    // Dust: one Graphics rebuild per frame for ~90 circles is well inside budget and
    // avoids keeping 90 display objects alive.
    const g = this.dustLayer;
    g.clear();
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      const px = (((m.x * this.w + this.t * m.drift * 9 - camera.x * m.z) % (this.w * 2)) + this.w * 2) % (this.w * 2) - this.w * 0.5;
      const py = m.y * this.h - camera.y * m.z * 0.4 + Math.sin(this.t * 0.5 + i) * 6;
      if (px < -20 || px > this.w + 20 || py < -20 || py > this.h + 20) continue;
      g.circle(px, py, m.r).fill({ color: SKY.dust, alpha: m.a });
    }
  }

  destroy(): void {
    this.sky.texture.destroy(true);
    this.container.destroy({ children: true });
  }
}
