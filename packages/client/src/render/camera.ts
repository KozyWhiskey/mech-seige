/**
 * Match camera.
 *
 * Owns the world container's transform. Responsibilities (GDD §9):
 *   - follow projectiles with a slight lead
 *   - frame the active mech on turn start
 *   - punch in on impact and shake by damage
 *   - free-look drag + scroll zoom between turns
 *   - responsive, letterbox-free fit for any viewport
 *
 * All smoothing is framerate-independent (exponential decay on dt). No allocation in
 * `update` — the hot path only touches numbers.
 */

import type { Container } from 'pixi.js';

export interface CameraBounds {
  width: number;
  height: number;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Cheap deterministic-enough noise for shake. Not used by the sim, so Math.random is fine. */
function shakeNoise(seed: number): number {
  const s = Math.sin(seed * 12.9898) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

export class Camera {
  /** Focus point in world space. */
  x = 0;
  y = 0;
  /** Effective zoom (world px -> screen px). */
  zoom = 1;

  private targetX = 0;
  private targetY = 0;
  private targetZoom = 1;

  /** Extra zoom multiplier used for impact punch-ins; decays back to 1. */
  private punch = 1;
  private punchVel = 0;

  private shakeAmp = 0;
  private shakeTime = 0;
  private shakeSeed = Math.random() * 1000;

  /** Follow stiffness; higher = snappier. Raised while chasing a projectile. */
  private stiffness = 6;

  private viewW = 1;
  private viewH = 1;

  private world: CameraBounds = { width: 2048, height: 1024 };

  /** True while the user is dragging for free-look; suppresses automatic follow. */
  private freeLook = false;
  private dragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragCamX = 0;
  private dragCamY = 0;

  /** Vertical bias: keeps the horizon slightly high so terrain occupies the lower 2/3. */
  private framingBiasY = 0;

  /** Zoom limits, recomputed on resize so a full map fit is always reachable. */
  private minZoom = 0.25;
  private maxZoom = 3;

  constructor(private readonly container: Container) {}

  setWorldBounds(width: number, height: number): void {
    this.world.width = width;
    this.world.height = height;
    this.recomputeZoomLimits();
  }

  resize(width: number, height: number): void {
    this.viewW = Math.max(1, width);
    this.viewH = Math.max(1, height);
    this.recomputeZoomLimits();
    this.targetZoom = clamp(this.targetZoom, this.minZoom, this.maxZoom);
    this.zoom = clamp(this.zoom, this.minZoom, this.maxZoom);
  }

  private recomputeZoomLimits(): void {
    // "Letterbox-free": the smallest zoom that still covers the viewport in at least one
    // axis is our floor, so we never show void around the map when fully zoomed out.
    const fitW = this.viewW / this.world.width;
    const fitH = this.viewH / this.world.height;
    this.minZoom = Math.max(0.18, Math.min(fitW, fitH) * 0.95);
    this.maxZoom = Math.max(this.minZoom * 1.5, 3.2);
  }

  /** Instantly place the camera (used on hard snapshot set). */
  snapTo(x: number, y: number, zoom = this.targetZoom): void {
    this.targetX = x;
    this.targetY = y;
    this.targetZoom = clamp(zoom, this.minZoom, this.maxZoom);
    this.x = x;
    this.y = y;
    this.zoom = this.targetZoom;
    this.clampToWorld(true);
  }

  /** Smoothly move to a point. `urgency` 0..1 raises follow stiffness. */
  moveTo(x: number, y: number, urgency = 0): void {
    if (this.freeLook) return;
    this.targetX = x;
    this.targetY = y;
    this.stiffness = 4.5 + urgency * 9;
  }

  setTargetZoom(z: number): void {
    this.targetZoom = clamp(z, this.minZoom, this.maxZoom);
  }

  get zoomTarget(): number {
    return this.targetZoom;
  }

  /** Frames a rect (world space) with padding, choosing a zoom that shows all of it. */
  frameRect(x0: number, y0: number, x1: number, y1: number, pad = 140, urgency = 0.4): void {
    if (this.freeLook) return;
    const w = Math.max(1, x1 - x0) + pad * 2;
    const h = Math.max(1, y1 - y0) + pad * 2;
    const z = Math.min(this.viewW / w, this.viewH / h);
    this.setTargetZoom(z);
    this.moveTo((x0 + x1) * 0.5, (y0 + y1) * 0.5, urgency);
  }

  /**
   * Impact feedback. Shake only — the zoom punch-in that used to fire on every
   * detonation is gone. Combined with the per-turn reframing it made the view
   * scale change constantly during a round, which read as the screen resolution
   * never settling. Positional shake conveys the hit without touching zoom.
   */
  impact(severity: number): void {
    const s = clamp(severity, 0, 1);
    this.shakeAmp = Math.min(34, this.shakeAmp + 5 + s * 26);
    this.shakeTime = 0;
    this.shakeSeed = Math.random() * 1000;
  }

  /**
   * Zoom and centre so the entire map is visible. This is the resting view: the
   * camera no longer zooms per turn or chases projectiles, so the player keeps a
   * stable, whole-board picture and can always see every mech.
   */
  fitWorld(instant = false): void {
    const z = Math.min(this.viewW / this.world.width, this.viewH / this.world.height);
    const cx = this.world.width / 2;
    const cy = this.world.height / 2;
    if (instant) {
      this.snapTo(cx, cy, z);
      return;
    }
    this.freeLook = false;
    this.setTargetZoom(z);
    this.moveTo(cx, cy, 0.5);
  }

  /** The zoom level at which the whole map fits, for callers deciding on limits. */
  get fitZoom(): number {
    return Math.min(this.viewW / this.world.width, this.viewH / this.world.height);
  }

  /** Continuous low rumble, e.g. while a siege barrage lands. */
  addShake(amount: number): void {
    this.shakeAmp = Math.min(40, this.shakeAmp + amount);
  }

  // -------------------------------------------------------------------------
  // Free look
  // -------------------------------------------------------------------------

  beginDrag(screenX: number, screenY: number): void {
    this.dragging = true;
    this.freeLook = true;
    this.dragStartX = screenX;
    this.dragStartY = screenY;
    this.dragCamX = this.targetX;
    this.dragCamY = this.targetY;
  }

  dragTo(screenX: number, screenY: number): void {
    if (!this.dragging) return;
    this.targetX = this.dragCamX - (screenX - this.dragStartX) / this.zoom;
    this.targetY = this.dragCamY - (screenY - this.dragStartY) / this.zoom;
    this.stiffness = 22;
  }

  endDrag(): void {
    this.dragging = false;
  }

  /** Scroll zoom that keeps the world point under the cursor pinned. */
  zoomAt(screenX: number, screenY: number, delta: number): void {
    const before = this.screenToWorldX(screenX);
    const beforeY = this.screenToWorldY(screenY);
    const next = clamp(this.targetZoom * Math.exp(-delta * 0.0013), this.minZoom, this.maxZoom);
    if (next === this.targetZoom) return;
    this.freeLook = true;
    this.targetZoom = next;
    // Solve for the focus that keeps (before, beforeY) under the cursor at the new zoom.
    this.targetX = before - (screenX - this.viewW * 0.5) / next;
    this.targetY = beforeY - (screenY - this.viewH * 0.5) / next;
    this.stiffness = 18;
  }

  /** Called when gameplay wants control back (turn start, projectile launch). */
  releaseFreeLook(): void {
    this.freeLook = false;
    this.dragging = false;
  }

  get isFreeLook(): boolean {
    return this.freeLook;
  }

  // -------------------------------------------------------------------------
  // Conversion
  // -------------------------------------------------------------------------

  screenToWorldX(sx: number): number {
    return this.x + (sx - this.viewW * 0.5) / this.zoom;
  }

  screenToWorldY(sy: number): number {
    return this.y + (sy - this.viewH * 0.5) / this.zoom + this.framingBiasY;
  }

  worldToScreenX(wx: number): number {
    return (wx - this.x) * this.zoom + this.viewW * 0.5;
  }

  worldToScreenY(wy: number): number {
    return (wy - this.y - this.framingBiasY) * this.zoom + this.viewH * 0.5;
  }

  /** Cheap visibility test used to skip work for off-screen mechs/particles. */
  isVisible(wx: number, wy: number, margin = 120): boolean {
    const sx = this.worldToScreenX(wx);
    const sy = this.worldToScreenY(wy);
    return sx > -margin && sx < this.viewW + margin && sy > -margin && sy < this.viewH + margin;
  }

  // -------------------------------------------------------------------------
  // Update
  // -------------------------------------------------------------------------

  update(dt: number): void {
    const k = 1 - Math.exp(-this.stiffness * dt);
    this.x += (this.targetX - this.x) * k;
    this.y += (this.targetY - this.y) * k;

    const zk = 1 - Math.exp(-7 * dt);
    this.zoom += (this.targetZoom - this.zoom) * zk;

    // Spring the punch back to 1.
    this.punchVel += (1 - this.punch) * 46 * dt;
    this.punchVel *= Math.exp(-9 * dt);
    this.punch += this.punchVel * dt;
    if (this.punch < 0.85) {
      this.punch = 0.85;
      this.punchVel = 0;
    }

    this.shakeTime += dt;
    this.shakeAmp *= Math.exp(-6.5 * dt);
    if (this.shakeAmp < 0.05) this.shakeAmp = 0;

    this.clampToWorld(false);
    this.apply();
  }

  private clampToWorld(instant: boolean): void {
    const z = this.zoom * this.punch;
    const halfW = this.viewW * 0.5 / z;
    const halfH = this.viewH * 0.5 / z;
    const W = this.world.width;
    const H = this.world.height;

    // Allow a generous margin of sky above the map so high arcs stay on screen.
    const skyMargin = Math.max(360, halfH);
    const minX = halfW > W * 0.5 ? W * 0.5 : halfW;
    const maxX = W - minX;
    const minY = -skyMargin + halfH;
    const maxY = Math.max(minY, H - halfH + 60);

    const cx = clamp(this.x, minX, maxX);
    const cy = clamp(this.y, minY, maxY);
    if (instant) {
      this.x = cx;
      this.y = cy;
      this.targetX = clamp(this.targetX, minX, maxX);
      this.targetY = clamp(this.targetY, minY, maxY);
    } else {
      this.x = cx;
      this.y = cy;
    }
  }

  private apply(): void {
    const z = this.zoom * this.punch;
    let ox = 0;
    let oy = 0;
    if (this.shakeAmp > 0) {
      const t = this.shakeTime * 46;
      ox = shakeNoise(this.shakeSeed + t) * this.shakeAmp;
      oy = shakeNoise(this.shakeSeed + 91.7 + t) * this.shakeAmp * 0.72;
    }
    this.container.scale.set(z);
    this.container.position.set(
      Math.round(this.viewW * 0.5 - this.x * z + ox),
      Math.round(this.viewH * 0.5 - (this.y + this.framingBiasY) * z + oy),
    );
  }

  /** Screen-space shake offset, so overlay layers can shake in sync. */
  get shakeStrength(): number {
    return this.shakeAmp;
  }

  get effectiveZoom(): number {
    return this.zoom * this.punch;
  }
}
