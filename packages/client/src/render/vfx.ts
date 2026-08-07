/**
 * Per-weapon-family visual effects.
 *
 * GDD §4.7: "every weapon needs a distinct silhouette in flight — arc shape, trail color,
 * and impact sound must identify the weapon before it lands." This file is the trail/impact
 * half of that contract (sound is `audio.ts`). Everything here draws through the shared
 * `ParticlePool` — no per-effect texture, no per-frame allocation.
 */

import { Container, Graphics } from 'pixi.js';

import type { WeaponFamily } from './sim-contract';
import { FAMILY_COLORS, UI, debrisColor } from './palette';
import type { ParticlePool } from './particles';

/** Short-lived Graphics used for rings/beams/flashes — a tiny pool since there are few at once. */
interface RingFx {
  g: Graphics;
  active: boolean;
  t: number;
  duration: number;
  radius0: number;
  radius1: number;
  color: number;
  width: number;
  alpha0: number;
}

interface BeamFx {
  g: Graphics;
  active: boolean;
  t: number;
  duration: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: number;
  width: number;
}

const RING_POOL = 16;
const BEAM_POOL = 8;

export class VfxDirector {
  readonly container = new Container();

  private particles: ParticlePool;
  private rings: RingFx[] = [];
  private beams: BeamFx[] = [];
  private trailAccumulators = new Map<number, number>();

  constructor(particles: ParticlePool) {
    this.particles = particles;
    for (let i = 0; i < RING_POOL; i++) {
      const g = new Graphics();
      g.visible = false;
      this.container.addChild(g);
      this.rings.push({ g, active: false, t: 0, duration: 0.4, radius0: 4, radius1: 60, color: 0xffffff, width: 4, alpha0: 0.8 });
    }
    for (let i = 0; i < BEAM_POOL; i++) {
      const g = new Graphics();
      g.visible = false;
      this.container.addChild(g);
      this.beams.push({ g, active: false, t: 0, duration: 0.18, x0: 0, y0: 0, x1: 0, y1: 0, color: 0xffffff, width: 3 });
    }
  }

  // -------------------------------------------------------------------------
  // Weapon launch flash
  // -------------------------------------------------------------------------

  weaponLaunch(family: WeaponFamily, x: number, y: number, angleRad: number): void {
    const c = FAMILY_COLORS[family] ?? FAMILY_COLORS.ballistic;
    this.particles.burst(x, y, family === 'energy' ? 5 : 9, {
      color: c.flash,
      speed: 60,
      spread: 0.9,
      life: 0.18,
      size: family === 'energy' ? 5 : 7,
      sizeEnd: 0,
      gravity: 0,
      drag: 3,
      additive: true,
    });
    if (family === 'missile' || family === 'ballistic') {
      const dx = Math.cos(angleRad);
      const dy = -Math.sin(angleRad);
      this.particles.spawn({
        x: x - dx * 6,
        y: y - dy * 6,
        vx: -dx * 40,
        vy: -dy * 40 + 10,
        life: 0.5,
        gravity: -12,
        drag: 1.2,
        size: 10,
        sizeEnd: 26,
        alpha: 0.35,
        alphaEnd: 0,
        color: c.trail,
      });
    }
  }

  // -------------------------------------------------------------------------
  // In-flight trail — call at most a handful of times per second per projectile.
  // -------------------------------------------------------------------------

  projectileTrail(id: number, family: WeaponFamily, x: number, y: number, dt: number): void {
    const acc = (this.trailAccumulators.get(id) ?? 0) + dt;
    const interval = family === 'energy' ? 0.02 : family === 'missile' ? 0.03 : 0.045;
    if (acc < interval) {
      this.trailAccumulators.set(id, acc);
      return;
    }
    this.trailAccumulators.set(id, 0);

    const c = FAMILY_COLORS[family] ?? FAMILY_COLORS.ballistic;
    switch (family) {
      case 'energy':
        this.particles.spawn({
          x,
          y,
          life: 0.16,
          size: 5,
          sizeEnd: 1,
          alpha: 0.9,
          alphaEnd: 0,
          color: c.core,
          additive: true,
        });
        break;
      case 'missile':
        this.particles.spawn({
          x,
          y,
          vx: (Math.random() - 0.5) * 8,
          vy: (Math.random() - 0.5) * 8 + 6,
          life: 0.55,
          gravity: -6,
          drag: 1.4,
          size: 6,
          sizeEnd: 16,
          alpha: 0.4,
          alphaEnd: 0,
          color: c.trail,
        });
        break;
      case 'ballistic':
      default:
        this.particles.spawn({
          x,
          y,
          life: 0.3,
          size: 3,
          sizeEnd: 0.5,
          alpha: 0.55,
          alphaEnd: 0,
          color: c.trail,
        });
        break;
    }
  }

