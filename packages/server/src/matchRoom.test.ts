/**
 * MatchRoom is exercised against a stand-in sim injected through simBridge, so
 * these tests assert the *authority* behaviour (validation, deadlines, AI
 * takeover, replay persistence, rewards) rather than any ballistics.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ContentBundle,
  MatchSetup,
  MatchState,
  MechId,
  SimEvent,
  TurnCommand,
} from '@mech/sim';
import type { ServerMessage } from '@mech/protocol';
import { __setBridge } from './simBridge.js';
import { MatchRegistry, MatchRoom, type MatchConnection } from './matchRoom.js';
import { Store, setStore } from './db.js';

// ---------------------------------------------------------------------------
// Stand-in sim
// ---------------------------------------------------------------------------

const CONTENT = { chassis: {}, weapons: {}, maps: {} } as unknown as ContentBundle;

let endAfterTurn = Number.POSITIVE_INFINITY;
const resolvedCommands: TurnCommand[] = [];

function makeMech(id: MechId, team: number) {
  return {
    id,
    team,
    name: `M${id}`,
    aiTier: null,
    chassisId: 'skirmisher',
    loadout: { chassisId: 'skirmisher', hardpoints: ['mortar', 'pulse_laser', 'autocannon'] },
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    facing: 1,
    grounded: true,
    sections: {
      legs: { hp: 40, maxHp: 40, destroyed: false },
      torso: { hp: 100, maxHp: 100, destroyed: false },
      arms: { hp: 35, maxHp: 35, destroyed: false },
    },
    alive: true,
    heat: 0,
    shutdown: false,
    shutdownTurns: 0,
    moveRemaining: 60,
    ammo: [8, -1],
    deployed: false,
    shield: 0,
    stats: {
      damageDealt: 0,
      damageTaken: 0,
      kills: 0,
      shotsFired: 0,
      directHits: 0,
      overloads: 0,
    },
  };
}

function baseState(setup: MatchSetup): MatchState {
  return {
    tick: 0,
    rng: { a: 1, b: 2, c: 3, d: 4 },
    phase: 'awaiting_command',
    config: setup.config,
    activeMechId: 0,
    deadlineTick: setup.config.turnTimeTicks,
    turnIndex: 0,
    round: 1,
    queue: [],
    wind: { strength: 0, direction: 1 },
    gravity: 0,
    terrain: {
      width: 4,
      height: 4,
      solid: new Uint8Array(16),
      columnHeight: new Int32Array(4).fill(4),
    },
    mechs: setup.participants.map((p, i) => ({ ...makeMech(i, p.team), name: p.name, aiTier: p.aiTier })),
    projectiles: [],
    nextProjectileId: 0,
    result: null,
  } as unknown as MatchState;
}

const fakeSim = {
  createMatch: (setup: MatchSetup) => baseState(setup),
  hashState: (s: MatchState) => (s.turnIndex * 2654435761) | 0,
  resolveTurn: (state: MatchState, command: TurnCommand): { state: MatchState; events: SimEvent[] } => {
    resolvedCommands.push(command);
    const next = structuredClone({ ...state, terrain: undefined }) as unknown as MatchState;
    next.terrain = state.terrain;
    const events: SimEvent[] = [];

    if (!command.passed) {
      const victim = (command.mechId + 1) % next.mechs.length;
      next.mechs[command.mechId].stats.shotsFired++;
      next.mechs[command.mechId].stats.damageDealt += 25;
      next.mechs[command.mechId].stats.directHits++;
      next.mechs[victim].stats.damageTaken += 25;
      events.push({
        t: 'DamageDealt',
        mechId: victim,
        section: 'torso',
        amount: 25,
        wasDirect: true,
        sourceId: command.mechId,
      });
    }

    next.turnIndex = state.turnIndex + 1;
    next.tick = state.tick + 60;
    next.activeMechId = next.turnIndex % next.mechs.length;
    next.deadlineTick = next.tick + state.config.turnTimeTicks;

    if (next.turnIndex >= endAfterTurn) {
      next.phase = 'ended';
      next.result = {
        winningTeam: 0,
        winnerIds: [0],
        endedOnTick: next.tick,
        reason: 'elimination',
      };
      events.push({ t: 'MatchEnded', result: next.result });
    }
    return { state: next, events };
  },
};

const botCommand = vi.fn(
  (state: MatchState, mechId: MechId): TurnCommand => ({
    turnIndex: state.turnIndex,
    mechId,
    moves: [],
    jump: false,
    hardpointIndex: 0,
    angleDeg: 45,
    power: 50,
  }),
);

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const SETUP: MatchSetup = {
  config: {
    mode: 'duel',
    mapId: 'ravine',
    seed: 7,
    turnTimeTicks: 1200,
    delayEnabled: false,
    siegeEventInterval: 0,
    friendlyFire: true,
  },
  participants: [
    { name: 'A', team: 0, loadout: { chassisId: 'skirmisher', hardpoints: ['mortar', 'pulse_laser', 'autocannon'] }, aiTier: null },
    { name: 'B', team: 1, loadout: { chassisId: 'skirmisher', hardpoints: ['mortar', 'pulse_laser', 'autocannon'] }, aiTier: null },
  ],
};

interface Fake extends MatchConnection {
  sent: ServerMessage[];
}
const fakeConn = (profileId: string): Fake => {
  const sent: ServerMessage[] = [];
  return { profileId, sent, send: (m) => sent.push(m) };
};

/** Manual clock so deadlines and the 45s grace window are instant to test. */
class Clock {
  private seq = 1;
  readonly timers = new Map<number, { at: number; fn: () => void }>();
  now = 0;
  set = (fn: () => void, ms: number): number => {
    const id = this.seq++;
    this.timers.set(id, { at: this.now + ms, fn });
    return id;
  };
  clear = (h: number | NodeJS.Timeout): void => {
    this.timers.delete(h as number);
  };
  advance(ms: number): void {
    this.now += ms;
    for (const [id, t] of [...this.timers]) {
      if (t.at <= this.now) {
        this.timers.delete(id);
        t.fn();
      }
    }
  }
}

