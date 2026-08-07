/**
 * Keyboard aim input: held angle/power keys ramp continuously, a dedicated fire
 * key fires immediately with whatever is currently dialled in. Fully inert while
 * `setEnabled(false)` (i.e. `MatchRenderer.setLocalControl(null)` — spectating,
 * or simply not your turn).
 *
 * **The mouse deliberately does not aim or fire.** Aiming used to be a drag on
 * the canvas that fired on release, which meant any stray click on the
 * battlefield launched a real shot — trivially easy to do by accident and
 * impossible to undo. The mouse is now purely for inspecting things (clicking a
 * mech to read its status); `MatchRenderer` owns that hit-test.
 *
 * This is also the ONLY place aim/fire keys are read. It used to compete with a
 * second, independent keydown listener in `MatchScreen.tsx` bound through the
 * same rebindable keymap, so one keypress could fire twice with two different
 * aim values. That listener is gone; this class reads the player's keymap via
 * `setBinds`.
 *
 * Input only — trajectory maths and drawing live in `index.ts` and
 * `trajectory.ts`, which need the match's gravity/wind and the selected weapon.
 */

const KEY_ANGLE_RATE = 48; // deg/sec while an angle key is held
/** Power/sec while a power key is held — ~3.5s for the full 0-100 sweep. */
const KEY_POWER_RATE = 28;

export interface AimBinds {
  angleUp: string;
  angleDown: string;
  powerUp: string;
  powerDown: string;
  fire: string;
}

/** Mirrors `DEFAULT_BINDS` in the store: up/down = power, left/right = angle. */
export const DEFAULT_AIM_BINDS: AimBinds = {
  powerUp: 'ArrowUp',
  powerDown: 'ArrowDown',
  angleUp: 'ArrowLeft',
  angleDown: 'ArrowRight',
  fire: 'Space',
};

export interface AimCallbacks {
  onAimChange?: (angleDeg: number, power: number) => void;
  onFire?: (angleDeg: number, power: number) => void;
  /** Called on the first interaction — the right moment to resume WebAudio. */
  onInteract?: () => void;
}

export interface AimShot {
  angleDeg: number;
  power: number;
}

export class AimController {
  angleDeg = 45;
  /** Matches store EMPTY_AIM so Space works before the first HUD push. */
  power = 60;
  /** The previous shot, kept as the faint "ghost" bracket until the next one. */
  ghost: AimShot | null = null;

  private enabled = false;
  private binds: AimBinds = { ...DEFAULT_AIM_BINDS };
  private keys = new Set<string>();

  constructor(
    private readonly callbacks: AimCallbacks,
    binds?: Partial<AimBinds>,
  ) {
    if (binds) this.binds = { ...this.binds, ...binds };
    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
  }

  attach(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  detach(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.keys.clear();
  }

  /** Live-updates which keys drive aim/fire, e.g. after rebinding in Settings. */
  setBinds(binds: Partial<AimBinds>): void {
    this.binds = { ...this.binds, ...binds };
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled && !enabled) this.keys.clear();
    this.enabled = enabled;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** Pushed by the HUD (or the store on turn start) so the guide reflects it. */
  setPreview(angleDeg: number, power: number): void {
    this.angleDeg = normalizeAngle(angleDeg);
    this.power = clampPower(power);
  }

  /**
   * Records the shot to bracket against. Set by the store on every fire, so the
   * HUD button and the keyboard path both leave a ghost — firing via the button
   * used to leave none, because only this class set it.
   */
  setGhost(angleDeg: number, power: number): void {
    this.ghost = { angleDeg: normalizeAngle(angleDeg), power: clampPower(power) };
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!this.enabled) return;
    // Ignore typing in text fields so aim keys never fire mid-rename.
    const target = e.target as HTMLElement | null;
    if (target && isTextEntry(target)) return;

    const isAimKey =
      e.code === this.binds.angleUp ||
      e.code === this.binds.angleDown ||
      e.code === this.binds.powerUp ||
      e.code === this.binds.powerDown ||
      e.code === this.binds.fire;
    if (!isAimKey) return;

    e.preventDefault();
    this.callbacks.onInteract?.();

    if (e.code === this.binds.fire) {
      // Edge-triggered: an OS key-repeat must never re-fire.
      if (!e.repeat) this.fire();
      return;
    }
    this.keys.add(e.code);
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  /** Keyboard-driven ramping. Call once per frame. */
  update(dt: number): void {
    if (!this.enabled) return;

    let changed = false;
    if (this.keys.has(this.binds.angleUp)) {
      this.angleDeg = normalizeAngle(this.angleDeg + KEY_ANGLE_RATE * dt);
      changed = true;
    }
    if (this.keys.has(this.binds.angleDown)) {
      this.angleDeg = normalizeAngle(this.angleDeg - KEY_ANGLE_RATE * dt);
      changed = true;
    }
    if (this.keys.has(this.binds.powerUp)) {
      this.power = clampPower(this.power + KEY_POWER_RATE * dt);
      changed = true;
    }
    if (this.keys.has(this.binds.powerDown)) {
      this.power = clampPower(this.power - KEY_POWER_RATE * dt);
      changed = true;
    }

    if (changed) this.callbacks.onAimChange?.(this.angleDeg, this.power);
  }

  private fire(): void {
    if (this.power <= 0.5) return;
    // Power is deliberately NOT reset here: zeroing it made the trajectory
    // preview vanish the instant you fired, and left this class's power
    // disagreeing with the store's — which is the value actually submitted.
    this.callbacks.onFire?.(this.angleDeg, this.power);
  }

  destroy(): void {
    this.detach();
  }
}

/**
 * Fold an angle into the sim's command range, `[-180, 180]`.
 *
 * This used to normalize into `[0, 360)`, which the sim rejects above 180
 * (`match/index.ts`, `angle_out_of_range`). Holding aim-down past 0° produced
 * e.g. 359.2: the guide arc drew perfectly, Fire submitted it, and `resolveTurn`
 * returned `CommandRejected` — as a value, not a throw, so nothing logged it and
 * the turn was not consumed. Half the aim circle was a dead key.
 */
export function normalizeAngle(a: number): number {
  let x = a % 360;
  if (x < 0) x += 360;
  return x > 180 ? x - 360 : x;
}

function clampPower(p: number): number {
  return Math.max(0, Math.min(100, p));
}

function isTextEntry(el: HTMLElement): boolean {
  const tag = el.tagName;
  return (
    tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
  );
}