  clearTrail(id: number): void {
    this.trailAccumulators.delete(id);
  }

  // -------------------------------------------------------------------------
  // Impact
  // -------------------------------------------------------------------------

  detonation(family: WeaponFamily, x: number, y: number, radius: number): void {
    const c = FAMILY_COLORS[family] ?? FAMILY_COLORS.ballistic;
    const r = Math.max(10, radius);

    // Shared: a bright core flash on every family.
    this.particles.spawn({
      x,
      y,
      life: 0.14,
      size: r * 0.9,
      sizeEnd: r * 1.6,
      alpha: 0.85,
      alphaEnd: 0,
      color: c.flash,
      additive: true,
    });

    this.spawnRing(x, y, r * 0.4, r * 1.4, c.core, Math.max(2, r * 0.08), 0.7, family === 'energy' ? 0.3 : 0.42);

    switch (family) {
      case 'ballistic':
        this.particles.burst(x, y, 16, {
          color: c.core,
          speed: r * 4.2,
          life: 0.4,
          size: 4,
          sizeEnd: 0.5,
          gravity: 340,
          drag: 1.8,
          stretch: true,
          additive: true,
        });
        this.particles.burst(x, y, 10, {
          color: 0x9a9488,
          speed: r * 1.4,
          life: 1.2,
          size: r * 0.5,
          sizeEnd: r * 1.6,
          alpha: 0.4,
          alphaEnd: 0,
          gravity: -18,
          drag: 1.1,
        });
        break;
      case 'energy':
        this.particles.burst(x, y, 10, {
          color: c.core,
          speed: r * 2.4,
          life: 0.3,
          size: 5,
          sizeEnd: 0,
          gravity: 0,
          drag: 2.2,
          additive: true,
        });
        this.spawnRing(x, y, r * 0.2, r * 2.0, c.trail, Math.max(2, r * 0.05), 0.5, 0.5);
        break;
      case 'missile':
        this.particles.burst(x, y, 20, {
          color: c.core,
          speed: r * 3.6,
          life: 0.45,
          size: 4,
          sizeEnd: 0.5,
          gravity: 300,
          drag: 1.6,
          stretch: true,
          additive: true,
        });
        this.particles.burst(x, y, 14, {
          color: 0x8f8b84,
          speed: r * 1.8,
          life: 1.4,
          size: r * 0.6,
          sizeEnd: r * 2.0,
          alpha: 0.42,
          alphaEnd: 0,
          gravity: -20,
          drag: 1.0,
        });
        break;
      case 'utility':
      default:
        this.particles.burst(x, y, 8, {
          color: c.core,
          speed: r * 1.4,
          life: 0.5,
          size: 5,
          sizeEnd: 0,
          gravity: 0,
          drag: 1.6,
          additive: true,
        });
        break;
    }
  }

  /** Debris from carved terrain, tinted by whichever material took the most damage. */
  debris(x: number, y: number, material: number, count: number): void {
    const color = debrisColor(material);
    // Hard grit flecks + short streaks — not soft expanding puff soup.
    this.particles.burst(x, y, count, {
      color,
      speed: 150,
      spread: Math.PI * 1.1,
      life: 0.75,
      size: 3,
      sizeEnd: 1,
      gravity: 480,
      drag: 0.85,
      stretch: true,
    });
    this.particles.burst(x, y, Math.max(3, Math.round(count * 0.45)), {
      color: 0xd8d2c0, // Powder Ash motes
      speed: 55,
      life: 0.7,
      size: 2,
      sizeEnd: 1,
      alpha: 0.55,
      alphaEnd: 0,
      gravity: 220,
      drag: 1.05,
    });
  }

  /** EMP burst: an expanding electric ring + fine sparks, no shrapnel. */
  empPulse(x: number, y: number, radius: number): void {
    this.spawnRing(x, y, radius * 0.1, radius, UI.emp, 3, 0.85, 0.55);
    this.spawnRing(x, y, radius * 0.3, radius * 1.15, UI.emp, 1.5, 0.5, 0.65);
    this.particles.burst(x, y, 14, {
      color: UI.emp,
      speed: radius * 1.2,
      life: 0.5,
      size: 3,
      sizeEnd: 0,
      drag: 2.5,
      additive: true,
    });
  }