let store: Store;

function makeRoom(owners: (string | null)[], clock: Clock, graceMs = 45_000): MatchRoom {
  return new MatchRoom(SETUP, owners, {
    store,
    setTimer: clock.set,
    clearTimer: clock.clear,
    disconnectGraceMs: graceMs,
  });
}

beforeEach(() => {
  endAfterTurn = Number.POSITIVE_INFINITY;
  resolvedCommands.length = 0;
  botCommand.mockClear();
  store = new Store(':memory:');
  setStore(store);
  __setBridge({
    sim: fakeSim as never,
    content: CONTENT,
    ai: { createBotController: () => ({ chooseCommand: botCommand }) } as never,
  });
});

afterEach(() => {
  // Each test opens a fresh in-memory better-sqlite3 handle; native handles
  // don't get reclaimed by JS GC, and leaving ~20 of them open across this
  // file's tests reliably crashes the vitest worker with no error output
  // (observed as "Worker exited unexpectedly" partway through a full run).
  store.close();
});

// ---------------------------------------------------------------------------

describe('command validation', () => {
  it('accepts the active player and rejects everyone else', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock);
    const cmd: TurnCommand = {
      turnIndex: 0,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 30,
      power: 70,
    };

    expect(room.submit('u2', cmd)).toMatchObject({ ok: false, code: 'not_your_mech' });
    expect(room.submit('u1', { ...cmd, mechId: 1 })).toMatchObject({
      ok: false,
      code: 'not_your_mech',
    });
    expect(room.submit('u1', cmd)).toEqual({ ok: true });
    // Now it is u2's turn.
    expect(room.submit('u1', { ...cmd, turnIndex: 1 })).toMatchObject({
      ok: false,
      code: 'not_your_turn',
    });
  });

  it('rejects a replayed or reordered turnIndex', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock);
    const cmd: TurnCommand = {
      turnIndex: 5,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 0,
      power: 10,
    };
    expect(room.submit('u1', cmd)).toMatchObject({ ok: false, code: 'stale_turn_index' });
    expect(resolvedCommands).toHaveLength(0);
  });

  it('rejects malformed commands and post-match commands', () => {
    const clock = new Clock();
    endAfterTurn = 1;
    const room = makeRoom(['u1', 'u2'], clock);
    expect(room.submit('u1', {} as TurnCommand)).toMatchObject({ ok: false, code: 'bad_command' });

    room.submit('u1', {
      turnIndex: 0,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 0,
      power: 1,
    });
    expect(room.ended).toBe(true);
    expect(room.submit('u1', { turnIndex: 1, mechId: 0 } as TurnCommand)).toMatchObject({
      ok: false,
      code: 'match_ended',
    });
  });
});

