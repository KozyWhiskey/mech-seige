/**
 * Integration check against the real @mech/content bundle (12 weapons, 4
 * chassis, 8 maps) rather than sim's own inline fixtures. This is a devDependency
 * only — sim's production code and its unit tests never import @mech/content.
 */
import { describe, it, expect } from 'vitest';
import { CONTENT, DEFAULT_LOADOUTS, listMaps } from '@mech/content';
import { createMatch, resolveTurn, hashState } from '@mech/sim';
import type { MatchSetup, TurnCommand } from '@mech/sim';

function setupOn(mapId: string): MatchSetup {
  return {
    config: {
      mode: 'skirmish',
      mapId,
      seed: 777,
      turnTimeTicks: 60 * 20,
      delayEnabled: false,
      siegeEventInterval: 0,
      friendlyFire: true,
    },
    participants: [
      { name: 'A', team: 0, loadout: DEFAULT_LOADOUTS['skirmisher']!, aiTier: null },
      { name: 'B', team: 1, loadout: DEFAULT_LOADOUTS['bulwark']!, aiTier: null },
    ],
  };
}

describe('integration: sim x real content', () => {
  it('creates a valid match on every map', () => {
    for (const map of listMaps()) {
      const state = createMatch(setupOn(map.id), CONTENT);
      expect(state.mechs.length).toBe(2);
      expect(state.terrain.width).toBe(map.width);
      expect(state.terrain.height).toBe(map.height);
      for (const m of state.mechs) {
        expect(m.alive).toBe(true);
        // Spawned mechs must be grounded on real terrain, not embedded or floating.
        expect(m.y).toBeGreaterThan(0);
      }
    }
  });

  it('every default loadout weapon fires without throwing, on the reference map', () => {
    const mapId = listMaps()[0]!.id;
    for (const [chassisId, loadout] of Object.entries(DEFAULT_LOADOUTS)) {
      const setup: MatchSetup = {
        config: { mode: 'skirmish', mapId, seed: 42, turnTimeTicks: 1200, delayEnabled: false, siegeEventInterval: 0, friendlyFire: true },
        participants: [
          { name: chassisId, team: 0, loadout, aiTier: null },
          { name: 'target', team: 1, loadout: DEFAULT_LOADOUTS['skirmisher']!, aiTier: null },
        ],
      };
      let state = createMatch(setup, CONTENT);
      for (let hp = 0; hp < loadout.hardpoints.length; hp++) {
        if (loadout.hardpoints[hp] === null) continue;
        if (state.activeMechId !== 0) break;
        const cmd: TurnCommand = {
          turnIndex: state.turnIndex,
          mechId: 0,
          moves: [],
          jump: false,
          hardpointIndex: hp,
          angleDeg: 45,
          power: 50,
          passed: false,
        };
        expect(() => {
          const res = resolveTurn(state, cmd, CONTENT);
          state = res.state;
        }).not.toThrow();
      }
    }
  });

  it('is deterministic against real content across independent runs', () => {
    function run(mapId: string): number {
      let state = createMatch(setupOn(mapId), CONTENT);
      for (let i = 0; i < 15 && state.phase !== 'ended'; i++) {
        const shooter = state.mechs[state.activeMechId]!;
        const loadout = shooter.loadout.hardpoints;
        const hp = loadout.findIndex((w) => w !== null);
        const cmd: TurnCommand = {
          turnIndex: state.turnIndex,
          mechId: state.activeMechId,
          moves: [],
          jump: false,
          hardpointIndex: hp < 0 ? 0 : hp,
          angleDeg: 50,
          power: 60,
          passed: hp < 0,
        };
        state = resolveTurn(state, cmd, CONTENT).state;
      }
      return hashState(state);
    }
    for (const map of listMaps()) {
      expect(run(map.id)).toBe(run(map.id));
    }
  });
});