  /** Repair Pod: rising green sparkle motes. */
  repairSparkle(x: number, y: number): void {
    for (let i = 0; i < 10; i++) {
      this.particles.spawn({
        x: x + (Math.random() - 0.5) * 30,
        y: y + (Math.random() - 0.5) * 14,
        vx: (Math.random() - 0.5) * 12,
        vy: -30 - Math.random() * 30,
        life: 0.9 + Math.random() * 0.4,
        gravity: -6,
        drag: 0.8,
        size: 4,
        sizeEnd: 0,
        color: UI.heal,
        additive: true,
      });
    }
    this.spawnRing(x, y, 6, 34, UI.heal, 2, 0.6, 0.5);
  }

  /** Aegis Projector: a hardlight bubble snapping shut, then settling. */
  shieldBloom(x: number, y: number, radius: number): void {
    // Two rings closing inward read as a field forming, rather than a blast
    // expanding — the shape has to be legibly the opposite of a detonation.
    this.spawnRing(x, y, radius * 1.25, radius * 0.55, UI.shield, 3, 0.75, 0.5);
    this.spawnRing(x, y, radius * 0.9, radius * 0.7, UI.shield, 1.5, 0.45, 0.7);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      this.particles.spawn({
        x: x + Math.cos(a) * radius,
        y: y + Math.sin(a) * radius * 0.7,
        vx: -Math.cos(a) * radius * 1.1,
        vy: -Math.sin(a) * radius * 0.8,
        life: 0.45,
        gravity: 0,
        drag: 3,
        size: 3,
        sizeEnd: 0,
        color: UI.shield,
        additive: true,
      });
    }
  }

  /** Terraformer: a rising dust curtain along the top edge of the new wall. */
  terraformRise(x: number, y: number, w: number): void {
    for (let i = 0; i < 12; i++) {
      this.particles.spawn({
        x: x + Math.random() * w,
        y,
        vx: (Math.random() - 0.5) * 16,
        vy: -20 - Math.random() * 40,
        life: 0.7,
        gravity: 30,
        drag: 0.6,
        size: 6,
        sizeEnd: 14,
        alpha: 0.4,
        alphaEnd: 0,
        color: 0xb9ab8a,
      });
    }
  }

  /** Beam Lance: a thin, briefly-visible energy line from muzzle to impact. */
  beam(x0: number, y0: number, x1: number, y1: number): void {
    const b = this.beams.find((r) => !r.active) ?? this.beams[0];
    b.active = true;
    b.t = 0;
    b.duration = 0.16;
    b.x0 = x0;
    b.y0 = y0;
    b.x1 = x1;
    b.y1 = y1;
    b.color = FAMILY_COLORS.energy.core;
    b.width = 4;
    b.g.visible = true;
  }

  private spawnRing(
    x: number,
    y: number,
    r0: number,
    r1: number,
    color: number,
    width: number,
    alpha0: number,
    duration: number,
  ): void {
    const ring = this.rings.find((r) => !r.active) ?? this.rings[0];
    ring.active = true;
    ring.t = 0;
    ring.duration = duration;
    ring.radius0 = r0;
    ring.radius1 = r1;
    ring.color = color;
    ring.width = width;
    ring.alpha0 = alpha0;
    ring.g.position.set(x, y);
    ring.g.visible = true;
  }

  update(dt: number): void {
    for (const ring of this.rings) {
      if (!ring.active) continue;
      ring.t += dt;
      const t = Math.min(1, ring.t / ring.duration);
      if (t >= 1) {
        ring.active = false;
        ring.g.visible = false;
        continue;
      }
      const r = ring.radius0 + (ring.radius1 - ring.radius0) * t;
      ring.g.clear();
      ring.g.circle(0, 0, r).stroke({ color: ring.color, width: ring.width, alpha: ring.alpha0 * (1 - t) });
    }

    for (const beam of this.beams) {
      if (!beam.active) continue;
      beam.t += dt;
      const t = Math.min(1, beam.t / beam.duration);
      if (t >= 1) {
        beam.active = false;
        beam.g.visible = false;
        continue;
      }
      beam.g.clear();
      const alpha = (1 - t) * 0.95;
      beam.g
        .moveTo(beam.x0, beam.y0)
        .lineTo(beam.x1, beam.y1)
        .stroke({ color: 0xffffff, width: beam.width * 0.4, alpha });
      beam.g
        .moveTo(beam.x0, beam.y0)
        .lineTo(beam.x1, beam.y1)
        .stroke({ color: beam.color, width: beam.width, alpha: alpha * 0.6 });
    }
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
