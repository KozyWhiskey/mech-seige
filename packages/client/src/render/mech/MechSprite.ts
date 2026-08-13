/**
 * One mech on the board — Neo Foundry pixel sprites (nearest-neighbour).
 *
 * Redraw policy: pixel buffers rebuild only when a *visual key* changes
 * (deploy, destroyed sections, wrecked, loadout, aim hardpoint). Walk uses a
 * transform bob — not pose A/B rebakes. Per-frame heat glow, flash, tilt, and
 * turret angle are transform/alpha mutations.
 */

import { Container, Graphics, Sprite, Texture } from 'pixi.js';

import {
  HEAT_BANDS,
  type ChassisDef,
  type MechSection,
  type MechState,
  type WeaponDef,
} from '../sim-contract';
// The one sim constant this file needs: where a shell is born relative to the
// mech's collision box. Imported rather than copied so the guide cannot drift.
import { MUZZLE_OFFSET_PIXELS } from '@mech/sim';
import { heatColor, heatIntensity, teamColor, UI } from '../palette';
import {
  bakeToCollisionPixels,
  composeMechPixels,
  resolveLoadoutWeapons,
  textureFromBuffer,
  type EquippedWeaponRef,
  type LegPose,
} from '../pixel';

/** Soft radial texture, shared by every mech halo and by the particle system. */
let softDotTexture: Texture | null = null;
export function getSoftDotTexture(): Texture {
  if (softDotTexture) return softDotTexture;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.42, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  softDotTexture = Texture.from(canvas);
  return softDotTexture;
}

export class MechSprite {
  readonly container = new Container();

  /** Ground contact point in world space. */
  x = 0;
  y = 0;

  private readonly shadow = new Graphics();
  private readonly halo = new Sprite(getSoftDotTexture());
  private readonly tiltPivot = new Container();
  private readonly flip = new Container();
  private readonly body = new Sprite();
  private readonly glow = new Sprite();
  private readonly flash = new Sprite();
  private readonly turret = new Container();
  private readonly barrel = new Sprite();
  private readonly ui = new Container();
  private readonly heatBar = new Graphics();
  private readonly marker = new Graphics();

  private chassis: ChassisDef;
  private weaponsTable: Record<string, WeaponDef>;
  private accent: number;
  private equipped: (EquippedWeaponRef | null)[] = [];
  private aimHardpoint: number | null = null;

  private bodyTex: Texture | null = null;
  private glowTex: Texture | null = null;
  private flashTex: Texture | null = null;
  private barrelTex: Texture | null = null;

  private mount = { x: 0, y: 0, length: 10, thickness: 4 };
  private pixelH = 48;
  private pixelW = 48;
  /** Art → world scale so sprite size ≈ chassis.width/height. */
  private fitScale = 1;

  private visualKey = '';
  private pose: LegPose = 'stand';
  private poseTimer = 0;
  private walking = false;
  private lastX = 0;
  private facing: -1 | 1 = 1;

  private heat = 0;
  private displayHeat = 0;
  private flashTimer = 0;
  private hitPulse = 0;
  private shakeT = 0;
  private aimAngleDeg: number | null = null;
  private turretAngle = 0;
  private isActive = false;
  private wrecked = false;
  private shutdown = false;
  private deployed = false;
  private time = 0;

  private destroyed: Record<MechSection, boolean> = { legs: false, torso: false, arms: false };

  constructor(
    mech: MechState,
    chassis: ChassisDef,
    weaponsTable: Record<string, WeaponDef> = {},
  ) {
    this.chassis = chassis;
    this.weaponsTable = weaponsTable;
    this.accent = teamColor(mech.team);
    this.equipped = resolveLoadoutWeapons(mech.loadout.hardpoints, weaponsTable);

    this.body.anchor.set(0.5, 1);
    this.glow.anchor.set(0.5, 1);
    this.flash.anchor.set(0.5, 1);
    this.barrel.anchor.set(0, 0.5);

    this.halo.anchor.set(0.5);
    this.halo.blendMode = 'add';
    this.halo.alpha = 0;

    this.glow.blendMode = 'add';
    this.flash.blendMode = 'add';
    this.flash.alpha = 0;

    this.flip.addChild(this.body, this.glow, this.flash);
    this.turret.addChild(this.barrel);
    this.tiltPivot.addChild(this.halo, this.flip, this.turret);
    this.ui.addChild(this.heatBar, this.marker);
    this.container.addChild(this.shadow, this.tiltPivot, this.ui);

    this.container.eventMode = 'none';
    this.container.interactiveChildren = false;

    this.rebuild(mech);
    this.syncFromState(mech, true);
  }

