/**
 * Per-weapon-family visual effects — Neo Foundry (docs/ART-DIRECTION.md §5).
 *
 * GDD §4.7: "every weapon needs a distinct silhouette in flight — arc shape, trail color,
 * and impact sound must identify the weapon before it lands." This file is the trail/impact
 * half of that contract (sound is `audio.ts`). Everything here draws through the shared
 * `ParticlePool` — no per-effect texture, no per-frame allocation.
 *
 * Policy: powder/ember industrial impacts; short hard trails; less soft radial bloom.
 * Additive cores stay stubby; smoke is grey ash, not candy puff soup.
 */

import { Container, Graphics } from 'pixi.js';

import type { WeaponFamily } from './sim-contract';
import { FAMILY_COLORS, UI, WORLD, debrisColor } from './palette';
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

/** Powder ash / soot smoke tint for industrial puffs. */
const ASH_SMOKE = 0x9a9488;
const SOOT_SMOKE = 0x6e6a64;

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
      this.rings.push({ g, active: false, t: 0, duration: 0.28, radius0: 4, radius1: 40, color: 0xffffff, width: 2.5, alpha0: 0.65 });
    }
    for (let i = 0; i < BEAM_POOL; i++) {
      const g = new Graphics();
      g.visible = false;
      this.container.addChild(g);
      this.beams.push({ g, active: false, t: 0, duration: 0.14, x0: 0, y0: 0, x1: 0, y1: 0, color: 0xffffff, width: 2.5 });
    }
  }

  // -------------------------------------------------------------------------
  // Weapon launch flash
  // -------------------------------------------------------------------------

  weaponLaunch(family: WeaponFamily, x: number, y: number, angleRad: number): void {
    const c = FAMILY_COLORS[family] ?? FAMILY_COLORS.ballistic;
    // Stubby powder / diode flash — no soft expanding orb.
    this.particles.burst(x, y, family === 'energy' ? 4 : 7, {
      color: c.flash,
      speed: 70,
      spread: 0.75,
      life: 0.12,
      size: family === 'energy' ? 3 : 4,
      sizeEnd: 0.5,
      gravity: 0,
      drag: 4,
      additive: family === 'energy',
      stretch: family !== 'energy',
    });
    if (family === 'missile' || family === 'ballistic') {
      const dx = Math.cos(angleRad);
      const dy = -Math.sin(angleRad);
      // Compact ash puff at muzzle — size barely grows (anti-bloom).
      this.particles.spawn({
        x: x - dx * 6,
        y: y - dy * 6,
        vx: -dx * 36,
        vy: -dy * 36 + 8,
        life: 0.32,
        gravity: -8,
        drag: 1.6,
        size: 5,
        sizeEnd: 9,
        alpha: 0.32,
        alphaEnd: 0,
        color: c.trail,
      });
      // Powder Ash grit flecks.
      this.particles.burst(x - dx * 4, y - dy * 4, 4, {
        color: WORLD.powderAsh,
        speed: 40,
        spread: 0.9,
        life: 0.28,
        size: 2,
        sizeEnd: 1,
        alpha: 0.5,
        alphaEnd: 0,
        gravity: 80,
        drag: 1.2,
      });
    }
  }

  // -------------------------------------------------------------------------
  // In-flight trail — short hard motes; call sparingly per projectile.
  // -------------------------------------------------------------------------

  projectileTrail(id: number, family: WeaponFamily, x: number, y: number, dt: number): void {
    const acc = (this.trailAccumulators.get(id) ?? 0) + dt;
    // Longer intervals → shorter visible trails (Neo Foundry: hard, not soft ribbons).
    const interval = family === 'energy' ? 0.028 : family === 'missile' ? 0.04 : 0.055;
    if (acc < interval) {
      this.trailAccumulators.set(id, acc);
      return;
    }
    this.trailAccumulators.set(id, 0);

    const c = FAMILY_COLORS[family] ?? FAMILY_COLORS.ballistic;
    switch (family) {
      case 'energy':
        // Normal blend — additive soft-dot motes read as neon ribbons (AD §5).
        this.particles.spawn({
          x,
          y,
          life: 0.1,
          size: 3.5,
          sizeEnd: 0.5,
          alpha: 0.85,
          alphaEnd: 0,
          color: c.core,
          additive: false,
        });
        break;
      case 'missile':
        this.particles.spawn({
          x,
          y,
          vx: (Math.random() - 0.5) * 6,
          vy: (Math.random() - 0.5) * 6 + 4,
          life: 0.32,
          gravity: -4,
          drag: 1.8,
          size: 3.5,
          sizeEnd: 7,
          alpha: 0.32,
          alphaEnd: 0,
          color: c.trail,
        });
        break;
      case 'ballistic':
      default:
        this.particles.spawn({
          x,
          y,
          life: 0.16,
          size: 2,
          sizeEnd: 0.4,
          alpha: 0.5,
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
  // Impact — powder / ember industrial; reduce soft radial bloom
  // -------------------------------------------------------------------------

  detonation(family: WeaponFamily, x: number, y: number, radius: number): void {
    const c = FAMILY_COLORS[family] ?? FAMILY_COLORS.ballistic;
    const r = Math.max(10, radius);

    // Hard core flash — stubby, barely expands (anti soft-radial bloom).
    this.particles.spawn({
      x,
      y,
      life: 0.09,
      size: r * 0.45,
      sizeEnd: r * 0.7,
      alpha: 0.75,
      alphaEnd: 0,
      color: c.flash,
      additive: family === 'energy',
    });

    // Thin hard shock ring — shorter travel, lower alpha.
    this.spawnRing(x, y, r * 0.35, r * 1.05, c.core, Math.max(1.5, r * 0.05), 0.55, family === 'energy' ? 0.22 : 0.28);

    switch (family) {
      case 'ballistic':
        // Stubby sparks (stretch), not soft orbs.
        this.particles.burst(x, y, 12, {
          color: c.core,
          speed: r * 4.5,
          life: 0.28,
          size: 2.5,
          sizeEnd: 0.4,
          gravity: 380,
          drag: 2.2,
          stretch: true,
        });
        // Powder Ash burst — industrial grit, size shrinks not blooms.
        this.particles.burst(x, y, 14, {
          color: WORLD.powderAsh,
          speed: r * 2.2,
          life: 0.55,
          size: 2.5,
          sizeEnd: 1,
          alpha: 0.55,
          alphaEnd: 0,
          gravity: 260,
          drag: 1.1,
        });
        // Compact ash smoke (minimal growth).
        this.particles.burst(x, y, 6, {
          color: ASH_SMOKE,
          speed: r * 1.0,
          life: 0.7,
          size: r * 0.28,
          sizeEnd: r * 0.55,
          alpha: 0.28,
          alphaEnd: 0,
          gravity: -12,
          drag: 1.3,
        });
        break;
      case 'energy':
        this.particles.burst(x, y, 8, {
          color: c.core,
          speed: r * 2.6,
          life: 0.18,
          size: 3,
          sizeEnd: 0,
          gravity: 0,
          drag: 3,
          additive: true,
          stretch: true,
        });
        this.spawnRing(x, y, r * 0.25, r * 1.4, c.trail, Math.max(1.5, r * 0.04), 0.4, 0.32);
        break;
      case 'missile':
        this.particles.burst(x, y, 14, {
          color: c.core,
          speed: r * 3.8,
          life: 0.32,
          size: 2.5,
          sizeEnd: 0.4,
          gravity: 340,
          drag: 1.9,
          stretch: true,
        });
        this.particles.burst(x, y, 10, {
          color: WORLD.powderAsh,
          speed: r * 2.0,
          life: 0.5,
          size: 2.5,
          sizeEnd: 1,
          alpha: 0.5,
          alphaEnd: 0,
          gravity: 240,
          drag: 1.15,
        });
        this.particles.burst(x, y, 8, {
          color: SOOT_SMOKE,
          speed: r * 1.3,
          life: 0.85,
          size: r * 0.3,
          sizeEnd: r * 0.7,
          alpha: 0.3,
          alphaEnd: 0,
          gravity: -14,
          drag: 1.15,
        });
        break;
      case 'utility':
      default:
        this.particles.burst(x, y, 6, {
          color: c.core,
          speed: r * 1.3,
          life: 0.35,
          size: 3,
          sizeEnd: 0.5,
          gravity: 0,
          drag: 2,
        });
        break;
    }
  }

  /** Debris from carved terrain — hard grit flecks + Powder Ash motes. */
  debris(x: number, y: number, material: number, count: number): void {
    const color = debrisColor(material);
    this.particles.burst(x, y, count, {
      color,
      speed: 160,
      spread: Math.PI * 1.1,
      life: 0.65,
      size: 2.5,
      sizeEnd: 0.8,
      gravity: 520,
      drag: 0.9,
      stretch: true,
    });
    this.particles.burst(x, y, Math.max(4, Math.round(count * 0.55)), {
      color: WORLD.powderAsh,
      speed: 60,
      life: 0.55,
      size: 2,
      sizeEnd: 1,
      alpha: 0.55,
      alphaEnd: 0,
      gravity: 240,
      drag: 1.1,
    });
  }

  /** EMP burst: hard electric rings + fine sparks, no soft bloom soup. */
  empPulse(x: number, y: number, radius: number): void {
    this.spawnRing(x, y, radius * 0.1, radius, UI.emp, 2.5, 0.75, 0.4);
    this.spawnRing(x, y, radius * 0.3, radius * 1.1, UI.emp, 1.25, 0.4, 0.5);
    this.particles.burst(x, y, 12, {
      color: UI.emp,
      speed: radius * 1.3,
      life: 0.35,
      size: 2,
      sizeEnd: 0,
      drag: 3,
      additive: true,
      stretch: true,
    });
  }

  /** Repair Pod: rising functional sparkle motes. */
  repairSparkle(x: number, y: number): void {
    for (let i = 0; i < 8; i++) {
      this.particles.spawn({
        x: x + (Math.random() - 0.5) * 28,
        y: y + (Math.random() - 0.5) * 12,
        vx: (Math.random() - 0.5) * 10,
        vy: -28 - Math.random() * 24,
        life: 0.7 + Math.random() * 0.3,
        gravity: -4,
        drag: 0.9,
        size: 2.5,
        sizeEnd: 0,
        color: UI.heal,
        additive: true,
      });
    }
    this.spawnRing(x, y, 5, 28, UI.heal, 1.5, 0.5, 0.35);
  }

  /** Aegis Projector: a hardlight bubble snapping shut, then settling. */
  shieldBloom(x: number, y: number, radius: number): void {
    this.spawnRing(x, y, radius * 1.2, radius * 0.55, UI.shield, 2.5, 0.65, 0.4);
    this.spawnRing(x, y, radius * 0.85, radius * 0.7, UI.shield, 1.25, 0.4, 0.55);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      this.particles.spawn({
        x: x + Math.cos(a) * radius,
        y: y + Math.sin(a) * radius * 0.7,
        vx: -Math.cos(a) * radius * 1.0,
        vy: -Math.sin(a) * radius * 0.7,
        life: 0.35,
        gravity: 0,
        drag: 3.5,
        size: 2,
        sizeEnd: 0,
        color: UI.shield,
        additive: true,
      });
    }
  }

  /** Terraformer: rising Powder Ash curtain along the new wall top. */
  terraformRise(x: number, y: number, w: number): void {
    for (let i = 0; i < 12; i++) {
      this.particles.spawn({
        x: x + Math.random() * w,
        y,
        vx: (Math.random() - 0.5) * 14,
        vy: -18 - Math.random() * 32,
        life: 0.55,
        gravity: 40,
        drag: 0.7,
        size: 3,
        sizeEnd: 6,
        alpha: 0.4,
        alphaEnd: 0,
        color: WORLD.powderAsh,
      });
    }
  }

  /** Beam Lance: a thin, briefly-visible energy line from muzzle to impact. */
  beam(x0: number, y0: number, x1: number, y1: number): void {
    const b = this.beams.find((r) => !r.active) ?? this.beams[0];
    b.active = true;
    b.t = 0;
    b.duration = 0.12;
    b.x0 = x0;
    b.y0 = y0;
    b.x1 = x1;
    b.y1 = y1;
    b.color = FAMILY_COLORS.energy.core;
    b.width = 3;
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
      const alpha = (1 - t) * 0.9;
      beam.g
        .moveTo(beam.x0, beam.y0)
        .lineTo(beam.x1, beam.y1)
        .stroke({ color: 0xffffff, width: beam.width * 0.35, alpha });
      beam.g
        .moveTo(beam.x0, beam.y0)
        .lineTo(beam.x1, beam.y1)
        .stroke({ color: beam.color, width: beam.width, alpha: alpha * 0.55 });
    }
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