describe('resolution broadcast + replay log', () => {
  it('broadcasts a TurnResolution with a state hash to every connection', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock);
    const a = fakeConn('u1');
    const b = fakeConn('u2');
    room.attach(a);
    room.attach(b);

    room.submit('u1', {
      turnIndex: 0,
      mechId: 0,
      moves: [{ dir: 1, ticks: 12 }],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 42,
      power: 80,
    });

    for (const conn of [a, b]) {
      const res = conn.sent.find((m) => m.t === 'match:resolution');
      expect(res).toBeDefined();
      expect(res).toMatchObject({
        t: 'match:resolution',
        resolution: { turnIndex: 0, stateHash: expect.any(Number) },
      });
    }
  });

  it('persists every resolved command to the match record', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock);
    room.submit('u1', {
      turnIndex: 0,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: 1,
      angleDeg: 10,
      power: 20,
    });
    room.submit('u2', {
      turnIndex: 1,
      mechId: 1,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 20,
      power: 30,
    });

    const record = store.getMatchRecord(room.id)!;
    expect(record.commandLog).toHaveLength(2);
    expect((record.commandLog[1] as TurnCommand).hardpointIndex).toBe(0);
    expect(record.result).toBeNull();
  });
});

describe('turn deadline', () => {
  it('passes the turn on the server when the clock runs out', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock);
    room.begin(); // arms the deadline timer; see MatchRoom.armTurnTimer
    expect(resolvedCommands).toHaveLength(0);

    clock.advance(20_000); // 1200 ticks @ 60 Hz
    expect(resolvedCommands).toHaveLength(1);
    expect(resolvedCommands[0].passed).toBe(true);
    expect(room.state.turnIndex).toBe(1);
  });

  it('re-arms for the next turn after a real command', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock);
    room.begin();
    room.submit('u1', {
      turnIndex: 0,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 0,
      power: 5,
    });
    clock.advance(20_000);
    expect(resolvedCommands.at(-1)!.passed).toBe(true);
    expect(resolvedCommands.at(-1)!.mechId).toBe(1);
  });
});

describe('disconnect / rejoin', () => {
  it('holds the seat for the grace window, then hands it to the AI', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock, 45_000);
    const a = fakeConn('u1');
    room.attach(a);
    room.detach('u1');

    clock.advance(44_000);
    expect(botCommand).not.toHaveBeenCalled();

    clock.advance(2_000);
    expect(botCommand).toHaveBeenCalled();
    expect(resolvedCommands[0].mechId).toBe(0);
  });

  it('cancels the takeover when the player reconnects in time', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock, 45_000);
    room.attach(fakeConn('u1'));
    room.detach('u1');
    clock.advance(40_000);

    const back = fakeConn('u1');
    room.attach(back);
    clock.advance(20_000); // past the old grace deadline, but inside the turn timer

    expect(botCommand).not.toHaveBeenCalled();
    expect(back.sent[0]).toMatchObject({ t: 'match:snapshot' });
  });

  it('announces the takeover to the remaining players', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock, 1_000);
    const b = fakeConn('u2');
    room.attach(fakeConn('u1'));
    room.attach(b);
    room.detach('u1');
    clock.advance(1_500);

    expect(b.sent).toContainEqual({ t: 'match:playerLeft', mechId: 0, takenOverByAi: true });
  });

  it('hands control back the moment the player submits again', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock, 1_000);
    room.attach(fakeConn('u1'));
    room.detach('u1');
    clock.advance(1_500);
    const botCalls = botCommand.mock.calls.length;

    // Mech 0 is AI-controlled while taken over, so it plays its turn
    // synchronously inside room.submit() and hands straight back to mech 1 —
    // activeMechId is 1 again by the time control returns here, never
    // observably 0. A bounded loop, not `while (activeMechId !== 0)`, so a
    // regression fails the assertion below instead of hanging the process.
    for (let i = 0; i < 10 && room.state.activeMechId === 1; i++) {
      room.submit('u2', {
        turnIndex: room.state.turnIndex,
        mechId: 1,
        moves: [],
        jump: false,
        hardpointIndex: 0,
        angleDeg: 0,
        power: 1,
      });
    }
    expect(botCommand.mock.calls.length).toBeGreaterThan(botCalls);
  });

  it('serves a MatchSnapshot on rejoin, and refuses non-participants', () => {
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock);
    const c = fakeConn('u1');
    expect(room.rejoin(c)).toBe(true);
    expect(c.sent[0]).toMatchObject({ t: 'match:snapshot', snapshot: { matchId: room.id } });
    expect(room.rejoin(fakeConn('stranger'))).toBe(false);
  });
});