  private loadoutKey(mech: MechState): string {
    return mech.loadout.hardpoints.map((h) => h ?? '-').join(',');
  }

  private keyFor(mech: MechState): string {
    return [
      this.chassis.id,
      this.pose,
      mech.deployed ? 'D' : '-',
      mech.sections.legs.destroyed ? 'L' : '-',
      mech.sections.arms.destroyed ? 'A' : '-',
      mech.sections.torso.destroyed ? 'T' : '-',
      mech.alive ? '-' : 'X',
      this.loadoutKey(mech),
      this.aimHardpoint ?? 'def',
    ].join('|');
  }

  private rebuild(mech: MechState): void {
    this.equipped = resolveLoadoutWeapons(mech.loadout.hardpoints, this.weaponsTable);

    const composed = bakeToCollisionPixels(
      composeMechPixels(this.chassis, {
        className: this.chassis.className,
        pose: this.pose,
        deployed: mech.deployed,
        destroyedSections: {
          legs: mech.sections.legs.destroyed,
          torso: mech.sections.torso.destroyed,
          arms: mech.sections.arms.destroyed,
        },
        wrecked: !mech.alive,
        teamAccent: this.accent,
        weapons: this.equipped,
        aimHardpoint: this.aimHardpoint,
      }),
      this.chassis,
    );

    this.pixelH = composed.layout.canvas.h;
    this.pixelW = composed.layout.canvas.w;
    this.fitScale = composed.fitScale; // 1 after bake — textures are collision-sized
    this.mount = composed.worldMount;

    this.bodyTex = textureFromBuffer(composed.body, this.bodyTex);
    this.glowTex = textureFromBuffer(composed.glow, this.glowTex);
    this.flashTex = textureFromBuffer(composed.flash, this.flashTex);
    this.barrelTex = textureFromBuffer(composed.barrel, this.barrelTex);

    this.body.texture = this.bodyTex;
    this.glow.texture = this.glowTex;
    this.flash.texture = this.flashTex;
    this.barrel.texture = this.barrelTex;

    this.body.scale.set(1);
    this.glow.scale.set(1);
    this.flash.scale.set(1);
    this.barrel.scale.set(1);

    // Turret is a sibling of flip — mirror mount.x by facing so aim stays on the gun side.
    this.turret.position.set(Math.round(this.mount.x * this.facing), Math.round(this.mount.y));

    const worldH = this.pixelH * this.fitScale;
    const worldW = this.pixelW * this.fitScale;
    this.shadow.clear();
    this.shadow
      .ellipse(0, 0, worldW * 0.42, Math.max(3, worldH * 0.04))
      .fill({ color: 0x000000, alpha: 0.34 });

    this.halo.width = worldW * 1.8;
    this.halo.height = worldH * 1.4;
    this.halo.position.set(0, -worldH * 0.45);

    this.visualKey = this.keyFor(mech);
  }

  /** Hard sync from authoritative state. `snap` skips interpolation. */
  syncFromState(mech: MechState, snap = false): void {
    const nx = (mech.x as number) / 65536;
    const ny = (mech.y as number) / 65536;
    if (snap) {
      this.x = nx;
      this.y = ny;
      this.lastX = nx;
      this.walking = false;
      this.pose = 'stand';
    } else {
      this.x = nx;
      this.y = ny;
    }
    this.facing = mech.facing;
    this.heat = mech.heat;
    if (snap) this.displayHeat = mech.heat;
    this.wrecked = !mech.alive;
    this.shutdown = mech.shutdown;
    this.deployed = mech.deployed;
    this.destroyed.legs = mech.sections.legs.destroyed;
    this.destroyed.torso = mech.sections.torso.destroyed;
    this.destroyed.arms = mech.sections.arms.destroyed;
    this.equipped = resolveLoadoutWeapons(mech.loadout.hardpoints, this.weaponsTable);

    const key = this.keyFor(mech);
    if (key !== this.visualKey) this.rebuild(mech);
    this.updateHeatBar(mech);
  }

