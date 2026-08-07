/**
 * Paces projectile flight playback at real time regardless of projectile count.
 *
 * The sim emits one `ProjectileMoved` per *live projectile* per simulation tick.
 * Billing each of those a full tick made multi-projectile weapons animate in slow
 * motion — an SRM-4 volley at quarter speed, an LRM-8 at an eighth — because four
 * or eight simultaneous events were charged as four or eight sequential ticks.
 *
 * Events for one tick arrive as a contiguous run of distinct ids, so seeing an id
 * twice marks the start of the next tick. Only the first event of each group
 * advances the clock; the rest are simultaneous and cost nothing.
 *
 * Deliberately keyed off repeats rather than a projectile count: a projectile that
 * detonates mid-volley emits no `ProjectileExpired` (the sim only sends that for
 * age/out-of-bounds expiry), so any bookkeeping that assumed the live set shrinks
 * on its own would stall the clock the moment the lead projectile hit something.
 */
export interface FlightPacer {
  /** Time a `ProjectileMoved` for `id` should bill, in seconds. */
  charge(id: number, tickDt: number): number;
  reset(): void;
}

export function createFlightPacer(): FlightPacer {
  const seenThisTick = new Set<number>();
  return {
    charge(id: number, tickDt: number): number {
      if (seenThisTick.has(id)) seenThisTick.clear();
      seenThisTick.add(id);
      return seenThisTick.size === 1 ? tickDt : 0;
    },
    reset(): void {
      seenThisTick.clear();
    },
  };
}
