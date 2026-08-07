/**
 * `MatchRenderer` — the PixiJS Application wrapper that owns everything under
 * `src/render/**`. This is the file screens mount/unmount; the exported contract
 * (`MatchRendererOptions` + `MatchRenderer`) is fixed — see the class doc below for how the
 * pieces fit together.
 *
 * Composition, not reinvention: `Camera`, `Background`, `TerrainLayer`, and `MechSprite` are
 * all pre-existing modules. This file wires them to a presentation queue that walks
 * `SimEvent[]` in real time (`playResolution`), a `ParticlePool`-backed VFX layer, a
 * procedural `AudioDirector`, and ShellShock-style aim input (`AimController`).
 */

import { Application, Container, Graphics, Ticker } from 'pixi.js';

import {
  fx,
  HEAT_BANDS,
  type ContentBundle,
  type MatchState,
  type MechId,
  type SimEvent,
  type UtilityEffect,
  type WeaponDef,
  type WeaponFamily,
} from './sim-contract';
import { MECH_TONES, SKY, UI } from './palette';
import { Camera } from './camera';
import { Background } from './background';
import { TerrainLayer } from './terrain/TerrainLayer';
import { MechSprite } from './mech/MechSprite';
import { ParticlePool } from './particles';
import { VfxDirector } from './vfx';
import { AudioDirector } from './audio';
import { DamageNumberManager } from './damageNumbers';
import { AimController, type AimBinds } from './aim';
import { createFlightPacer } from './flightPacer';
import { trajectory, type TrajectoryParams } from './trajectory';
// Imported from the sim itself rather than mirrored locally: the preview arc has
// to integrate with the *same* numbers the authoritative shot uses, and a
// duplicated copy silently drifting is precisely how the trajectory stopped
// matching reality in the first place.
import { POWER_TO_VELOCITY, WIND_ACCEL_SCALE } from '@mech/sim';

export interface MatchRendererOptions {
  canvas: HTMLCanvasElement;
  content: ContentBundle;
  onAimChange?: (angleDeg: number, power: number) => void;
  onFire?: (angleDeg: number, power: number) => void;
  onMoveIntent?: (dir: -1 | 1, ticks: number) => void;
  /** Canvas click hit-test result — the mech under the cursor, or null for empty ground. */
  onMechClick?: (mechId: MechId | null) => void;
  /** Initial angle/power/fire key bindings; defaults to the arrow-keys + Space layout. */
  binds?: Partial<AimBinds>;
}

const TICK_DT = 1 / 60;
const MOVE_KEY_INTERVAL = 0.12;
const MOVE_KEY_TICKS = 6;
/**
 * Beat held on the impact point after a shot lands, before `TurnStarted` pans the
 * camera to whoever is up next. Without it the crater is on screen for the ~0.05s
 * the carve event waits and then the camera is already gone, so the terrain
 * damage — the thing that changes the board — never actually reads.
 *
 * Applied at most once per resolution, so a multi-projectile weapon (SRM-4,
 * LRM-8) settles once rather than once per sub-munition.
 */
const IMPACT_SETTLE_SECONDS = 0.42;
/**
 * How far ahead the aim guide is simulated, in sim ticks. A full-power shot flies
 * roughly 200-260 ticks, so this shows the launch arc and its curve without
 * drawing the shell all the way onto the target — solving the shot is meant to
 * be the skill (GDD: "the shot is the whole game"). Raise it toward 260 for a
 * full solution line, lower it for a barer hint.
 */
const AIM_GUIDE_TICKS = 115;
/** Ticks between guide dots. */
const AIM_GUIDE_STEP = 4;

interface ProjectileVisual {
  id: number;
  family: WeaponFamily;
  gfx: Graphics;
  lastX: number;
  lastY: number;
}

interface TerrainRiser {
  x: number;
  y: number;
  w: number;
  h: number;
  material: number;
  t: number;
  duration: number;
}