  moveTo(x: number, y: number): void {
    if (Math.abs(x - this.lastX) > 0.05) {
      this.walking = true;
      this.facing = x > this.lastX ? 1 : -1;
    }
    this.x = x;
    this.y = y;
  }

  setHeat(heat: number): void {
    this.heat = heat;
  }

  setActive(active: boolean): void {
    this.isActive = active;
  }

  setWrecked(): void {
    this.wrecked = true;
  }

  setDeployed(deployed: boolean): void {
    if (this.deployed === deployed) return;
    this.deployed = deployed;
    this.visualKey = '';
  }

  setSectionDestroyed(section: MechSection): void {
    this.destroyed[section] = true;
    this.visualKey = '';
  }

  /** Barrel aim in degrees (0 = right, 90 = up). `null` returns the barrel to rest. */
  setAim(angleDeg: number | null): void {
    this.aimAngleDeg = angleDeg;
  }

  /**
   * Which hardpoint drives the rotating turret. Pass weapon id to match loadout,
   * or hardpoint index. Rebuilds overlays when the aiming weapon changes.
   */
  setAimHardpoint(indexOrWeaponId: number | string | null): void {
    let next: number | null = null;
    if (typeof indexOrWeaponId === 'number') {
      next = indexOrWeaponId;
    } else if (typeof indexOrWeaponId === 'string') {
      const idx = this.equipped.findIndex((w) => w?.id === indexOrWeaponId);
      next = idx >= 0 ? idx : null;
    }
    if (next === this.aimHardpoint) return;
    this.aimHardpoint = next;
    this.visualKey = '';
  }

  hit(severity: number): void {
    this.flashTimer = 0.16;
    this.hitPulse = Math.min(1, severity);
    this.shakeT = 0.28;
  }

  get chassisDef(): ChassisDef {
    return this.chassis;
  }

  get teamAccent(): number {
    return this.accent;
  }

  get currentFacing(): -1 | 1 {
    return this.facing;
  }

  /** Where the art hangs the barrel. Presentation only — not where shells appear. */
  getAimOrigin(): { x: number; y: number } {
    return {
      x: this.x + Math.round(this.mount.x * this.facing),
      y: this.y + Math.round(this.mount.y),
    };
  }

  /**
   * Exactly where the sim spawns a projectile: the collision-box centre pushed
   * `MUZZLE_OFFSET_PIXELS` along the aim line (`spawnProjectiles`). The aim
   * guide has to start here, not at `getAimOrigin` — the art pivot sits behind
   * and above the box centre, which put the guide up to 20px off the real shot
   * before the shell had even left the barrel. A pure translation error like
   * that carries all the way to the impact point.
   */
  getMuzzleOrigin(angleDeg: number): { x: number; y: number } {
    const rad = (angleDeg * Math.PI) / 180;
    const cx = this.x;
    const cy = this.y - this.chassis.height / 2;
    return {
      x: Math.round(cx) + Math.round(Math.cos(rad) * MUZZLE_OFFSET_PIXELS),
      // Screen space is +y down, so an upward shot moves the muzzle up.
      y: Math.round(cy) - Math.round(Math.sin(rad) * MUZZLE_OFFSET_PIXELS),
    };
  }

  sectionAnchor(section: MechSection): { x: number; y: number } {
    const worldH = this.pixelH * this.fitScale;
    const frac = section === 'legs' ? 0.16 : section === 'torso' ? 0.55 : 0.82;
    return { x: this.x, y: this.y - worldH * frac };
  }

  bounds(out: { x0: number; y0: number; x1: number; y1: number }): void {
    const worldH = this.pixelH * this.fitScale;
    const worldW = this.pixelW * this.fitScale;
    const hw = worldW * 0.5;
    out.x0 = this.x - hw;
    out.x1 = this.x + hw;
    out.y0 = this.y - worldH * 1.05;
    out.y1 = this.y + 6;
  }

