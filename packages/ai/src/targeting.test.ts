import { describe, expect, it } from 'vitest';
import { CONTENT } from '@mech/content';
import { createMatch } from '@mech/sim';
import type { MatchState } from '@mech/sim';
import { preferredSection, scoreTargets } from './targeting.js';
import { makeSetup, mixedLoadout } from './testkit.js';

function ffa(): MatchState {
  const setup = makeSetup(
    [
      { name: 'Me', team: 0, loadout: mixedLoadout('skirmisher', CONTENT), aiTier: 'ace' },
      { name: 'Healthy', team: 1, loadout: mixedLoadout('bulwark', CONTENT), aiTier: 'regular' },
      { name: 'Wounded', team: 2, loadout: mixedLoadout('bulwark', CONTENT), aiTier: 'regular' },
    ],
    99,
  );
  return createMatch(setup, CONTENT);
}

describe('scoreTargets', () => {
  it('prefers finishing a nearly-dead mech', () => {
    const state = ffa();
    const me = state.mechs[0];
    const wounded = state.mechs[2];
    wounded.sections.torso.hp = Math.max(1, Math.round(wounded.sections.torso.maxHp * 0.08));

    const scores = scoreTargets(state, me.id, CONTENT, 'ace');
    expect(scores.length).toBe(2);
    expect(scores[0].mechId).toBe(wounded.id);
  });

  it('never scores the shooter or a dead mech', () => {
    const state = ffa();
    state.mechs[1].alive = false;
    const scores = scoreTargets(state, 0, CONTENT, 'veteran');
    expect(scores.some((s) => s.mechId === 0)).toBe(false);
    expect(scores.some((s) => s.mechId === 1)).toBe(false);
  });

  it('is deterministically ordered', () => {
    const state = ffa();
    const a = scoreTargets(state, 0, CONTENT, 'ace').map((s) => s.mechId);
    const b = scoreTargets(state, 0, CONTENT, 'ace').map((s) => s.mechId);
    expect(a).toEqual(b);
  });
});

describe('preferredSection', () => {
  it('is torso-only below veteran — component targeting is a skill tier', () => {
    const state = ffa();
    const scout = state.mechs[1];
    scout.chassisId = 'scout';
    scout.loadout = { chassisId: 'scout', hardpoints: ['autocannon', 'pulse_laser', 'mortar'] };
    expect(preferredSection(scout, CONTENT, 'recruit')).toBe('torso');
    expect(preferredSection(scout, CONTENT, 'regular')).toBe('torso');
  });

  it('aims at the legs of a high-mobility chassis', () => {
    const state = ffa();
    const scout = state.mechs[1];
    scout.chassisId = 'scout';
    scout.loadout = { chassisId: 'scout', hardpoints: ['autocannon', 'pulse_laser', null] };
    expect(preferredSection(scout, CONTENT, 'veteran')).toBe('legs');
  });

  it('aims at the arms of a heavily-armed, slow chassis', () => {
    const state = ffa();
    const siege = state.mechs[1];
    siege.chassisId = 'siege';
    siege.loadout = {
      chassisId: 'siege',
      hardpoints: ['mortar', 'siege_cannon', 'siege_cannon'],
    };
    expect(preferredSection(siege, CONTENT, 'ace')).toBe('arms');
  });

  it('always goes for the core once the target is nearly dead', () => {
    const state = ffa();
    const scout = state.mechs[1];
    scout.chassisId = 'scout';
    scout.loadout = { chassisId: 'scout', hardpoints: ['autocannon', 'pulse_laser', null] };
    scout.sections.torso.hp = Math.round(scout.sections.torso.maxHp * 0.1);
    expect(preferredSection(scout, CONTENT, 'ace')).toBe('torso');
  });
});
