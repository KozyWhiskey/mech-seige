import { describe, expect, it } from 'vitest';
import { createFlightPacer } from './flightPacer';

const DT = 1 / 60;

/** Bills one sim tick's worth of ProjectileMoved events and returns the total time charged. */
function billTick(pacer: ReturnType<typeof createFlightPacer>, ids: number[]): number {
  return ids.reduce((total, id) => total + pacer.charge(id, DT), 0);
}

describe('flight pacer', () => {
  it('bills a single projectile one tick per tick', () => {
    const pacer = createFlightPacer();
    for (let i = 0; i < 5; i++) {
      expect(billTick(pacer, [0])).toBeCloseTo(DT);
    }
  });

  it('bills a 4-projectile volley the same as a single shot', () => {
    const pacer = createFlightPacer();
    // The regression guard: this used to charge 4 * DT per tick, so an SRM-4
    // played at quarter speed.
    for (let i = 0; i < 5; i++) {
      expect(billTick(pacer, [0, 1, 2, 3])).toBeCloseTo(DT);
    }
  });

  it('bills an 8-projectile volley the same as a single shot', () => {
    const pacer = createFlightPacer();
    const ids = [0, 1, 2, 3, 4, 5, 6, 7];
    for (let i = 0; i < 5; i++) {
      expect(billTick(pacer, ids)).toBeCloseTo(DT);
    }
  });

  it('keeps the clock moving when the lead projectile detonates mid-volley', () => {
    const pacer = createFlightPacer();
    expect(billTick(pacer, [0, 1, 2])).toBeCloseTo(DT);

    // Projectile 0 hits something. Detonation emits no ProjectileExpired, so the
    // pacer only learns it is gone by never seeing its id again.
    expect(billTick(pacer, [1, 2])).toBeCloseTo(DT);
    expect(billTick(pacer, [1, 2])).toBeCloseTo(DT);

    // Down to one survivor.
    expect(billTick(pacer, [2])).toBeCloseTo(DT);
    expect(billTick(pacer, [2])).toBeCloseTo(DT);
  });

  it('handles projectiles that spawn late (staggered sub-munitions)', () => {
    const pacer = createFlightPacer();
    expect(billTick(pacer, [0])).toBeCloseTo(DT);
    expect(billTick(pacer, [0, 1])).toBeCloseTo(DT);
    expect(billTick(pacer, [0, 1, 2])).toBeCloseTo(DT);
    expect(billTick(pacer, [0, 1, 2])).toBeCloseTo(DT);
  });

  it('totals real time across a whole flight', () => {
    const pacer = createFlightPacer();
    const TICKS = 180; // 3 seconds of flight
    let total = 0;
    for (let i = 0; i < TICKS; i++) total += billTick(pacer, [0, 1, 2, 3]);
    expect(total).toBeCloseTo(TICKS * DT, 5);
    expect(total).toBeCloseTo(3, 5);
  });

  it('reset() starts a fresh group', () => {
    const pacer = createFlightPacer();
    billTick(pacer, [0, 1]);
    pacer.reset();
    // First event after a reset must bill, not be mistaken for a continuation.
    expect(pacer.charge(1, DT)).toBeCloseTo(DT);
  });
});
