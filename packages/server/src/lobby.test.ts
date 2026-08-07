import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Loadout } from '@mech/sim';
import type { LobbyView } from '@mech/protocol';
import {
  CODE_LENGTH,
  defaultRandomCode,
  LobbyManager,
  MAX_PLAYERS_BY_MODE,
  type JoiningPlayer,
} from './lobby.js';

const LOADOUT: Loadout = { chassisId: 'skirmisher', hardpoints: ['mortar', null] };

const player = (n: number): JoiningPlayer => ({
  profileId: `p${n}`,
  displayName: `Player ${n}`,
  level: n,
});

function unwrap<T>(r: { ok: true; value: T } | { ok: false; code: string; message: string }): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}: ${r.message}`);
  return r.value;
}

describe('join codes', () => {
  it('are 6 characters from an unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++) {
      const code = defaultRandomCode();
      expect(code).toHaveLength(CODE_LENGTH);
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    }
  });

  it('are matched case-insensitively and ignore surrounding space', () => {
    const m = new LobbyManager();
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    expect(m.getByCode(lobby.code.toLowerCase())?.id).toBe(lobby.id);
    expect(m.getByCode(`  ${lobby.code}  `)?.id).toBe(lobby.id);
  });

  it('retries until it finds a free code', () => {
    const codes = ['AAAAAA', 'AAAAAA', 'BBBBBB'];
    let i = 0;
    const m = new LobbyManager({ randomCode: () => codes[Math.min(i++, codes.length - 1)] });
    expect(unwrap(m.create(player(1), 'duel', 'ravine')).code).toBe('AAAAAA');
    expect(unwrap(m.create(player(2), 'duel', 'ravine')).code).toBe('BBBBBB');
  });
});

describe('create / join / leave', () => {
  let m: LobbyManager;
  beforeEach(() => {
    m = new LobbyManager();
  });

  it('makes the creator the host on team 0', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    expect(lobby.hostId).toBe('p1');
    expect(lobby.players[0].isHost).toBe(true);
    expect(lobby.players[0].ready).toBe(false);
    expect(m.view(lobby.id)!.maxPlayers).toBe(8);
  });

  it('refuses a second lobby for the same player', () => {
    m.create(player(1), 'skirmish', 'ravine');
    const r = m.create(player(1), 'duel', 'ravine');
    expect(r).toMatchObject({ ok: false, code: 'already_in_lobby' });
  });

  it('rejects an unknown join code', () => {
    expect(m.join('ZZZZZZ', player(2))).toMatchObject({ ok: false, code: 'no_such_lobby' });
  });

  it('enforces max players per mode', () => {
    const duel = unwrap(m.create(player(1), 'duel', 'ravine'));
    expect(m.join(duel.code, player(2)).ok).toBe(true);
    expect(m.join(duel.code, player(3))).toMatchObject({ ok: false, code: 'lobby_full' });

    const skirmish = unwrap(m.create(player(10), 'skirmish', 'ravine'));
    for (let i = 11; i < 18; i++) expect(m.join(skirmish.code, player(i)).ok).toBe(true);
    expect(m.join(skirmish.code, player(99))).toMatchObject({ ok: false, code: 'lobby_full' });
  });

  it('exposes the documented per-mode caps', () => {
    expect(MAX_PLAYERS_BY_MODE).toMatchObject({ skirmish: 8, squad: 8, siege: 8, duel: 2 });
  });

  it('gives FFA joiners distinct teams and balances team modes', () => {
    const ffa = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(ffa.code, player(2));
    m.join(ffa.code, player(3));
    expect(ffa.players.map((p) => p.team)).toEqual([0, 1, 2]);

    const squad = unwrap(m.create(player(20), 'squad', 'ravine'));
    m.join(squad.code, player(21));
    m.join(squad.code, player(22));
    m.join(squad.code, player(23));
    expect(squad.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
  });

  it('removes a leaver and forgets their membership', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(lobby.code, player(2));
    expect(m.leave('p2').ok).toBe(true);
    expect(m.get(lobby.id)!.players.map((p) => p.profileId)).toEqual(['p1']);
    expect(m.lobbyOf('p2')).toBeUndefined();
  });

  it('rejects leaving when not in a lobby', () => {
    expect(m.leave('nobody')).toMatchObject({ ok: false, code: 'not_in_lobby' });
  });
});

describe('host migration', () => {
  let m: LobbyManager;
  beforeEach(() => {
    m = new LobbyManager();
  });

  it('promotes the longest-standing remaining human when the host leaves', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(lobby.code, player(2));
    m.join(lobby.code, player(3));

    unwrap(m.leave('p1'));

    const view = m.view(lobby.id)!;
    expect(view.hostId).toBe('p2');
    expect(view.players.find((p) => p.profileId === 'p2')!.isHost).toBe(true);
    expect(view.players.filter((p) => p.isHost)).toHaveLength(1);
  });

  it('migrates again when the new host also leaves', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(lobby.code, player(2));
    m.join(lobby.code, player(3));
    m.leave('p1');
    m.leave('p2');
    expect(m.view(lobby.id)!.hostId).toBe('p3');
  });

  it('does not hand the lobby to a bot — it closes when the last human leaves', () => {
    const closed = vi.fn();
    m.onClosed(closed);
    const lobby = unwrap(m.create(player(1), 'duel', 'ravine'));
    m.addBot('p1', 'regular', 1);

    expect(unwrap(m.leave('p1'))).toBeNull();
    expect(m.get(lobby.id)).toBeUndefined();
    expect(m.getByCode(lobby.code)).toBeUndefined();
    expect(closed).toHaveBeenCalledWith(lobby.id, 'empty');
  });

  it('leaves the host alone when a non-host leaves', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(lobby.code, player(2));
    m.leave('p2');
    expect(m.view(lobby.id)!.hostId).toBe('p1');
  });

  it('treats a socket drop exactly like an explicit leave', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(lobby.code, player(2));
    m.disconnect('p1');
    expect(m.view(lobby.id)!.hostId).toBe('p2');
    expect(() => m.disconnect('p1')).not.toThrow();
  });
});

describe('loadout / ready / team / map', () => {
  let m: LobbyManager;
  beforeEach(() => {
    m = new LobbyManager();
  });

  it('refuses ready without a loadout, then allows it', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    expect(m.setReady('p1', true)).toMatchObject({ ok: false, code: 'no_loadout' });
    m.setLoadout('p1', LOADOUT);
    expect(m.setReady('p1', true).ok).toBe(true);
    expect(m.get(lobby.id)!.players[0].ready).toBe(true);
  });

  it('clears ready when the loadout changes', () => {
    m.create(player(1), 'skirmish', 'ravine');
    m.setLoadout('p1', LOADOUT);
    m.setReady('p1', true);
    m.setLoadout('p1', { chassisId: 'scout', hardpoints: [null] });
    expect(m.lobbyOf('p1')!.players[0].ready).toBe(false);
  });

  it('clears human ready flags when the host changes the map', () => {
    const lobby = unwrap(m.create(player(1), 'squad', 'ravine'));
    m.join(lobby.code, player(2));
    for (const id of ['p1', 'p2']) {
      m.setLoadout(id, LOADOUT);
      m.setReady(id, true);
    }
    m.addBot('p1', 'ace', 1, LOADOUT);
    expect(unwrap(m.setMap('p1', 'crater')).mapId).toBe('crater');
    expect(lobby.players.filter((p) => !p.isBot).every((p) => !p.ready)).toBe(true);
    expect(lobby.players.find((p) => p.isBot)!.ready).toBe(true);
  });

  it('lets only the host change the map', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(lobby.code, player(2));
    expect(m.setMap('p2', 'crater')).toMatchObject({ ok: false, code: 'not_host' });
  });

  it('lets a player move themselves but not others', () => {
    const lobby = unwrap(m.create(player(1), 'squad', 'ravine'));
    m.join(lobby.code, player(2));
    m.join(lobby.code, player(3));
    expect(m.setTeam('p2', 'p2', 1).ok).toBe(true);
    expect(m.setTeam('p2', 'p3', 1)).toMatchObject({ ok: false, code: 'not_host' });
    expect(m.setTeam('p1', 'p3', 1).ok).toBe(true);
    expect(m.setTeam('p1', 'p3', -1)).toMatchObject({ ok: false, code: 'bad_team' });
  });
});

describe('bots', () => {
  let m: LobbyManager;
  beforeEach(() => {
    m = new LobbyManager();
  });

  it('adds a ready bot with the requested tier and team', () => {
    m.create(player(1), 'squad', 'ravine');
    const bot = unwrap(m.addBot('p1', 'veteran', 1));
    expect(bot.isBot).toBe(true);
    expect(bot.aiTier).toBe('veteran');
    expect(bot.team).toBe(1);
    expect(bot.ready).toBe(true);
    expect(bot.profileId.startsWith('bot:')).toBe(true);
  });

  it('counts bots against the mode cap', () => {
    m.create(player(1), 'duel', 'ravine');
    expect(m.addBot('p1', 'regular', 1).ok).toBe(true);
    expect(m.addBot('p1', 'regular', 1)).toMatchObject({ ok: false, code: 'lobby_full' });
  });

  it('lets only the host add or remove bots', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(lobby.code, player(2));
    expect(m.addBot('p2', 'regular', 1)).toMatchObject({ ok: false, code: 'not_host' });
    const bot = unwrap(m.addBot('p1', 'regular', 1));
    expect(m.removeBot('p2', bot.profileId)).toMatchObject({ ok: false, code: 'not_host' });
    expect(m.removeBot('p1', bot.profileId).ok).toBe(true);
    expect(m.removeBot('p1', 'p2')).toMatchObject({ ok: false, code: 'no_such_bot' });
  });
});

describe('start', () => {
  let m: LobbyManager;
  beforeEach(() => {
    m = new LobbyManager({ randomSeed: () => 4242 });
  });

  it('is host-only and needs two participants', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.setLoadout('p1', LOADOUT);
    expect(m.start('p1')).toMatchObject({ ok: false, code: 'not_enough_players' });

    m.join(lobby.code, player(2));
    m.setLoadout('p2', LOADOUT);
    m.setReady('p2', true);
    expect(m.start('p2')).toMatchObject({ ok: false, code: 'not_host' });
  });

  it('blocks on an unready player and on a missing loadout', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(lobby.code, player(2));
    m.setLoadout('p1', LOADOUT);
    expect(m.start('p1')).toMatchObject({ ok: false, code: 'not_ready' });

    m.setLoadout('p2', LOADOUT);
    m.setReady('p2', true);
    expect(m.start('p1').ok).toBe(true);
  });

  it('needs two teams in a team mode', () => {
    const lobby = unwrap(m.create(player(1), 'squad', 'ravine'));
    m.join(lobby.code, player(2));
    m.setTeam('p1', 'p2', 0);
    for (const id of ['p1', 'p2']) {
      m.setLoadout(id, LOADOUT);
      m.setReady(id, true);
    }
    expect(m.start('p1')).toMatchObject({ ok: false, code: 'one_team' });
  });

  it('produces a MatchSetup mirroring the lobby, and closes the lobby', () => {
    const lobby = unwrap(m.create(player(1), 'skirmish', 'ravine'));
    m.join(lobby.code, player(2));
    for (const id of ['p1', 'p2']) {
      m.setLoadout(id, LOADOUT);
      m.setReady(id, true);
    }
    m.addBot('p1', 'ace', 5, LOADOUT);

    const { setup, matchId } = unwrap(m.start('p1'));
    expect(matchId).toBeTruthy();
    expect(setup.config).toMatchObject({
      mode: 'skirmish',
      mapId: 'ravine',
      seed: 4242,
      delayEnabled: false,
    });
    expect(setup.participants).toHaveLength(3);
    expect(setup.participants.map((p) => p.aiTier)).toEqual([null, null, 'ace']);
    expect(setup.participants.every((p) => p.loadout === LOADOUT)).toBe(true);

    // Lobby is gone; nobody is left holding a membership.
    expect(m.get(lobby.id)).toBeUndefined();
    expect(m.getByCode(lobby.code)).toBeUndefined();
    expect(m.lobbyOf('p1')).toBeUndefined();
    expect(m.size).toBe(0);
  });

  it('turns the delay system on outside skirmish', () => {
    const lobby = unwrap(m.create(player(1), 'siege', 'ravine'));
    m.join(lobby.code, player(2));
    for (const id of ['p1', 'p2']) {
      m.setLoadout(id, LOADOUT);
      m.setReady(id, true);
    }
    const { setup } = unwrap(m.start('p1'));
    expect(setup.config.delayEnabled).toBe(true);
    expect(setup.config.siegeEventInterval).toBeGreaterThan(0);
  });
});

describe('broadcasts', () => {
  it('emits a LobbyView on every mutation', () => {
    const m = new LobbyManager();
    const views: LobbyView[] = [];
    m.onUpdate((v) => views.push(v));

    const lobby = unwrap(m.create(player(1), 'squad', 'ravine'));
    m.join(lobby.code, player(2));
    m.setLoadout('p1', LOADOUT);
    m.setReady('p1', true);
    m.addBot('p1', 'regular', 1);
    m.setMap('p1', 'crater');
    m.setTeam('p1', 'p2', 1);
    m.leave('p2');

    expect(views.length).toBe(8);
    expect(views[0].players).toHaveLength(1);
    expect(views.at(-1)!.mapId).toBe('crater');
    // The view is the wire shape — no internal isBot leaks out.
    expect(Object.keys(views[0].players[0]).sort()).toEqual([
      'aiTier',
      'displayName',
      'isHost',
      'level',
      'loadout',
      'profileId',
      'ready',
      'team',
    ]);
  });

  it('stops delivering after unsubscribe', () => {
    const m = new LobbyManager();
    const seen: LobbyView[] = [];
    const off = m.onUpdate((v) => seen.push(v));
    m.create(player(1), 'skirmish', 'ravine');
    off();
    m.setLoadout('p1', LOADOUT);
    expect(seen).toHaveLength(1);
  });
});
