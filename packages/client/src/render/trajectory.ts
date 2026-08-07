/**
 * Predicts a projectile's flight path for the on-screen aim guide.
 *
 * Deliberately mirrors `stepProjectiles` in `@mech/sim` tick for tick, in the
 * same order (gravity, wind, drag, advance). The guide previously used an
 * invented model — a hardcoded `speed = 70 + power * 4.6`, an arbitrary
 * timestep, and no knowledge of the weapon's `velocityScale` or
 * `dragCoefficient` at all — so every weapon drew the same curve and none of
 * them matched where the shell actually landed. An aim guide that lies is worse
 * than no aim guide, so this is covered by a test that fires the real sim and
 * compares the predicted path against the emitted projectile positions.
 *
 * Floats here vs fixed-point in the sim: divergence over a full flight is well
 * under a pixel per tick, which is invisible at render scale. The sim stays the
 * authority — this only has to be visually honest.
 */

export interface TrajectoryParams {
  angleDeg: number;
  /** Player power, 0-100. */
  power: number;
  velocityScale: number;
  dragCoefficient: number;
  windCoefficient: number;
  /** Map gravity in px/tick², already converted out of fixed-point. */
  gravity: number;
  /** Wind strength 0-10, already converted out of fixed-point. */
  windStrength: number;
  windDirection: 1 | -1;
  /** `POWER_TO_VELOCITY` from the sim. */
  powerToVelocity: number;
  /** `WIND_ACCEL_SCALE` from the sim. */
  windAccelScale: number;
  /**
   * Firing mech is in Siege deploy stance, which is immune to wind (GDD 5.1,
   * `windAccelFor` in the sim). Omitting this made the guide lie by up to 681px
   * on a windy map — for the one chassis whose entire identity is the precise
   * deployed shot.
   */
  deployed?: boolean;
}

export interface TrajectoryPoint {
  x: number;
  y: number;
  /** 1-based sim tick this point corresponds to. */
  tick: number;
}

/**
 * Yields one point per sim tick, starting from the muzzle. Lazy so the caller
 * can stop the moment the path meets terrain without simulating the rest.
 */
export function* trajectory(
  params: TrajectoryParams,
  originX: number,
  originY: number,
  maxTicks: number,
): Generator<TrajectoryPoint> {
  const rad = (params.angleDeg * Math.PI) / 180;
  const speed = params.power * params.powerToVelocity * params.velocityScale;

  let vx = Math.cos(rad) * speed;
  // Screen space has +y downward, so an upward shot starts with negative vy.
  let vy = -Math.sin(rad) * speed;
  let x = originX;
  let y = originY;

  const windAccel = params.deployed
    ? 0
    : params.windStrength * params.windDirection * params.windAccelScale * params.windCoefficient;
  const drag = params.dragCoefficient;

  for (let tick = 1; tick <= maxTicks; tick++) {
    vy += params.gravity;
    if (windAccel !== 0) vx += windAccel;
    if (drag > 0) {
      vx -= vx * drag;
      vy -= vy * drag;
    }
    x += vx;
    y += vy;
    yield { x, y, tick };
  }
}
