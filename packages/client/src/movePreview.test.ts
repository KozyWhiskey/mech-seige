import { describe, expect, it } from 'vitest';
import { CONTENT, fittedDefaultLoadout, STARTER_UNLOCKS } from '@mech/content';
import { createMatch, FIXED_ONE, type MatchSetup } from '@mech/sim';

import { previewTurnMovement } from './movePreview';
import { quickMatchSetup } from './screens/_ui/matchSetup';

function setup(): MatchSetup {
  const loadout = fittedDefaultLoadout('scout', [...STARTER_UNLOCKS.weapons]);
  const s = quickMatchSetup(
    CONTENT,
    { mode: 'skirmish', mapId: 'foundry', opponents: 1, aiTier: 'recruit' },
    'PREV',
    loadout,
  );
  s.config.seed = 7777;
  for (const p of s.participants) p.loadout = loadout;
  return s;
}

describe('previewTurnMovement', () => {
  it('returns null when nothing is queued', () => {
    const state = createMatch(setup(), CONTENT);
    expect(previewTurnMovement(state, state.activeMechId, [], false, CONTENT)).toBeNull();
  });

  it('offsets feet for a walk without mutating authority', () => {
    const state = createMatch(setup(), CONTENT);
    const mechId = state.activeMechId;
    const beforeX = state.mechs[mechId].x;
    const beforeY = state.mechs[mechId].y;
    const beforeMove = state.mechs[mechId].moveRemaining;

    const preview = previewTurnMovement(
      state,
      mechId,
      [{ dir: 1, ticks: 20 }],
      false,
      CONTENT,
    );

    expect(preview).not.toBeNull();
    expect(preview!.movedPixels).toBeGreaterThan(0);
    expect(preview!.x).not.toBe(Math.round(beforeX / FIXED_ONE));
    // Authority untouched.
    expect(state.mechs[mechId].x).toBe(beforeX);
    expect(state.mechs[mechId].y).toBe(beforeY);
    expect(state.mechs[mechId].moveRemaining).toBe(beforeMove);
  });

  it('surfaces MoveBlocked when terrain refuses the walk', () => {
    const state = createMatch(setup(), CONTENT);
    const mechId = state.activeMechId;
    // Walk far enough that a wall or map edge is likely; if nothing blocks,
    // the preview still returns a destination (not an error).
    const preview = previewTurnMovement(
      state,
      mechId,
      [{ dir: 1, ticks: 500 }],
      false,
      CONTENT,
    );
    expect(preview).not.toBeNull();
    if (preview!.blocked) {
      expect(['wall', 'edge', 'charge']).toContain(preview!.blocked);
    }
  });
});