describe('bots', () => {
  it('plays bot seats automatically without waiting for a deadline', () => {
    const clock = new Clock();
    const room = makeRoom([null, 'u2'], clock); // mech 0 is a bot seat
    room.begin();
    expect(botCommand).toHaveBeenCalledTimes(1);
    expect(room.state.activeMechId).toBe(1);
  });

  it('passes the turn if the bot controller throws', () => {
    botCommand.mockImplementationOnce(() => {
      throw new Error('solver blew up');
    });
    const clock = new Clock();
    const room = makeRoom([null, 'u2'], clock);
    room.begin();
    expect(resolvedCommands[0].passed).toBe(true);
  });
});

describe('match end', () => {
  it('computes rewards, persists them, and broadcasts match:ended', () => {
    endAfterTurn = 2;
    const clock = new Clock();
    const room = makeRoom(['u1', 'u2'], clock);

    const acct1 = store.createAccount({
      email: 'a@mech.gg',
      passwordHash: 'x',
      displayName: 'Winner One',
      isGuest: false,
    });
    const acct2 = store.createAccount({
      email: 'b@mech.gg',
      passwordHash: 'x',
      displayName: 'Loser Two',
      isGuest: false,
    });
    const winner = makeRoom([acct1.id, acct2.id], clock);
    const wConn = fakeConn(acct1.id);
    winner.attach(wConn);

    winner.submit(acct1.id, {
      turnIndex: 0,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 0,
      power: 50,
    });
    winner.submit(acct2.id, {
      turnIndex: 1,
      mechId: 1,
      moves: [],
      jump: false,
      hardpointIndex: 1,
      angleDeg: 0,
      power: 50,
    });

    expect(winner.ended).toBe(true);
    const ended = wConn.sent.find((m) => m.t === 'match:ended');
    expect(ended).toBeDefined();
    const rewards = (ended as Extract<ServerMessage, { t: 'match:ended' }>).rewards;
    expect(rewards).toHaveLength(2);

    // Team 0 won: mech 0's owner gets the win bonus and the win stat.
    const p1 = store.getProfile(acct1.id)!;
    const p2 = store.getProfile(acct2.id)!;
    expect(p1.stats.wins).toBe(1);
    expect(p2.stats.wins).toBe(0);
    expect(p1.xp).toBeGreaterThan(p2.xp);
    expect(p1.stats.matchesPlayed).toBe(1);

    // Proficiency accrued against the weapon actually fired from each hardpoint.
    expect(p1.unlocks.proficiency.mortar).toBeGreaterThan(0);
    expect(p2.unlocks.proficiency.pulse_laser).toBeGreaterThan(0);

    const record = store.getMatchRecord(winner.id)!;
    expect(record.result).toMatchObject({ result: { winningTeam: 0 } });
    expect(record.commandLog).toHaveLength(2);
    void room;
  });

  it('does not reward bot seats', () => {
    endAfterTurn = 1;
    const clock = new Clock();
    const acct = store.createAccount({
      email: 'c@mech.gg',
      passwordHash: 'x',
      displayName: 'Solo Pilot',
      isGuest: false,
    });
    const room = new MatchRoom(SETUP, [acct.id, null], {
      store,
      setTimer: clock.set,
      clearTimer: clock.clear,
    });
    const conn = fakeConn(acct.id);
    room.attach(conn);
    room.submit(acct.id, {
      turnIndex: 0,
      mechId: 0,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 0,
      power: 50,
    });
    const ended = room['ended'];
    expect(ended).toBe(true);
    const msg = conn.sent.find((m) => m.t === 'match:ended') as Extract<
      ServerMessage,
      { t: 'match:ended' }
    >;
    expect(msg.rewards).toHaveLength(1);
    expect(msg.rewards[0].profileId).toBe(acct.id);
  });
});

describe('MatchRegistry', () => {
  it('indexes rooms by id and by human participant', () => {
    const clock = new Clock();
    const reg = new MatchRegistry();
    const room = makeRoom(['u1', null], clock);
    reg.add(room);

    expect(reg.get(room.id)).toBe(room);
    expect(reg.forProfile('u1')).toBe(room);
    expect(reg.forProfile('nobody')).toBeUndefined();
    expect(reg.size).toBe(1);

    reg.remove(room.id);
    expect(reg.forProfile('u1')).toBeUndefined();
    expect(reg.size).toBe(0);
  });
});
