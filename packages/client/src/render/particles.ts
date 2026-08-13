/**
 * A single pooled particle system used by every VFX in the game — debris, sparks, smoke,
 * embers, powder grit, trails. One fixed-size pool of `Sprite`s, never grown, never per-frame
 * allocated. `update()` walks only the active slots.
 *
 * Particles share `getSoftDotTexture` with `MechSprite`. Neo Foundry VFX keeps soft bloom down
 * by spawning small/stubby sizes and preferring `stretch: true` sparks over expanding orbs.
 * Setting `stretch: true` elongates along velocity (spark/streak vs puff) without a second texture.
 */

import { Container, Sprite } from 'pixi.js';

import { getSoftDotTexture } from './mech/MechSprite';

const POOL_SIZE = 600;

interface Particle {
  sprite: Sprite;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  gravity: number;
  drag: number;
  size0: number;
  size1: number;
  alpha0: number;
  alpha1: number;
  color: number;
  stretch: boolean;
  spin: number;
  rotation: number;
}

export interface SpawnOptions {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  life?: number;
  gravity?: number;
  drag?: number;
  size?: number;
  sizeEnd?: number;
  alpha?: number;
  alphaEnd?: number;
  color?: number;
  stretch?: boolean;
  spin?: number;
  additive?: boolean;
}

export class ParticlePool {
  readonly container = new Container();

  private pool: Particle[] = [];
  private freeCount = POOL_SIZE;

  constructor() {
    this.container.eventMode = 'none';
    this.container.interactiveChildren = false;
    const tex = getSoftDotTexture();
    for (let i = 0; i < POOL_SIZE; i++) {
      const sprite = new Sprite(tex);
      sprite.anchor.set(0.5);
      sprite.visible = false;
      this.container.addChild(sprite);
      this.pool.push({
        sprite,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 1,
        gravity: 0,
        drag: 0,
        size0: 4,
        size1: 4,
        alpha0: 1,
        alpha1: 0,
        color: 0xffffff,
        stretch: false,
        spin: 0,
        rotation: 0,
      });
    }
  }

  /** Returns false (and drops the spawn) once the pool is exhausted — never allocates more. */
  spawn(opts: SpawnOptions): boolean {
    if (this.freeCount <= 0) return false;
    let p: Particle | null = null;
    for (let i = 0; i < this.pool.length; i++) {
      if (!this.pool[i].active) {
        p = this.pool[i];
        break;
      }
    }
    if (!p) return false;

    p.active = true;
    this.freeCount--;
    p.x = opts.x;
    p.y = opts.y;
    p.vx = opts.vx ?? 0;
    p.vy = opts.vy ?? 0;
    p.life = opts.life ?? 0.6;
    p.maxLife = p.life;
    p.gravity = opts.gravity ?? 0;
    p.drag = opts.drag ?? 0.4;
    p.size0 = opts.size ?? 4;
    p.size1 = opts.sizeEnd ?? p.size0 * 0.3;
    p.alpha0 = opts.alpha ?? 1;
    p.alpha1 = opts.alphaEnd ?? 0;
    p.color = opts.color ?? 0xffffff;
    p.stretch = opts.stretch ?? false;
    p.spin = opts.spin ?? 0;
    p.rotation = 0;

    p.sprite.visible = true;
    p.sprite.tint = p.color;
    p.sprite.blendMode = opts.additive ? 'add' : 'normal';
    return true;
  }

  /** Convenience: an even burst of `count` particles in a random direction, speed-varied. */
  burst(
    x: number,
    y: number,
    count: number,
    opts: Omit<SpawnOptions, 'x' | 'y' | 'vx' | 'vy'> & { speed?: number; spread?: number },
  ): void {
    const speed = opts.speed ?? 90;
    const spread = opts.spread ?? Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const a = (Math.random() - 0.5) * spread - Math.PI / 2;
      const s = speed * (0.4 + Math.random() * 0.9);
      this.spawn({
        ...opts,
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: (opts.life ?? 0.6) * (0.7 + Math.random() * 0.6),
        size: (opts.size ?? 4) * (0.7 + Math.random() * 0.7),
      });
    }
  }

  update(dt: number): void {
    if (dt <= 0) return;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.sprite.visible = false;
        this.freeCount++;
        continue;
      }

      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vy *= drag;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.spin * dt;

      const t = 1 - p.life / p.maxLife;
      const size = p.size0 + (p.size1 - p.size0) * t;
      const alpha = p.alpha0 + (p.alpha1 - p.alpha0) * t;

      p.sprite.position.set(p.x, p.y);
      p.sprite.alpha = Math.max(0, alpha);

      if (p.stretch) {
        const speed = Math.hypot(p.vx, p.vy);
        const stretchLen = Math.min(4, 1 + speed * 0.012);
        p.sprite.width = size * stretchLen;
        p.sprite.height = size * 0.55;
        p.sprite.rotation = Math.atan2(p.vy, p.vx);
      } else {
        p.sprite.width = size;
        p.sprite.height = size;
        p.sprite.rotation = p.rotation;
      }
    }
  }

  clear(): void {
    for (const p of this.pool) {
      if (p.active) {
        p.active = false;
        p.sprite.visible = false;
      }
    }
    this.freeCount = POOL_SIZE;
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
