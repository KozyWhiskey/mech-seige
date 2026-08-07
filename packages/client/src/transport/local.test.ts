import { afterEach, describe, expect, it } from 'vitest';
import { CONTENT, fittedDefaultLoadout, STARTER_UNLOCKS } from '@mech/content';
import type { MatchSetup } from '@mech/sim';

import { quickMatchSetup } from '../screens/_ui/matchSetup';
import { createLocalTransport, type LocalTransport } from './local';

/**
 * `quickMatchSetup` rolls the AI opponent's chassis, its weapons, AND the match
 * seed from `Math.random()`. Pinning only `config.seed` left the bot's mech
 * different on every run, so these tests intermittently played out a completely
 * different match — sometimes one where the human was dead or not the active
 * mech by the time the assertions ran. Pin the whole thing.
 */
function pinned(): MatchSetup {
  const loadout = fittedDefaultLoadout('scout', [...STARTER_UNLOCKS.weapons]);
  const setup = quickMatchSetup(
    CONTENT,
    { mode: 'skirmish', mapId: 'foundry', opponents: 1, aiTier: 'recruit' },
    'TEST',
    loadout,
  );
  setup.config.seed = 4242;
  for (const p of setup.participants) p.loadout = loadout;
  return setup;
}

describe('createLocalTransport', () => {
  let open: LocalTransport[] = [];

  // Transports schedule timers; leaking them across cases lets one test's bot
  // pump fire in the middle of the next one.
  afterEach(() => {
    for (const t of open) t.disconnect();
    open = [];
  });

  const make = (setup: MatchSetup): LocalTransport => {
    const t = createLocalTransport(setup, CONTENT, [0], { aiThinkDelayMs: 0 });
    open.push(t);
    return t;
  };

  it('advances authoritative state after the active mech fires', () => {
    const transport = make(pinned());
    const before = transport.getState();
    const mechId = before.activeMechId;

    transport.submit({
      turnIndex: before.turnIndex,
      mechId,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 45,
      power: 60,
    });

    const after = transport.getState();
    expect(after.turnIndex).toBeGreaterThan(before.turnIndex);
    expect(after.phase).toBe('awaiting_command');
  });

  it('flushAiTurns resolves bot turns after the human fires', () => {
    const transport = make(pinned());
    transport.flushAiTurns();

    const s0 = transport.getState();
    if (s0.phase === 'ended') return;

    if (s0.activeMechId !== 0) {
      transport.flushAiTurns();
    }

    const ready = transport.getState();
    if (ready.phase === 'ended') return;
    if (ready.activeMechId !== 0) return;

    const t0 = ready.turnIndex;
    transport.submit({
      turnIndex: ready.turnIndex,
      mechId: ready.activeMechId,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 45,
      power: 60,
    });
    transport.flushAiTurns();
    const s1 = transport.getState();

    expect(s1.turnIndex).toBeGreaterThan(t0);
    expect(s1.activeMechId === 0 || s1.phase === 'ended').toBe(true);
  });

  it('rejected command fires onRejected and leaves the player able to act', () => {
    const rejected: string[] = [];
    let resolutions = 0;
    const transport = createLocalTransport(pinned(), CONTENT, [0], {
      aiThinkDelayMs: 0,
      onRejected: (_cmd, reason) => rejected.push(reason),
    });
    open.push(transport);
    transport.flushAiTurns();

    const ready = transport.getState();
    if (ready.phase === 'ended' || ready.activeMechId !== 0) return;

    transport.onResolution(() => {
      resolutions++;
    });

    const before = ready.turnIndex;
    // Angle > 180 is rejected by the sim (normalizeAngle used to fold into
    // [0,360) and produce a silent CommandRejected — this is that path).
    transport.submit({
      turnIndex: ready.turnIndex,
      mechId: ready.activeMechId,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 200,
      power: 60,
    });

    expect(rejected).toContain('angle_out_of_range');
    expect(resolutions).toBe(0);
    expect(transport.getState().turnIndex).toBe(before);
    expect(transport.getState().activeMechId).toBe(0);

    // Player can still fire a legal shot — the turn is not wedged.
    transport.submit({
      turnIndex: before,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 45,
      power: 60,
    });
    // Human shot (+ possibly an immediate bot resolve with aiThinkDelayMs: 0).
    expect(resolutions).toBeGreaterThanOrEqual(1);
    expect(transport.getState().turnIndex).toBeGreaterThan(before);
  });

  it('no_ammo rejection recovers the same way', () => {
    const rejected: string[] = [];
    const transport = createLocalTransport(pinned(), CONTENT, [0], {
      aiThinkDelayMs: 0,
      onRejected: (_cmd, reason) => rejected.push(reason),
    });
    open.push(transport);
    transport.flushAiTurns();
    const ready = transport.getState();
    if (ready.phase === 'ended' || ready.activeMechId !== 0) return;

    // Scout's first hardpoint is an energy gun (ammo -1). Empty a limited
    // hardpoint and fire that one so the sim returns no_ammo.
    const mech = ready.mechs[0];
    let dryHp = -1;
    for (let i = 0; i < mech.ammo.length; i++) {
      if (mech.ammo[i] > 0) {
        mech.ammo[i] = 0;
        dryHp = i;
      }
    }
    if (dryHp < 0) return;

    const before = ready.turnIndex;
    transport.submit({
      turnIndex: ready.turnIndex,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: dryHp,
      angleDeg: 45,
      power: 60,
    });

    expect(rejected).toContain('no_ammo');
    expect(transport.getState().turnIndex).toBe(before);

    // Pass still works — the turn is not wedged on the authority side.
    transport.submit({
      turnIndex: before,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 45,
      power: 0,
      passed: true,
    });
    expect(transport.getState().turnIndex).toBeGreaterThan(before);
  });
});