export class MatchRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly content: ContentBundle;
  private readonly opts: MatchRendererOptions;

  private app: Application | null = null;
  private camera!: Camera;
  private background = new Background();
  private terrain = new TerrainLayer();
  private particles = new ParticlePool();
  private vfx: VfxDirector;
  private audio = new AudioDirector();
  private damageNumbers = new DamageNumberManager();
  private aimController: AimController;
  private aimGraphics = new Graphics();
  /** Destination ghost for queued walk/jump — lives in world space under the camera. */
  private moveGhost = new Graphics();
  private movePreview: { x: number; y: number; blocked: boolean } | null = null;

  private worldContainer = new Container();
  private mechLayer = new Container();
  private projectileLayer = new Container();

  private mechSprites = new Map<MechId, MechSprite>();
  private projectiles = new Map<number, ProjectileVisual>();
  private risers: TerrainRiser[] = [];

  private state: MatchState | null = null;
  private localMechId: MechId | null = null;
  private animSpeed = 1;

  private queue: SimEvent[] | null = null;
  private queueIndex = 0;
  private queueWait = 0;
  /** Pending impact-settle beat, consumed just before the next `TurnStarted`. */
  private impactSettle = 0;
  /** Keeps flight playback at real time regardless of projectile count. */
  private flightPacer = createFlightPacer();
  /** Weapon the aim guide simulates; set from the HUD's selected hardpoint. */
  private previewWeaponId: string | null = null;
  private queueResolve: (() => void) | null = null;

  private moveKeys = new Set<string>();
  private moveAccum = 0;

  /** Skip redrawing the aim Graphics when dial/origin/camera haven't moved. */
  private aimDrawKey = '';

  private destroyed = false;

  constructor(opts: MatchRendererOptions) {
    this.opts = opts;
    this.canvas = opts.canvas;
    this.content = opts.content;
    this.vfx = new VfxDirector(this.particles);

    this.aimController = new AimController(
      {
        onAimChange: (angle: number, power: number) => this.opts.onAimChange?.(angle, power),
        onFire: (angle: number, power: number) => this.opts.onFire?.(angle, power),
        onInteract: () => this.audio.resume(),
      },
      opts.binds,
    );

    this.tick = this.tick.bind(this);
    this.onCanvasPointerDown = this.onCanvasPointerDown.bind(this);
    this.onWheel = this.onWheel.bind(this);
    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  async init(): Promise<void> {
    const app = new Application();
    await app.init({
      canvas: this.canvas,
      // Pixel art — antialias softens the silhouette and costs GPU fill.
      antialias: false,
      autoDensity: true,
      resolution: Math.min(1.5, (typeof window !== 'undefined' && window.devicePixelRatio) || 1),
      backgroundColor: SKY.high,
      preference: 'webgl',
    });
    this.app = app;

    this.terrain.attach(app.renderer);

    app.stage.addChild(this.background.container);
    app.stage.addChild(this.worldContainer);
    this.worldContainer.addChild(this.terrain.container);
    this.worldContainer.addChild(this.projectileLayer);
    this.worldContainer.addChild(this.mechLayer);
    this.worldContainer.addChild(this.moveGhost);
    this.worldContainer.addChild(this.vfx.container);
    app.stage.addChild(this.aimGraphics);
    app.stage.addChild(this.damageNumbers.container);

    this.camera = new Camera(this.worldContainer);

    const startW = this.canvas.clientWidth || this.canvas.width || 960;
    const startH = this.canvas.clientHeight || this.canvas.height || 540;
    this.resize(startW, startH);

    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.aimController.attach();

    app.ticker.add(this.tick);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.app?.ticker.remove(this.tick);

    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.aimController.destroy();

    for (const sprite of this.mechSprites.values()) sprite.destroy();
    this.mechSprites.clear();
    for (const pv of this.projectiles.values()) pv.gfx.destroy();
    this.projectiles.clear();

    this.terrain.destroy();
    this.background.destroy();
    this.vfx.destroy();
    this.particles.destroy();
    this.damageNumbers.destroy();
    this.aimGraphics.destroy();
    this.moveGhost.destroy();
    this.audio.destroy();

    this.app?.destroy(true, { children: true, texture: true });
    this.app = null;

    this.queueResolve?.();
    this.queueResolve = null;
    this.queue = null;
  }

  resize(width: number, height: number): void {
    if (!this.app) return;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this.app.renderer.resize(w, h);
    this.camera.resize(w, h);
    this.background.resize(w, h);
    // Keep the whole map framed at any window size, so the view scale is a
    // function of the viewport alone and never drifts during a match.
    if (this.state) this.camera.fitWorld(true);
  }

  // -------------------------------------------------------------------------
  // State sync
  // -------------------------------------------------------------------------

  /** Hard snapshot set — new match, rejoin, or any out-of-band correction. No animation. */
  setState(state: MatchState): void {
    this.state = state;
    this.terrain.setTerrain(state.terrain);
    this.camera.setWorldBounds(state.terrain.width, state.terrain.height);
    this.risers.length = 0;

    const seen = new Set<MechId>();
    for (const mech of state.mechs) {
      seen.add(mech.id);
      const chassis = this.content.chassis[mech.chassisId];
      if (!chassis) continue;
      let sprite = this.mechSprites.get(mech.id);
      if (!sprite) {
        sprite = new MechSprite(mech, chassis, this.content.weapons);
        this.mechSprites.set(mech.id, sprite);
        this.mechLayer.addChild(sprite.container);
      }
      sprite.syncFromState(mech, true);
      sprite.setActive(mech.id === state.activeMechId);
      sprite.setAim(null);
      sprite.setAimHardpoint(null);
    }
    for (const [id, sprite] of Array.from(this.mechSprites)) {
      if (!seen.has(id)) {
        sprite.destroy();
        this.mechSprites.delete(id);
      }
    }

    for (const pv of this.projectiles.values()) pv.gfx.destroy();
    this.projectiles.clear();
    this.particles.clear();
    /**
     * The ghost arc is deliberately NOT cleared here. `setState` runs at the end
     * of every resolution, so nulling it destroyed the previous-shot bracket at
     * exactly the moment the player's next turn opened — deleting the only
     * visual aid for bracketing, which is the core skill of the game. The ghost
     * is aim UI, not world state; `store.fire()` is what owns it.
     */

    // Abandon any in-flight presentation — a hard snapshot supersedes it.
    if (this.queue) {
      this.queue = null;
      const resolve = this.queueResolve;
      this.queueResolve = null;
      resolve?.();
    }

    this.frameOnActiveMech(true);
  }

  /**
   * The resting view: the entire map, always. Previously this zoomed onto the
   * active mech and the camera additionally chased projectiles and punched in on
   * every impact, so the view scale was in near-constant motion and mechs off to
   * one side were simply not on screen. A fixed whole-board framing means the
   * player can see every mech and every shot without the picture moving.
   */
  private frameOnActiveMech(instant: boolean): void {
    if (!this.state) return;
    this.camera.fitWorld(instant);
  }

  setLocalControl(mechId: MechId | null): void {
    this.localMechId = mechId;
    this.aimController.setEnabled(mechId !== null);
    if (mechId === null) {
      this.aimGraphics.clear();
    }
    for (const [id, sprite] of this.mechSprites) {
      if (id !== mechId) {
        sprite.setAim(null);
        sprite.setAimHardpoint(null);
      }
    }
  }

  /**
   * Pushes the HUD's aim draft into the renderer. `weaponId` is what the guide
   * arc is simulated with — without it every weapon would draw the same curve.
   */
  setAimPreview(angleDeg: number, power: number, weaponId?: string | null): void {
    this.aimController.setPreview(angleDeg, power);
    if (weaponId !== undefined) this.previewWeaponId = weaponId;
    // Drive the local mech's aiming hardpoint so the rotating barrel matches loadout.
    if (this.localMechId !== null && weaponId !== undefined) {
      this.mechSprites.get(this.localMechId)?.setAimHardpoint(weaponId);
    }
    this.aimDrawKey = '';
  }

  /** What the arc currently shows — Fire / Space submit this, not a stale HUD store. */
  getAim(): { angleDeg: number; power: number } {
    return { angleDeg: this.aimController.angleDeg, power: this.aimController.power };
  }

  /** Live-updates aim/fire key bindings — called when the player rebinds in Settings. */
  setBinds(binds: Partial<AimBinds>): void {
    this.aimController.setBinds(binds);
  }

  /** Records the shot the next aim should bracket against (the faint ghost arc). */
  setGhost(angleDeg: number, power: number): void {
    this.aimController.setGhost(angleDeg, power);
    this.aimDrawKey = '';
  }

  /**
   * Show where the active mech will stand after the queued walk/jump. The
   * authoritative position only updates during resolution — this is presentation
   * intent only. Also offsets the aim guide so the arc leaves the post-move muzzle.
   */
  setMovePreview(preview: { x: number; y: number; blocked: boolean } | null): void {
    this.movePreview = preview;
    this.redrawMoveGhost();
    this.aimDrawKey = '';
  }

  setAnimationSpeed(mult: number): void {
    this.animSpeed = Math.max(0.1, mult);
  }

  // -------------------------------------------------------------------------
  // Presentation queue
  // -------------------------------------------------------------------------

  playResolution(events: SimEvent[]): Promise<void> {
    // A previous resolution should always have finished before the next starts, but guard
    // against overlap: resolve the stale promise rather than leaving it hanging.
    if (this.queue) {
      const resolve = this.queueResolve;
      this.queueResolve = null;
      resolve?.();
    }
    return new Promise((resolve) => {
      if (events.length === 0) {
        resolve();
        return;
      }
      this.queue = events;
      this.queueIndex = 0;
      this.queueWait = 0;
      this.impactSettle = 0;
      this.flightPacer.reset();
      this.queueResolve = resolve;
    });
  }

  private processEvent(ev: SimEvent): number {
    switch (ev.t) {
      case 'TurnStarted': {
        // No camera move: the whole map is already in frame, and reframing on
        // every turn was a large part of the view never sitting still. Which
        // mech is up is communicated by the sprite highlight and the HUD.
        for (const [id, sprite] of this.mechSprites) sprite.setActive(id === ev.mechId);
        return 0.3;
      }

      case 'MechMoved': {
        const sprite = this.mechSprites.get(ev.mechId);
        sprite?.moveTo(ev.x, ev.y);
        return TICK_DT;
      }

      case 'DeployToggled': {
        const sprite = this.mechSprites.get(ev.mechId);
        sprite?.setDeployed(ev.deployed);
        return 0.2;
      }

      case 'ProjectileSpawned': {
        const weapon = this.content.weapons[ev.weaponId];
        const family: WeaponFamily = weapon?.family ?? 'ballistic';
        const gfx = new Graphics();
        const core = family === 'energy' ? 0xc8f4ff : family === 'missile' ? 0xffb27a : 0xffd9a0;
        gfx.circle(0, 0, family === 'energy' ? 3.4 : 4.4).fill({ color: core });
        gfx.position.set(ev.x, ev.y);
        this.projectileLayer.addChild(gfx);
        this.projectiles.set(ev.id, { id: ev.id, family, gfx, lastX: ev.x, lastY: ev.y });
        this.vfx.weaponLaunch(family, ev.x, ev.y, Math.atan2(-ev.vy, ev.vx));
        this.audio.playLaunch(family);
        return 0.03;
      }

      case 'ProjectileMoved': {
        const pv = this.projectiles.get(ev.id);
        if (pv) {
          pv.gfx.position.set(ev.x, ev.y);
          pv.lastX = ev.x;
          pv.lastY = ev.y;
          this.vfx.projectileTrail(ev.id, pv.family, ev.x, ev.y, TICK_DT);
          // No camera follow — the shell is already on screen at whole-map zoom,
          // and chasing it was the most visible source of the constant motion.
        }
        return this.flightPacer.charge(ev.id, TICK_DT);
      }

      case 'ProjectileExpired': {
        const pv = this.projectiles.get(ev.id);
        if (pv) {
          pv.gfx.destroy();
          this.projectiles.delete(ev.id);
          this.vfx.clearTrail(ev.id);
        }
        return 0;
      }

      case 'Detonation': {
        /**
         * Drop the shell that just landed. `Detonation` carries no projectile
         * id, so this matches by proximity — but `ev.radius` is the weapon's
         * *damage* splash, which for an EMP is 90px. A 138px kill zone deleted
         * three of an LRM-8's eight missiles while they were still in the air,
         * and they then exploded out of nothing. Keep the window tight: it only
         * has to cover one tick of travel plus the shell's own sprite.
         */
        const clearR = Math.min(ev.radius + 12, 28);
        const clearR2 = clearR * clearR;
        for (const [id, pv] of Array.from(this.projectiles)) {
          const dx = pv.lastX - ev.x;
          const dy = pv.lastY - ev.y;
          if (dx * dx + dy * dy > clearR2) continue;
          pv.gfx.destroy();
          this.projectiles.delete(id);
          this.vfx.clearTrail(id);
        }
        const weapon = this.content.weapons[ev.weaponId];
        const family: WeaponFamily = weapon?.family ?? 'ballistic';
        // Every utility kind gets its own read. `utilityVfxKind` is exhaustive
        // over `UtilityEffect['kind']`, so a new one is a compile error here
        // rather than a silent fall-through to a generic explosion.
        switch (utilityVfxKind(weapon?.utility)) {
          case 'emp':
            this.vfx.empPulse(ev.x, ev.y, Math.max(24, ev.radius));
            this.audio.playEmp();
            break;
          case 'repair':
            this.vfx.repairSparkle(ev.x, ev.y);
            this.audio.playRepair();
            break;
          case 'shield':
            this.vfx.shieldBloom(ev.x, ev.y, Math.max(28, ev.radius));
            this.audio.playRepair();
            break;
          case 'terraform':
            // The riser animation on TerrainAdded is the read; no blast here.
            break;
          default:
            this.vfx.detonation(family, ev.x, ev.y, ev.radius);
            this.audio.playImpact(family, ev.radius / 60);
            break;
        }
        this.camera.impact(Math.min(1, ev.radius / 70));
        /**
         * Only spend the impact beat once the sky is clear. This wait halts the
         * whole event queue, `ProjectileMoved` included, so charging it while
         * siblings are still flying froze the other seven missiles of an LRM
         * salvo solid in mid-air for ~0.28s — five times per volley. Let the
         * blast VFX play out concurrently with the surviving arcs instead.
         */
        if (this.projectiles.size > 0) return 0;
        return 0.22 + Math.min(0.35, ev.radius * 0.003);
      }

      case 'TerrainDeformed': {
        // `budget`, not `radius`: re-run the authority's carve so the presented
        // mask matches the resolved one. `radius` is the achieved reach, used
        // below only to size the debris burst.
        const result = this.terrain.carveCircle(ev.x, ev.y, ev.budget);
        if (result.removed > 0) {
          this.vfx.debris(ev.x, ev.y, result.dominant, Math.min(28, 6 + result.removed * 0.02));
          // Hold on the crater before the camera moves on (consumed in `tick`).
          this.impactSettle = IMPACT_SETTLE_SECONDS;
        }
        return 0.05;
      }

      case 'TerrainAdded': {
        this.risers.push({ x: ev.x, y: ev.y, w: ev.width, h: ev.height, material: ev.material, t: 0, duration: 0.5 });
        this.vfx.terraformRise(ev.x, ev.y, ev.width);
        return 0.06;
      }

      case 'DamageDealt': {
        const sprite = this.mechSprites.get(ev.mechId);
        if (sprite) {
          const anchor = sprite.sectionAnchor(ev.section);
          this.damageNumbers.spawnDamage(anchor.x, anchor.y, ev.amount, ev.section, ev.wasDirect);
          sprite.hit(Math.min(1, ev.amount / 40));
        }
        return 0.05;
      }

      case 'ShieldAbsorbed': {
        const sprite = this.mechSprites.get(ev.mechId);
        if (sprite) {
          sprite.hit(0.25);
          const anchor = sprite.sectionAnchor('torso');
          this.damageNumbers.spawnLabel(anchor.x, anchor.y, `${Math.round(ev.amount)} SHIELD`, UI.shield);
        }
        return 0.08;
      }

      case 'Healed': {
        const sprite = this.mechSprites.get(ev.mechId);
        if (sprite) {
          const anchor = sprite.sectionAnchor('torso');
          this.damageNumbers.spawnHeal(anchor.x, anchor.y, ev.amount);
          this.vfx.repairSparkle(anchor.x, anchor.y);
        }
        this.audio.playRepair();
        return 0.3;
      }

      case 'HeatChanged': {
        const sprite = this.mechSprites.get(ev.mechId);
        sprite?.setHeat(ev.to);
        this.audio.updateHeat(ev.mechId, ev.to, HEAT_BANDS.elevated, HEAT_BANDS.critical);
        return 0;
      }

      case 'Overload': {
        const sprite = this.mechSprites.get(ev.mechId);
        if (sprite) {
          sprite.hit(1);
          const anchor = sprite.sectionAnchor('torso');
          this.damageNumbers.spawnLabel(anchor.x, anchor.y, 'OVERLOAD', 0xff5a2a);
        }
        this.audio.playOverload();
        this.camera.impact(0.6);
        return 0.5;
      }

      case 'ShutdownRecovered':
        return 0.1;

      case 'ComponentDestroyed': {
        const sprite = this.mechSprites.get(ev.mechId);
        if (sprite) {
          const anchor = sprite.sectionAnchor(ev.section);
          sprite.setSectionDestroyed(ev.section);
          this.particles.burst(anchor.x, anchor.y, 14, {
            color: MECH_TONES.torn,
            speed: 150,
            life: 0.6,
            size: 4,
            sizeEnd: 1,
            gravity: 260,
            drag: 1.2,
            stretch: true,
          });
        }
        return 0.3;
      }

      case 'MechDestroyed': {
        const sprite = this.mechSprites.get(ev.mechId);
        if (sprite) {
          const h = sprite.chassisDef.height;
          sprite.setWrecked();
          this.vfx.detonation('ballistic', sprite.x, sprite.y - h * 0.35, 70);
          this.particles.burst(sprite.x, sprite.y - h * 0.4, 30, {
            color: 0xffb347,
            speed: 220,
            life: 0.7,
            size: 6,
            sizeEnd: 1,
            gravity: 320,
            drag: 1.1,
            stretch: true,
            additive: true,
          });
        }
        this.audio.playDestroyed();
        this.camera.impact(1);
        return 0.6;
      }

      case 'MechLanded': {
        const sprite = this.mechSprites.get(ev.mechId);
        if (ev.fallDamage > 0) {
          sprite?.hit(Math.min(1, ev.fallDamage / 30));
          this.camera.impact(Math.min(0.6, ev.fallDamage / 40));
        }
        return 0.15;
      }

      case 'WindChanged':
        return 0;

      case 'SiegeEvent':
        this.camera.addShake(22);
        return 0.6;

      case 'AmmoChanged':
        return 0;

      case 'MatchEnded':
        this.aimController.setEnabled(false);
        return 0.2;

      case 'CommandRejected':
      default:
        return 0;
    }
  }

  // -------------------------------------------------------------------------
  // Frame loop
  // -------------------------------------------------------------------------

  private tick(ticker: Ticker): void {
    const rawDt = Math.min(0.05, ticker.deltaMS / 1000);
    const scale = this.queue ? this.animSpeed : 1;
    const simDt = rawDt * scale;

    this.camera.update(simDt);
    this.background.update(simDt, this.camera);
    this.terrain.flush(simDt);
    for (const sprite of this.mechSprites.values()) sprite.update(simDt, this.camera.effectiveZoom);
    this.particles.update(simDt);
    this.vfx.update(simDt);
    this.updateRisers(simDt);
    this.damageNumbers.update(simDt, this.camera);

    this.aimController.update(rawDt);
    this.updateAimOverlay();
    this.updateMoveKeys(rawDt);

    if (this.queue) {
      this.queueWait -= simDt;
      let guard = 0;
      while (this.queue && this.queueWait <= 0 && guard++ < 64) {
        if (this.queueIndex >= this.queue.length) {
          this.queue = null;
          const resolve = this.queueResolve;
          this.queueResolve = null;
          resolve?.();
          break;
        }
        const ev = this.queue[this.queueIndex];
        // Spend the settle beat *before* TurnStarted reframes the camera, so the
        // crater stays on screen a moment instead of being panned away from the
        // instant it appears. Leaves the event unconsumed for the next pass.
        if (ev.t === 'TurnStarted' && this.impactSettle > 0) {
          this.queueWait += this.impactSettle;
          this.impactSettle = 0;
          continue;
        }
        this.queueIndex++;
        this.queueWait += this.processEvent(ev);
      }
    }
  }

  private updateRisers(dt: number): void {
    for (let i = this.risers.length - 1; i >= 0; i--) {
      const r = this.risers[i];
      r.t += dt;
      const frac = Math.min(1, r.t / r.duration);
      this.terrain.addRect(r.x, r.y, r.w, r.h, r.material, frac);
      if (frac >= 1) this.risers.splice(i, 1);
    }
  }

  private updateAimOverlay(): void {
    const g = this.aimGraphics;
    if (this.localMechId === null) {
      if (this.aimDrawKey !== '') {
        g.clear();
        this.aimDrawKey = '';
      }
      return;
    }
    const sprite = this.mechSprites.get(this.localMechId);
    if (!sprite) return;

    sprite.setAim(this.aimController.angleDeg);

    const ghost = this.aimController.ghost;
    const angle = this.aimController.angleDeg;
    const power = this.aimController.power;
    // The guide must leave the same point the shell does, and that point moves
    // with the aim angle — the art's barrel pivot does not.
    const origin = sprite.getMuzzleOrigin(angle);
    // Shots resolve after walk/jump, so when a move is queued the guide leaves
    // the *destination* muzzle — otherwise the arc lies about the fire origin.
    const preview = this.movePreview;
    const fireOrigin = preview
      ? { x: origin.x + (preview.x - sprite.x), y: origin.y + (preview.y - sprite.y) }
      : origin;
    // Camera zoom/pan + aim dial + muzzle = redraw key. Avoid rebuilding ~40
    // Graphics circles every frame while idle — that was a steady-frame tax.
    const key = [
      fireOrigin.x | 0,
      fireOrigin.y | 0,
      angle.toFixed(1),
      power.toFixed(1),
      ghost ? `${ghost.angleDeg.toFixed(1)}:${ghost.power.toFixed(1)}` : '-',
      this.previewWeaponId ?? '',
      preview ? `${preview.x}:${preview.y}:${preview.blocked ? 1 : 0}` : '-',
      this.camera.zoom.toFixed(3),
      this.camera.x | 0,
      this.camera.y | 0,
    ].join('|');
    if (key === this.aimDrawKey) return;
    this.aimDrawKey = key;

    g.clear();
    if (ghost) {
      // The bracket arc left its own muzzle, at its own angle.
      const ghostOrigin = sprite.getMuzzleOrigin(ghost.angleDeg);
      this.drawTrajectory(g, ghostOrigin, ghost.angleDeg, ghost.power, UI.ghostArc, 0.32);
    }
    this.drawTrajectory(g, fireOrigin, angle, power, UI.aimDot, 1);
  }

  private redrawMoveGhost(): void {
    const g = this.moveGhost;
    g.clear();
    const preview = this.movePreview;
    if (!preview || this.localMechId === null) return;
    const sprite = this.mechSprites.get(this.localMechId);
    if (!sprite) return;

    const color = preview.blocked ? UI.powerHigh : UI.ghostArc;
    // Path from current feet to destination.
    g.moveTo(sprite.x, sprite.y);
    g.lineTo(preview.x, preview.y);
    g.stroke({ width: 1.5, color, alpha: 0.45 });

    // Destination marker — dashed diamond at the feet.
    const s = 10;
    g.poly([
      preview.x,
      preview.y - s,
      preview.x + s,
      preview.y,
      preview.x,
      preview.y + s * 0.35,
      preview.x - s,
      preview.y,
    ]);
    g.stroke({ width: 1.5, color, alpha: 0.85 });
    g.circle(preview.x, preview.y, 2.5).fill({ color, alpha: 0.7 });
  }

  private drawTrajectory(
    g: Graphics,
    origin: { x: number; y: number },
    angleDeg: number,
    power: number,
    color: number,
    alphaMul: number,
  ): void {
    if (power <= 0.5) return;

    // Integrated with the sim's own per-tick loop and the selected weapon's real
    // stats. This used to use an invented `speed = 70 + power * 4.6` with a
    // made-up timestep and no knowledge of velocityScale or drag at all, so
    // every weapon drew an identical arc that matched no actual shot — the guide
    // was actively lying about where the shell would go.
    const weapon = this.previewWeaponId ? this.content.weapons[this.previewWeaponId] : undefined;
    const vScale = weapon?.velocityScale ?? 1;
    const drag = weapon?.dragCoefficient ?? 0;
    const windCoef = weapon?.windCoefficient ?? 1;

    const params: TrajectoryParams = {
      angleDeg,
      power,
      velocityScale: vScale,
      dragCoefficient: drag,
      windCoefficient: windCoef,
      gravity: this.state ? fx(this.state.gravity) : 0.05,
      windStrength: this.state ? fx(this.state.wind.strength) : 0,
      windDirection: this.state ? this.state.wind.direction : 1,
      powerToVelocity: POWER_TO_VELOCITY,
      windAccelScale: WIND_ACCEL_SCALE,
      // A deployed Siege ignores wind entirely; the guide has to as well.
      deployed:
        this.localMechId !== null && this.state
          ? (this.state.mechs[this.localMechId]?.deployed ?? false)
          : false,
    };

    const groundLimit = this.terrain.height || 4096;
    const dotColor = power >= 85 ? UI.aimDotHot : color;
    const totalDots = Math.ceil(AIM_GUIDE_TICKS / AIM_GUIDE_STEP);

    let drawn = 0;
    for (const pt of trajectory(params, origin.x, origin.y, AIM_GUIDE_TICKS)) {
      if (pt.y > groundLimit || this.terrain.isSolid(pt.x, pt.y)) break;
      if (pt.tick % AIM_GUIDE_STEP !== 0) continue;

      const sx = this.camera.worldToScreenX(pt.x);
      const sy = this.camera.worldToScreenY(pt.y);
      const fade = 1 - drawn / totalDots;
      // Neo Foundry: hard dotted trajectory — thick outline + bright core so the
      // arc reads clearly against ash terrain (battle-tiny).
      const size = 2.2 + (power / 100) * 2.8;
      g.circle(sx, sy, size + 1.2).fill({
        color: 0x0a0c10,
        alpha: alphaMul * (0.55 + 0.35 * fade),
      });
      g.circle(sx, sy, size).fill({
        color: dotColor,
        alpha: alphaMul * (0.4 + 0.55 * fade) * Math.min(1, 0.45 + power / 100),
      });
      drawn++;
    }
  }

  private updateMoveKeys(dt: number): void {
    if (this.localMechId === null) return;
    this.moveAccum += dt;
    if (this.moveAccum < MOVE_KEY_INTERVAL) return;
    this.moveAccum = 0;
    if (this.moveKeys.has('KeyA') && !this.moveKeys.has('KeyD')) {
      this.opts.onMoveIntent?.(-1, MOVE_KEY_TICKS);
    } else if (this.moveKeys.has('KeyD') && !this.moveKeys.has('KeyA')) {
      this.opts.onMoveIntent?.(1, MOVE_KEY_TICKS);
    }
  }

  // -------------------------------------------------------------------------
  // Input plumbing not owned by AimController (inspect clicks + move keys)
  // -------------------------------------------------------------------------

  /**
   * The mouse inspects, it does not aim or fire. Aiming used to be a drag on the
   * canvas that fired on release, which meant a stray click anywhere on the
   * battlefield launched a shot — easy to do by accident and impossible to take
   * back. Aim is keyboard-only now (see `AimController`); a click here just
   * reports which mech was hit so the HUD can show its details.
   */
  private onCanvasPointerDown(e: PointerEvent): void {
    this.audio.resume();
    const rect = this.canvas.getBoundingClientRect();
    const wx = this.camera.screenToWorldX(e.clientX - rect.left);
    const wy = this.camera.screenToWorldY(e.clientY - rect.top);
    this.opts.onMechClick?.(this.mechAt(wx, wy));
  }

  /** Topmost living mech whose bounds contain the point, or null. */
  private mechAt(wx: number, wy: number): MechId | null {
    let hit: MechId | null = null;
    const b = { x0: 0, y0: 0, x1: 0, y1: 0 };
    for (const [id, sprite] of this.mechSprites) {
      sprite.bounds(b);
      // A little slack so small mechs stay clickable at whole-map zoom.
      const pad = 10;
      if (wx >= b.x0 - pad && wx <= b.x1 + pad && wy >= b.y0 - pad && wy <= b.y1 + pad) {
        hit = id;
      }
    }
    return hit;
  }


  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    this.camera.zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY);
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.code === 'KeyA' || e.code === 'KeyD') this.moveKeys.add(e.code);
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.moveKeys.delete(e.code);
  }
}

/**
 * Which presentation a utility effect gets. Exhaustive over
 * `UtilityEffect['kind']` on purpose: the Detonation handler used to be an
 * `if emp / else if repair / else generic` chain, so `terraform` already fell
 * through to a generic explosion and any new kind would too — silently. The
 * `never` assignment below turns that into a compile error.
 *
 * Exported so a test can assert every declared kind maps to a real branch
 * without having to drive the whole renderer.
 */
export function utilityVfxKind(
  utility: WeaponDef['utility'] | undefined,
): UtilityEffect['kind'] | null {
  if (!utility) return null;
  switch (utility.kind) {
    case 'emp':
    case 'repair':
    case 'shield':
    case 'terraform':
      return utility.kind;
    default: {
      const unhandled: never = utility;
      void unhandled;
      return null;
    }
  }
}

export type { ContentBundle, MatchState, MechId, SimEvent } from './sim-contract';