  update(dt: number, cameraZoom: number): void {
    this.time += dt;

    // Walk bob is transform-only. Pose A/B used to force a full pixel rebake
    // every ~130ms per moving mech, which hitching the match during AI walks
    // and shot resolution. Keep stand silhouette; animate with a light bob.
    if (this.walking && !this.wrecked && !this.destroyed.legs) {
      this.poseTimer += dt;
    } else {
      this.poseTimer = 0;
      if (this.pose !== 'stand') {
        this.pose = 'stand';
        // No rebake — stand was already the baked silhouette.
      }
    }
    if (Math.abs(this.x - this.lastX) < 0.02) this.walking = false;
    this.lastX = this.x;

    if (this.visualKey === '') this.rebuildFromCache();

    // Integer snap — art direction hard rule.
    const bob =
      this.walking && !this.wrecked && !this.destroyed.legs
        ? Math.round(Math.abs(Math.sin(this.poseTimer * 14)) * 2)
        : 0;
    this.container.position.set(Math.round(this.x), Math.round(this.y) - bob);
    this.flip.scale.x = this.facing;
    this.turret.position.x = Math.round(this.mount.x * this.facing);
    this.turret.position.y = Math.round(this.mount.y);

    this.displayHeat += (this.heat - this.displayHeat) * (1 - Math.exp(-6 * dt));
    const hi = this.wrecked ? 0 : heatIntensity(this.displayHeat);
    const hc = heatColor(this.displayHeat);

    let shimmer = 1;
    if (this.displayHeat >= HEAT_BANDS.critical) {
      shimmer = 1 + Math.sin(this.time * 17) * 0.22;
    } else if (this.displayHeat >= HEAT_BANDS.elevated) {
      shimmer = 1 + Math.sin(this.time * 8) * 0.08;
    }

    this.glow.tint = hc;
    this.glow.alpha = Math.min(1, hi * 1.15 * shimmer);
    // Soft halo suppressed — Neo Foundry forbids bloom soup on sticker sprites.
    // Keep sprite for API/heat critical path but alpha stays effectively off.
    this.halo.tint = hc;
    this.halo.alpha =
      !this.wrecked && this.displayHeat >= HEAT_BANDS.critical
        ? Math.max(0, (hi - 0.55) * 0.04 * shimmer)
        : 0;

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      this.flash.alpha = Math.max(0, this.flashTimer / 0.16) * 0.85;
    } else {
      this.flash.alpha = 0;
    }

    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const a = this.shakeT * this.hitPulse * 26;
      this.tiltPivot.position.x = Math.round(Math.sin(this.shakeT * 90) * a);
      this.tiltPivot.position.y = Math.round(Math.cos(this.shakeT * 71) * a * 0.4);
    } else {
      this.tiltPivot.position.set(0, 0);
    }

    const targetTilt = this.wrecked ? this.facing * 0.42 : this.shutdown ? this.facing * 0.09 : 0;
    this.tiltPivot.rotation += (targetTilt - this.tiltPivot.rotation) * (1 - Math.exp(-5 * dt));
    this.container.alpha = this.wrecked ? 0.94 : 1;

    const rest = this.facing > 0 ? 0 : 180;
    const target = this.aimAngleDeg ?? rest;
    let delta = ((target - this.turretAngle + 540) % 360) - 180;
    this.turretAngle += delta * (1 - Math.exp(-14 * dt));
    this.turret.rotation = (-this.turretAngle * Math.PI) / 180;
    this.turret.scale.y = Math.cos((this.turretAngle * Math.PI) / 180) < 0 ? -1 : 1;
    this.turret.visible = !this.wrecked;

    const worldH = this.pixelH * this.fitScale;
    // Counter-scaling the overlay against camera zoom keeps it legible when the
    // camera pulls back to fit the map, but the old 1.6x ceiling meant the
    // chrome grew while the mech shrank — at whole-map framing the readout was
    // several times the size of the unit it described. 1.15 keeps it readable
    // without letting it outgrow the silhouette.
    const uiScale = Math.min(1.15, Math.max(0.45, 1 / Math.max(0.001, cameraZoom)));
    this.ui.scale.set(uiScale);
    this.ui.position.set(0, -worldH * 1.08);

    this.marker.visible = this.isActive && !this.wrecked;
    if (this.marker.visible) {
      this.marker.position.y = -14 + Math.sin(this.time * 3.4) * 3;
    }
  }

  private rebuildFromCache(): void {
    const fake = {
      deployed: this.deployed,
      alive: !this.wrecked,
      loadout: { chassisId: this.chassis.id, hardpoints: this.equipped.map((w) => w?.id ?? null) },
      sections: {
        legs: { destroyed: this.destroyed.legs },
        torso: { destroyed: this.destroyed.torso },
        arms: { destroyed: this.destroyed.arms },
      },
    } as unknown as MechState;
    this.rebuild(fake);
  }

  /**
   * The per-mech status overlay: heat above, section damage under it.
   *
   * This used to be a flat 40px wide for every chassis, which is nearly twice
   * a Scout's 22px collision box — combined with `uiScale` inflating it up to
   * 1.6x when the camera is zoomed out to fit the map, it rendered as a grey
   * plank floating over a mech only a few pixels tall. (The three "blocks"
   * were the bar's own black backing, sliced up by the two white band ticks,
   * showing through because a cool mech has no fill.)
   *
   * Two rules now keep it in proportion:
   *   - the bar is sized off the chassis, so a Siege gets a wider readout
   *     than a Scout instead of every mech getting the same slab;
   *   - nothing draws unless it has something to say. `battle-tiny` is canon
   *     and its mechs are clean silhouettes, so a mech at zero heat and full
   *     armour shows no chrome at all. Clutter appears exactly when the
   *     player needs it, which is also when they'll actually read it.
   */
  private updateHeatBar(mech: MechState): void {
    const g = this.heatBar;
    g.clear();
    if (!mech.alive) return;

    // Tied to the collision box, with a floor so a Scout stays legible and a
    // ceiling so a Siege doesn't grow a billboard.
    const w = Math.max(14, Math.min(30, this.chassis.width * 0.85));
    const h = 3;

    const frac = Math.max(0, Math.min(1, mech.heat / 100));
    if (frac > 0.01) {
      g.rect(-w / 2 - 1, -1, w + 2, h + 2).fill({ color: 0x000000, alpha: 0.55 });
      const col =
        mech.heat >= HEAT_BANDS.critical
          ? 0xff5a2a
          : mech.heat >= HEAT_BANDS.elevated
            ? 0xffb03a
            : 0x66d0ff;
      g.rect(-w / 2, 0, w * frac, h).fill({ color: col });
      // The band ticks are gone: at 3px tall they read as breaks in the bar
      // rather than thresholds, and the rail's cell meter carries the bands.
    }

    const order: MechSection[] = ['legs', 'torso', 'arms'];
    const damaged = order.some((s) => {
      const sec = mech.sections[s];
      return sec.destroyed || (sec.maxHp > 0 && sec.hp < sec.maxHp);
    });
    if (!damaged) return;

    const pipY = frac > 0.01 ? h + 2 : 0;
    const gap = 1;
    const pipW = (w - gap * 2) / 3;
    for (let i = 0; i < 3; i++) {
      const s = mech.sections[order[i]];
      const f = s.maxHp > 0 ? Math.max(0, s.hp / s.maxHp) : 0;
      const x = -w / 2 + i * (pipW + gap);
      g.rect(x, pipY, pipW, 2).fill({ color: 0x000000, alpha: 0.6 });
      if (f > 0) {
        g.rect(x, pipY, pipW * f, 2).fill({
          color: order[i] === 'torso' ? UI.damageTorso : order[i] === 'legs' ? UI.damageLegs : UI.damageArms,
        });
      }
    }

    this.marker.clear();
    this.marker
      .moveTo(-7, -20)
      .lineTo(7, -20)
      .lineTo(0, -11)
      .closePath()
      .fill({ color: this.accent });
  }

  destroy(): void {
    for (const t of [this.bodyTex, this.glowTex, this.flashTex, this.barrelTex]) {
      t?.destroy(true);
    }
    this.container.destroy({ children: true });
  }
}
