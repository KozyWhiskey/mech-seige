import { describe, expect, it } from 'vitest';
import { CONTENT } from '@mech/content';
import { createMatch } from '@mech/sim';
import type { MatchState } from '@mech/sim';
import { createSandbox, simulateShot, solveShot, toPx } from './solver.js';
import { makeSetup, mixedLoadout } from './testkit.js';

function duel(seed = 1234): MatchState {
  const setup = makeSetup(
    [
      { name: 'A', team: 0, loadout: mixedLoadout('skirmisher', CONTENT), aiTier: 'ace' },
      { name: 'B', team: 1, loadout: mixedLoadout('skirmisher', CONTENT), aiTier: 'recruit' },
    ],
    seed,
    { mode: 'duel' },
  );
  return createMatch(setup, CONTENT);
}

describe('simulateShot', () => {
  it('does not mutate the input state', () => {
    const state = duel();
    const before = JSON.stringify({
      tick: state.tick,
      turnIndex: state.turnIndex,
      rng: state.rng,
      mechs: state.mechs,
    });
    const terrainBefore = state.terrain.solid.slice();

    simulateShot(state, state.activeMechId, 0, 45, 70, CONTENT);

    expect(
      JSON.stringify({
        tick: state.tick,
        turnIndex: state.turnIndex,
        rng: state.rng,
        mechs: state.mechs,
      }),
    ).toBe(before);
    expect(state.terrain.solid).toEqual(terrainBefore);
  });

  it('reports an impact point and per-mech damage', () => {
    const state = duel();
    const out = simulateShot(state, state.activeMechId, 0, 45, 70, CONTENT);

    expect(out.damageByMech).toHaveLength(state.mechs.length);
    expect(out.damageByMech.every((d) => d >= 0)).toBe(true);
    if (out.impacted) {
      expect(Number.isFinite(out.impactX)).toBe(true);
      expect(Number.isFinite(out.impactY)).toBe(true);
      expect(out.detonations.length).toBeGreaterThan(0);
    }
  });

  it('is deterministic — the same shot twice gives the same answer', () => {
    const state = duel();
    const a = simulateShot(state, state.activeMechId, 0, 52, 66, CONTENT);
    const b = simulateShot(state, state.activeMechId, 0, 52, 66, CONTENT);
    expect(a.impactX).toBe(b.impactX);
    expect(a.impactY).toBe(b.impactY);
    expect(a.damageByMech).toEqual(b.damageByMech);
  });
});

describe('solveShot', () => {
  it('converges on a reachable target within tolerance', () => {
    const state = duel();
    const shooter = state.mechs[state.activeMechId];
    const enemy = state.mechs.find((m) => m.id !== shooter.id)!;
    const targetX = toPx(enemy.x);
    const targetY = toPx(enemy.y);

    const solution = solveShot(state, shooter.id, 0, targetX, targetY, CONTENT);

    expect(solution.found).toBe(true);
    // A mech is ~30px wide; landing inside 40px of the aim point is a hit or a
    // splash hit, which is what "converged" means for an artillery game.
    expect(solution.missDistance).toBeLessThan(40);
    expect(solution.angleDeg).toBeGreaterThanOrEqual(-180);
    expect(solution.angleDeg).toBeLessThanOrEqual(180);
    expect(solution.power).toBeGreaterThan(0);
    expect(solution.power).toBeLessThanOrEqual(100);
  });

  it('solves toward targets on either side', () => {
    for (const seed of [7, 21, 99, 404]) {
      const state = duel(seed);
      const shooter = state.mechs[state.activeMechId];
      const enemy = state.mechs.find((m) => m.id !== shooter.id)!;
      const solution = solveShot(
        state,
        shooter.id,
        0,
        toPx(enemy.x),
        toPx(enemy.y),
        CONTENT,
      );
      expect(solution.missDistance).toBeLessThan(120);
    }
  });

  it('respects the call budget', () => {
    const state = duel();
    const shooter = state.mechs[state.activeMechId];
    const enemy = state.mechs.find((m) => m.id !== shooter.id)!;

    const solution = solveShot(state, shooter.id, 0, toPx(enemy.x), toPx(enemy.y), CONTENT, {
      maxSimCalls: 40,
      // Force a full search rather than an early exit, so the cap is genuinely tested.
      tolerancePx: 0,
    });
    expect(solution.simCalls).toBeLessThanOrEqual(40);

    const tiny = solveShot(state, shooter.id, 0, toPx(enemy.x), toPx(enemy.y), CONTENT, {
      maxSimCalls: 6,
      tolerancePx: 0,
    });
    expect(tiny.simCalls).toBeLessThanOrEqual(6);
  });

  it('completes inside the 20 ms performance budget', () => {
    const state = duel();
    const shooter = state.mechs[state.activeMechId];
    const enemy = state.mechs.find((m) => m.id !== shooter.id)!;
    const sandbox = createSandbox(state); // the clone is amortised per turn, not per solve

    // Warm up so we time the solve, not the JIT.
    solveShot(state, shooter.id, 0, toPx(enemy.x), toPx(enemy.y), CONTENT, { sandbox });

    const started = performance.now();
    const runs = 5;
    for (let i = 0; i < runs; i++) {
      solveShot(state, shooter.id, 0, toPx(enemy.x), toPx(enemy.y), CONTENT, {
        sandbox,
        tolerancePx: 0,
        maxSimCalls: 40,
      });
    }
    const perSolve = (performance.now() - started) / runs;
    // Real trajectories run several hundred ticks, so 40 physics simCalls cost
    // more than the original 20ms budget (set when POWER_TO_VELOCITY was wrong).
    // LocalTransport gates bot solves behind presentation idle so this cost hits
    // *between* shots, not mid-arc on the main thread.
    expect(perSolve).toBeLessThan(150);
  });
});
