/**
 * Client state. One zustand store, sliced by concern.
 *
 * Rule that governs this file: **match state is authoritative from the
 * transport.** The UI never mutates a MatchState — it adopts snapshots, and
 * advances between them by handing the command back to the same deterministic
 * `resolveTurn` the server runs. Everything else here (kill feed, popups,
 * toasts) is a *projection* of the event stream, not game state.
 */
import { create } from 'zustand';
import type {
  LobbyView,
  LoadoutPreset,
  MatchRewards,
  MatchSnapshot,
  MatchTransport,
  PublicProfile,
  ServerMessage,
  ClientMessage,
  TurnResolution,
} from '@mech/protocol';
import { PROTOCOL_VERSION } from '@mech/protocol';
// Movement cost is a sim rule; the HUD must not re-derive it from a guess.
import { JUMP_COST, moveCostPerTick } from '@mech/sim';
import type {
  AiTier,
  ChassisDefId,
  ContentBundle,
  GameMode,
  Loadout,
  MapDefId,
  MatchResult,
  MatchSetup,
  MatchState,
  MechId,
  MechSection,
  SimEvent,
  TerrainState,
  TurnCommand,
} from '@mech/sim';
import { api, ApiFailure, asApiFailure, getToken, loadContent, setToken, wsUrl } from './api';
import { previewTurnMovement } from './movePreview';
import { rejectReasonText } from './rejectReason';
import { createResolutionScheduler, type ResolutionScheduler } from './resolutionQueue';

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

export type Route =
  | 'boot'
  | 'auth'
  | 'onboarding'
  | 'hangar'
  | 'loadout'
  | 'play'
  | 'lobby'
  | 'match'
  | 'results'
  | 'proving'
  | 'settings'
  | 'leaderboard';

/** Where a match was launched from, so results knows where "back" goes. */
export type MatchOrigin = 'play' | 'lobby' | 'proving';

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type BindAction =
  | 'weapon1'
  | 'weapon2'
  | 'weapon3'
  | 'weapon4'
  | 'moveLeft'
  | 'moveRight'
  | 'jump'
  | 'fire'
  | 'deploy'
  | 'angleUp'
  | 'angleDown'
  | 'powerUp'
  | 'powerDown'
  | 'skipAnimation'
  | 'pause';

export const BIND_LABELS: Record<BindAction, string> = {
  weapon1: 'Hardpoint 1',
  weapon2: 'Hardpoint 2',
  weapon3: 'Hardpoint 3',
  weapon4: 'Hardpoint 4',
  moveLeft: 'Walk left',
  moveRight: 'Walk right',
  jump: 'Jump jets',
  fire: 'Fire',
  deploy: 'Toggle deploy',
  angleUp: 'Angle up',
  angleDown: 'Angle down',
  powerUp: 'Power up',
  powerDown: 'Power down',
  skipAnimation: 'Skip animation',
  pause: 'Pause menu',
};

export const DEFAULT_BINDS: Record<BindAction, string> = {
  weapon1: 'Digit1',
  weapon2: 'Digit2',
  weapon3: 'Digit3',
  weapon4: 'Digit4',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  jump: 'KeyW',
  fire: 'Space',
  deploy: 'KeyE',
  // Up/down = power, left/right = angle. The reverse of this was the original
  // layout and read backwards: arrows that point up and down should change the
  // number that goes up and down, and left/right should swing the barrel.
  powerUp: 'ArrowUp',
  powerDown: 'ArrowDown',
  angleUp: 'ArrowLeft',
  angleDown: 'ArrowRight',
  skipAnimation: 'Tab',
  pause: 'Escape',
};

export interface Settings {
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  /** Playback multiplier handed to MatchRenderer.setAnimationSpeed. */
  animationSpeed: number;
  /** Extra multiplier applied while an AI turn resolves. */
  aiSpeed: number;
  colorblindSafe: boolean;
  scanlines: boolean;
  screenShake: boolean;
  showTrajectoryGhost: boolean;
  binds: Record<BindAction, string>;
  /** Keymap generation; see BINDS_VERSION. */
  bindsVersion: number;
}

const SETTINGS_KEY = 'mech.settings';

export const DEFAULT_SETTINGS: Settings = {
  masterVolume: 0.8,
  sfxVolume: 0.9,
  musicVolume: 0.5,
  animationSpeed: 1,
  aiSpeed: 1.5,
  colorblindSafe: false,
  scanlines: true,
  screenShake: true,
  showTrajectoryGhost: true,
  binds: { ...DEFAULT_BINDS },
  bindsVersion: 2,
};

/**
 * Bumped when a default bind changes meaning. Saved binds are merged *over* the
 * defaults, so without this an existing player would keep the old arrow-key
 * layout forever and never see the corrected one.
 */
const BINDS_VERSION = 2;

function readSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings> & { bindsVersion?: number };
    // Stale keymap: drop it and take the new defaults rather than silently
    // pinning the player to a layout they never chose.
    const keepBinds = (parsed.bindsVersion ?? 1) >= BINDS_VERSION;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      bindsVersion: BINDS_VERSION,
      binds: keepBinds ? { ...DEFAULT_BINDS, ...(parsed.binds ?? {}) } : { ...DEFAULT_BINDS },
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable; settings stay for this session only */
  }
}

// ---------------------------------------------------------------------------
// UI projections of the event stream
// ---------------------------------------------------------------------------

export interface KillFeedEntry {
  id: number;
  kind: 'kill' | 'component' | 'overload' | 'siege' | 'wind' | 'join' | 'shield';
  text: string;
  accent: 'amber' | 'alert' | 'ok' | 'ion' | 'cyan';
  at: number;
}

export interface DamagePopup {
  id: number;
  mechId: MechId;
  section: MechSection;
  amount: number;
  direct: boolean;
  at: number;
}

export interface Toast {
  id: number;
  kind: 'info' | 'ok' | 'error' | 'warn';
  text: string;
}

/** The player's in-progress turn, before it becomes a TurnCommand. */
export interface AimDraft {
  hardpointIndex: number;
  angleDeg: number;
  power: number;
  moves: { dir: -1 | 1; ticks: number }[];
  jump: boolean;
  toggleDeploy: boolean;
}

export const EMPTY_AIM: AimDraft = {
  hardpointIndex: 0,
  angleDeg: 45,
  power: 60,
  moves: [],
  jump: false,
  toggleDeploy: false,
};

// ---------------------------------------------------------------------------
// Renderer handle (implemented in src/render, owned elsewhere)
// ---------------------------------------------------------------------------

export interface RendererHandle {
  setState(state: MatchState): void;
  playResolution(events: SimEvent[]): Promise<void>;
  setLocalControl(mechId: MechId | null): void;
  setAimPreview(angleDeg: number, power: number, weaponId?: string | null): void;
  /** Live dial from AimController — what the arc actually shows. */
  getAim?(): { angleDeg: number; power: number };
  setGhost(angleDeg: number, power: number): void;
  /** Ghost feet position for queued walk/jump; null clears. */
  setMovePreview?(
    preview: { x: number; y: number; blocked: boolean } | null,
  ): void;
  setAnimationSpeed(mult: number): void;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export interface QuickMatchConfig {
  mode: GameMode;
  mapId: MapDefId;
  opponents: number;
  aiTier: AiTier;
  hotseatPlayers: number;
}

interface State {
  // -- boot / content
  route: Route;
  routeStack: Route[];
  bootPhase: 'idle' | 'content' | 'session' | 'ready' | 'failed';
  bootError: string | null;
  content: ContentBundle | null;

  // -- auth
  profile: PublicProfile | null;
  authBusy: boolean;
  authError: ApiFailure | null;
  needsOnboarding: boolean;

  // -- settings
  settings: Settings;

  // -- loadout workbench
  draftLoadout: Loadout | null;
  activePresetId: string | null;
  presetsDirty: boolean;
  presetsSaving: boolean;

  // -- play setup
  quick: QuickMatchConfig;

  // -- lobby
  lobby: LobbyView | null;
  lobbyError: string | null;
  lobbyConnecting: boolean;

  // -- match
  matchState: MatchState | null;
  matchSetup: MatchSetup | null;
  matchOrigin: MatchOrigin;
  localMechIds: MechId[];
  animating: boolean;
  /** Angle/power of the shot just fired, shown in the HUD to bracket the next one. */
  lastShot: { angleDeg: number; power: number } | null;
  /** Mech the player clicked to inspect; null shows the active mech instead. */
  inspectedMechId: MechId | null;
  aim: AimDraft;
  commandInFlight: boolean;
  killFeed: KillFeedEntry[];
  popups: DamagePopup[];
  paused: boolean;
  result: MatchResult | null;
  rewards: MatchRewards[];
  matchLabel: string;

  toasts: Toast[];
}

interface Actions {
  // routing
  go(route: Route): void;
  back(): void;

  // boot
  boot(): Promise<void>;

  // auth
  signUp(email: string, password: string, displayName: string): Promise<boolean>;
  logIn(email: string, password: string): Promise<boolean>;
  playAsGuest(displayName: string): Promise<boolean>;
  upgradeGuest(email: string, password: string, displayName: string): Promise<boolean>;
  logOut(): void;
  clearAuthError(): void;
  finishOnboarding(chassisId: ChassisDefId, mechName: string): Promise<void>;

  // settings
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void;
  rebind(action: BindAction, code: string): void;
  resetBinds(): void;

  // loadout
  editLoadout(loadout: Loadout | null): void;
  setChassis(chassisId: ChassisDefId): void;
  equip(hardpointIndex: number, weaponId: string | null): void;
  loadPreset(presetId: string): void;
  savePreset(name: string): Promise<void>;
  renamePreset(presetId: string, name: string): Promise<void>;
  deletePreset(presetId: string): Promise<void>;

  // play setup
  setQuick(patch: Partial<QuickMatchConfig>): void;

  // lobby
  connectLobby(intent: { create: true; mode: GameMode; mapId: MapDefId } | { join: string }): void;
  sendLobby(msg: ClientMessage): void;
  leaveLobby(): void;

  // match
  startLocalMatch(setup: MatchSetup, label: string, origin: MatchOrigin): Promise<void>;
  attachRenderer(handle: RendererHandle | null): void;
  setAim(patch: Partial<AimDraft>): void;
  /** Sync HUD dials from AimController without bouncing preview back. */
  setAimFromController(angleDeg: number, power: number): void;
  selectHardpoint(index: number): void;
  inspectMech(mechId: MechId | null): void;
  queueMove(dir: -1 | 1, ticks: number): void;
  clearMoves(): void;
  fire(): void;
  passTurn(): void;
  setPaused(paused: boolean): void;
  skipAnimation(): void;
  quitMatch(): void;
  expirePopups(): void;

  // toasts
  toast(text: string, kind?: Toast['kind']): void;
  dismissToast(id: number): void;
}

export type Store = State & Actions;

// --- module-scope handles that must not trigger re-renders -----------------
let transport: MatchTransport | null = null;
let unsubs: (() => void)[] = [];
let renderer: RendererHandle | null = null;
let socket: WebSocket | null = null;
let socketRetry = 0;
let pendingSnapshot: MatchSnapshot | null = null;
/**
 * Serialises resolution playback so each shot animates through to impact before
 * the next turn starts. See `resolutionQueue.ts` for why this is needed.
 * Created lazily on first use — `set`/`get` are stable for the store's lifetime.
 */
let resolutionScheduler: ResolutionScheduler<TurnResolution> | null = null;
let uid = 1;
const nextId = () => uid++;

export const useStore = create<Store>((set, get) => ({
  // ---------------------------------------------------------------- state
  route: 'boot',
  routeStack: [],
  bootPhase: 'idle',
  bootError: null,
  content: null,

  profile: null,
  authBusy: false,
  authError: null,
  needsOnboarding: false,

  settings: readSettings(),

  draftLoadout: null,
  activePresetId: null,
  presetsDirty: false,
  presetsSaving: false,

  quick: {
    mode: 'skirmish',
    mapId: '',
    opponents: 3,
    aiTier: 'regular',
    hotseatPlayers: 2,
  },

  lobby: null,
  lobbyError: null,
  lobbyConnecting: false,

  matchState: null,
  matchSetup: null,
  matchOrigin: 'play',
  localMechIds: [],
  animating: false,
  lastShot: null,
  inspectedMechId: null,
  aim: { ...EMPTY_AIM },
  commandInFlight: false,
  killFeed: [],
  popups: [],
  paused: false,
  result: null,
  rewards: [],
  matchLabel: '',

  toasts: [],

  // ---------------------------------------------------------------- routing
  go(route) {
    const { route: from } = get();
    if (from === route) return;
    set({ route, routeStack: [...get().routeStack, from].slice(-12) });
  },

  back() {
    const stack = [...get().routeStack];
    const prev = stack.pop();
    set({ route: prev ?? 'hangar', routeStack: stack });
  },

  // ---------------------------------------------------------------- boot
  async boot() {
    set({ bootPhase: 'content', bootError: null });
    try {
      const content = await loadContent();
      const firstMap = Object.keys(content.maps)[0] ?? '';
      set((s) => ({ content, quick: { ...s.quick, mapId: s.quick.mapId || firstMap } }));
    } catch (err) {
      const fail = asApiFailure(err);
      set({ bootPhase: 'failed', bootError: fail.message });
      return;
    }

    set({ bootPhase: 'session' });
    if (getToken()) {
      try {
        const profile = await api.me();
        set({ profile, bootPhase: 'ready', route: 'hangar' });
        get().editLoadout(profile.presets[0]?.loadout ?? null);
        return;
      } catch (err) {
        // An expired or forged token must not strand the player on a dead screen.
        const fail = asApiFailure(err);
        if (fail.isAuthExpired) setToken(null);
        else get().toast(fail.message, 'error');
      }
    }
    set({ bootPhase: 'ready', route: 'auth' });
  },

  // ---------------------------------------------------------------- auth
  async signUp(email, password, displayName) {
    return runAuth(set, get, () => api.register({ email, password, displayName }), true);
  },
  async logIn(email, password) {
    return runAuth(set, get, () => api.login({ email, password }), false);
  },
  async playAsGuest(displayName) {
    return runAuth(set, get, () => api.guest({ displayName }), true);
  },
  async upgradeGuest(email, password, displayName) {
    const ok = await runAuth(
      set,
      get,
      () => api.upgradeGuest({ email, password, displayName }),
      false,
    );
    if (ok) get().toast('Account upgraded. Your progress carried over.', 'ok');
    return ok;
  },

  logOut() {
    setToken(null);
    closeSocket();
    teardownMatch();
    set({
      profile: null,
      route: 'auth',
      routeStack: [],
      draftLoadout: null,
      activePresetId: null,
      lobby: null,
      matchState: null,
      needsOnboarding: false,
    });
  },

  clearAuthError() {
    set({ authError: null });
  },

  async finishOnboarding(chassisId, mechName) {
    const { content, profile } = get();
    if (!content?.chassis[chassisId]) return;
    let loadout: Loadout;
    try {
      const { fittedDefaultLoadout } = await import('@mech/content');
      loadout = fittedDefaultLoadout(chassisId, profile?.unlocks.weapons);
    } catch {
      // Content helpers unavailable — still never ship empty hardpoints.
      const chassis = content.chassis[chassisId];
      const unlocked = profile?.unlocks.weapons ?? [];
      const weapons = Object.values(content.weapons);
      loadout = {
        chassisId,
        hardpoints: chassis.hardpoints.map((slot) => {
          const owned = unlocked
            .map((id) => content.weapons[id])
            .filter((w): w is NonNullable<typeof w> => !!w && slotAccepts(slot, w.slot));
          if (owned[0]) return owned[0].id;
          const any = weapons.find((w) => slotAccepts(slot, w.slot));
          return any?.id ?? null;
        }),
      };
    }
    set({ draftLoadout: loadout, needsOnboarding: false });
    try {
      await get().savePreset(mechName.trim() || 'First Blood');
    } catch {
      /* savePreset already surfaced the failure */
    }
  },

  // ---------------------------------------------------------------- settings
  setSetting(key, value) {
    const settings = { ...get().settings, [key]: value };
    writeSettings(settings);
    set({ settings });
    if (key === 'animationSpeed') renderer?.setAnimationSpeed(value as number);
  },

  rebind(action, code) {
    const binds = { ...get().settings.binds, [action]: code };
    // A key can only do one job; steal it from whoever held it.
    for (const k of Object.keys(binds) as BindAction[]) {
      if (k !== action && binds[k] === code) binds[k] = '';
    }
    const settings = { ...get().settings, binds };
    writeSettings(settings);
    set({ settings });
  },

  resetBinds() {
    const settings = { ...get().settings, binds: { ...DEFAULT_BINDS } };
    writeSettings(settings);
    set({ settings });
  },

  // ---------------------------------------------------------------- loadout
  editLoadout(loadout) {
    const { content } = get();
    if (loadout) {
      set({ draftLoadout: loadout, presetsDirty: false });
      return;
    }
    const firstChassis = content ? Object.keys(content.chassis)[0] : undefined;
    if (!firstChassis || !content) {
      set({ draftLoadout: null });
      return;
    }
    set({
      draftLoadout: {
        chassisId: firstChassis,
        hardpoints: content.chassis[firstChassis].hardpoints.map(() => null),
      },
      activePresetId: null,
      presetsDirty: false,
    });
  },

  setChassis(chassisId) {
    const { content, draftLoadout } = get();
    const chassis = content?.chassis[chassisId];
    if (!chassis) return;
    const prev = draftLoadout?.hardpoints ?? [];
    // Carry weapons across where the new slot still accepts them.
    const hardpoints = chassis.hardpoints.map((slot, i) => {
      const weaponId = prev[i];
      if (!weaponId) return null;
      const w = content!.weapons[weaponId];
      return w && slotAccepts(slot, w.slot) ? weaponId : null;
    });
    set({ draftLoadout: { chassisId, hardpoints }, presetsDirty: true });
  },

  equip(hardpointIndex, weaponId) {
    const { content, draftLoadout } = get();
    if (!draftLoadout || !content) return;
    const chassis = content.chassis[draftLoadout.chassisId];
    const slot = chassis?.hardpoints[hardpointIndex];
    if (!slot) return;
    if (weaponId) {
      const weapon = content.weapons[weaponId];
      if (!weapon || !slotAccepts(slot, weapon.slot)) {
        get().toast(`${weapon?.name ?? 'That weapon'} needs a ${weapon?.slot ?? '?'} hardpoint.`, 'error');
        return;
      }
    }
    const hardpoints = [...draftLoadout.hardpoints];
    hardpoints[hardpointIndex] = weaponId;
    set({ draftLoadout: { ...draftLoadout, hardpoints }, presetsDirty: true });
  },

  loadPreset(presetId) {
    const preset = get().profile?.presets.find((p) => p.id === presetId);
    if (!preset) return;
    set({
      draftLoadout: structuredCloneSafe(preset.loadout),
      activePresetId: presetId,
      presetsDirty: false,
    });
  },

  async savePreset(name) {
    const { profile, draftLoadout, activePresetId } = get();
    if (!profile || !draftLoadout) return;
    const presets = [...profile.presets];
    const existing = activePresetId ? presets.findIndex((p) => p.id === activePresetId) : -1;

    if (existing >= 0) {
      presets[existing] = { ...presets[existing], name, loadout: draftLoadout };
      await persistPresets(set, get, presets, activePresetId);
      return;
    }
    if (presets.length >= 8) {
      get().toast('All 8 preset bays are full. Overwrite or delete one first.', 'error');
      return;
    }
    const newId = `local-${nextId()}`;
    presets.push({ id: newId, name, loadout: draftLoadout });
    // Must pass newId — previously null left Hangar showing "Unsaved build"
    // after a successful "Loadout saved." toast.
    await persistPresets(set, get, presets, newId);
  },

  async renamePreset(presetId, name) {
    const { profile } = get();
    if (!profile) return;
    const presets = profile.presets.map((p) => (p.id === presetId ? { ...p, name } : p));
    await persistPresets(set, get, presets, get().activePresetId);
  },

  async deletePreset(presetId) {
    const { profile } = get();
    if (!profile) return;
    const presets = profile.presets.filter((p) => p.id !== presetId);
    const active = get().activePresetId === presetId ? null : get().activePresetId;
    await persistPresets(set, get, presets, active);
  },

  // ---------------------------------------------------------------- play
  setQuick(patch) {
    set({ quick: { ...get().quick, ...patch } });
  },

  // ---------------------------------------------------------------- lobby
  connectLobby(intent) {
    const token = getToken();
    if (!token) {
      get().toast('Sign in to play online.', 'error');
      return;
    }
    closeSocket();
    set({ lobbyConnecting: true, lobbyError: null, lobby: null });

    const ws = new WebSocket(wsUrl());
    socket = ws;

    ws.addEventListener('open', () => {
      socketRetry = 0;
      send(ws, { t: 'hello', version: PROTOCOL_VERSION, token });
      if ('create' in intent) {
        send(ws, { t: 'lobby:create', mode: intent.mode, mapId: intent.mapId });
      } else {
        send(ws, { t: 'lobby:join', code: intent.join.toUpperCase() });
      }
    });

    ws.addEventListener('message', (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      handleServerMessage(msg, set, get);
    });

    ws.addEventListener('close', () => {
      if (socket !== ws) return;
      socket = null;
      set({ lobbyConnecting: false });
      if (get().route === 'lobby' && !get().matchState) {
        set({ lobbyError: 'Lost connection to the lobby.' });
      }
    });

    ws.addEventListener('error', () => {
      set({ lobbyConnecting: false, lobbyError: "Couldn't reach the lobby server." });
    });
  },

  sendLobby(msg) {
    if (socket && socket.readyState === WebSocket.OPEN) send(socket, msg);
    else get().toast('Not connected to the lobby.', 'error');
  },

  leaveLobby() {
    if (socket?.readyState === WebSocket.OPEN) send(socket, { t: 'lobby:leave' });
    closeSocket();
    set({ lobby: null, lobbyError: null, lobbyConnecting: false });
  },

  // ---------------------------------------------------------------- match
  async startLocalMatch(setup, label, origin) {
    const { content } = get();
    if (!content) return;
    teardownMatch();
    set({
      matchSetup: setup,
      matchLabel: label,
      matchOrigin: origin,
      matchState: null,
      result: null,
      rewards: [],
      killFeed: [],
      popups: [],
      toasts: [],
      paused: false,
      animating: false,
      commandInFlight: false,
      aim: { ...EMPTY_AIM },
      route: 'match',
      routeStack: [...get().routeStack, get().route].slice(-12),
    });

    const localMechIds = setup.participants
      .map((p, i) => (p.aiTier === null ? i : -1))
      .filter((i) => i >= 0);

    try {
      const { createLocalTransport } = await import('./transport');
      transport = createLocalTransport(setup, content, localMechIds);
    } catch (err) {
      set({ route: 'play' });
      get().toast(
        `Local match engine unavailable. ${(err as Error)?.message ?? ''}`.trim(),
        'error',
      );
      return;
    }
    set({ localMechIds });
    wireTransport(set, get);
  },

  attachRenderer(handle) {
    renderer = handle;
    if (!handle) return;
    handle.setAnimationSpeed(get().settings.animationSpeed);
    const state = get().matchState;
    if (state) {
      handle.setState(state);
      handle.setLocalControl(isLocalTurn(get()) ? state.activeMechId : null);
    }
    // Always re-push aim. resetAimForTurn often runs before the canvas mounts,
    // so AimController would stay at power 0 while the HUD showed 60 and Space
    // would no-op until the player nudged a key.
    const aim = get().aim;
    handle.setAimPreview(aim.angleDeg, aim.power, selectedWeaponId(get()));
  },

  setAim(patch) {
    const aim = { ...get().aim, ...patch };
    set({ aim });
    // Only push angle/power into the controller when the HUD (or turn reset)
    // owns the change. Frame-driven AimController updates must NOT bounce back
    // through setAimPreview — that was a no-op write plus a React re-render storm.
    if (patch.angleDeg !== undefined || patch.power !== undefined) {
      renderer?.setAimPreview(aim.angleDeg, aim.power, selectedWeaponId(get()));
    }
    if (patch.moves !== undefined || patch.jump !== undefined) {
      syncMovePreview(get());
    }
  },

  /**
   * HUD readout sync from AimController. Writes the store only — never calls
   * setAimPreview (the controller already has these values).
   */
  setAimFromController(angleDeg: number, power: number) {
    const cur = get().aim;
    if (cur.angleDeg === angleDeg && cur.power === power) return;
    set({ aim: { ...cur, angleDeg, power } });
  },

  selectHardpoint(index) {
    const state = get().matchState;
    const mech = state?.mechs[state.activeMechId];
    if (!mech || index < 0 || index >= mech.loadout.hardpoints.length) return;
    if (!mech.loadout.hardpoints[index]) return;
    set({ aim: { ...get().aim, hardpointIndex: index } });
    // Weapons have different ballistics now, so the guide arc has to be redrawn
    // for the new selection rather than keeping the previous weapon's curve.
    const aim = get().aim;
    renderer?.setAimPreview(aim.angleDeg, aim.power, selectedWeaponId(get()));
  },

  inspectMech(mechId) {
    // Clicking the same mech again, or empty ground, clears back to the active mech.
    set({ inspectedMechId: get().inspectedMechId === mechId ? null : mechId });
  },

  queueMove(dir, ticks) {
    const { aim, matchState } = get();
    const mech = matchState?.mechs[matchState.activeMechId];
    if (!mech) return;
    /**
     * Charge per tick is not 1. `moveCostPerTick` multiplies by 1.5 in the
     * critical heat band and by 2 on destroyed legs, so assuming 1:1 let the UI
     * queue 45 ticks of walking that the sim then spent in 22 — the player
     * watched the move bar drain fully and the mech travel half as far, with
     * nothing explaining the gap. Jump is reserved up front for the same reason:
     * moves resolve first, so a full move queue plus jump silently ate the jump.
     */
    const cost = moveCostPerTick(mech);
    const reserved = aim.jump ? JUMP_COST : 0;
    const spentCharge = aim.moves.reduce((n, m) => n + m.ticks, 0) * cost;
    const room = Math.max(0, mech.moveRemaining - spentCharge - reserved);
    const use = Math.min(ticks, Math.floor(room / cost));
    if (use <= 0) return;
    const last = aim.moves[aim.moves.length - 1];
    const moves =
      last && last.dir === dir
        ? [...aim.moves.slice(0, -1), { dir, ticks: last.ticks + use }]
        : [...aim.moves, { dir, ticks: use }];
    set({ aim: { ...aim, moves } });
    syncMovePreview(get());
  },

  clearMoves() {
    set({ aim: { ...get().aim, moves: [] } });
    syncMovePreview(get());
  },

  fire() {
    const s = get();
    if (!transport || !s.matchState || s.commandInFlight || s.animating) return;
    if (!isLocalTurn(s)) return;
    const mech = s.matchState.mechs[s.matchState.activeMechId];
    if (!mech) return;

    // Prefer the live arc (AimController) over the possibly-throttled HUD store
    // so Space and the Fire button always submit what the player sees.
    const live = renderer?.getAim?.();
    const angleDeg = live?.angleDeg ?? s.aim.angleDeg;
    const power = live?.power ?? s.aim.power;
    if (power <= 0.5) return;

    const command: TurnCommand = {
      turnIndex: s.matchState.turnIndex,
      mechId: mech.id,
      moves: s.aim.moves,
      jump: s.aim.jump,
      hardpointIndex: s.aim.hardpointIndex,
      angleDeg,
      power,
      toggleDeploy: s.aim.toggleDeploy || undefined,
    };
    // Keep store + ghost in lockstep with the shot that actually left the barrel.
    set({
      commandInFlight: true,
      lastShot: { angleDeg, power },
      aim: { ...s.aim, angleDeg, power },
    });
    renderer?.setGhost(angleDeg, power);
    renderer?.setMovePreview?.(null);
    transport.submit(command);
  },

  passTurn() {
    const s = get();
    if (!transport || !s.matchState || s.commandInFlight || !isLocalTurn(s)) return;
    set({ commandInFlight: true });
    transport.submit({
      turnIndex: s.matchState.turnIndex,
      mechId: s.matchState.activeMechId,
      moves: s.aim.moves,
      jump: false,
      hardpointIndex: s.aim.hardpointIndex,
      angleDeg: s.aim.angleDeg,
      power: 0,
      passed: true,
    });
  },

  setPaused(paused) {
    set({ paused });
  },

  skipAnimation() {
    // Fast-forward rather than lying about the state: the drain loop clears
    // `animating` once the queue is genuinely empty. Setting it false here
    // used to unblock the UI while the renderer was still mid-shot, which
    // let the player fire into an animation that hadn't finished.
    renderer?.setAnimationSpeed(8);
  },

  quitMatch() {
    teardownMatch();
    closeSocket();
    set({
      matchState: null,
      matchSetup: null,
      localMechIds: [],
      paused: false,
      result: null,
      rewards: [],
      killFeed: [],
      popups: [],
      toasts: [],
      commandInFlight: false,
      lobby: null,
      route: 'hangar',
    });
  },

  expirePopups() {
    const now = performance.now();
    const popups = get().popups.filter((p) => now - p.at < 1400);
    if (popups.length !== get().popups.length) set({ popups });
  },

  // ---------------------------------------------------------------- toasts
  toast(text, kind = 'info') {
    const id = nextId();
    set({ toasts: [...get().toasts, { id, kind, text }].slice(-4) });
    setTimeout(() => get().dismissToast(id), 4200);
  },

  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Set = (partial: Partial<Store> | ((s: Store) => Partial<Store>)) => void;
type Get = () => Store;

async function runAuth(
  set: Set,
  get: Get,
  call: () => Promise<{ token: string; profile: PublicProfile }>,
  isNew: boolean,
): Promise<boolean> {
  set({ authBusy: true, authError: null });
  try {
    const { token, profile } = await call();
    setToken(token);
    const fresh = isNew && profile.presets.length === 0;
    set({
      profile,
      authBusy: false,
      needsOnboarding: fresh,
      route: fresh ? 'onboarding' : 'hangar',
      routeStack: [],
    });
    if (!fresh) get().editLoadout(profile.presets[0]?.loadout ?? null);
    return true;
  } catch (err) {
    set({ authBusy: false, authError: asApiFailure(err) });
    return false;
  }
}

async function persistPresets(
  set: Set,
  get: Get,
  presets: LoadoutPreset[],
  activePresetId: string | null,
): Promise<void> {
  const profile = get().profile;
  if (!profile) return;
  const previous = profile.presets;
  set({ profile: { ...profile, presets }, presetsSaving: true, activePresetId });
  try {
    const res = await api.savePresets(presets);
    const saved = res?.presets ?? presets;
    set((s) => ({
      profile: s.profile ? { ...s.profile, presets: saved } : s.profile,
      presetsSaving: false,
      presetsDirty: false,
    }));
    get().toast('Loadout saved.', 'ok');
  } catch (err) {
    const fail = asApiFailure(err);
    // Roll back rather than leave the UI showing a preset the server rejected.
    set((s) => ({
      profile: s.profile ? { ...s.profile, presets: previous } : s.profile,
      presetsSaving: false,
    }));
    get().toast(fail.message, 'error');
  }
}

export function slotAccepts(slot: 'S' | 'M' | 'L', weapon: 'S' | 'M' | 'L'): boolean {
  const rank = { S: 0, M: 1, L: 2 } as const;
  return rank[weapon] <= rank[slot];
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function send(ws: WebSocket, msg: ClientMessage): void {
  ws.send(JSON.stringify(msg));
}

function closeSocket(): void {
  socketRetry = 0;
  if (socket) {
    const s = socket;
    socket = null;
    try {
      s.close();
    } catch {
      /* already closing */
    }
  }
}

export function isLocalTurn(s: Store): boolean {
  if (!s.matchState || s.matchState.phase === 'ended') return false;
  return s.localMechIds.includes(s.matchState.activeMechId);
}

// ---------------------------------------------------------------------------
// Server messages (lobby socket)
// ---------------------------------------------------------------------------

function handleServerMessage(msg: ServerMessage, set: Set, get: Get): void {
  switch (msg.t) {
    case 'welcome':
      set({ profile: msg.profile, lobbyConnecting: false });
      break;

    case 'error':
      set({ lobbyError: msg.message, lobbyConnecting: false });
      get().toast(msg.message, 'error');
      break;

    case 'lobby:update':
      set({ lobby: msg.lobby, lobbyConnecting: false, lobbyError: null });
      if (get().route !== 'lobby' && get().route !== 'match') get().go('lobby');
      break;

    case 'lobby:closed':
      set({ lobby: null });
      get().toast(`Lobby closed: ${msg.reason}`, 'error');
      if (get().route === 'lobby') get().go('play');
      break;

    case 'match:begin':
      void beginNetMatch(msg.matchId, msg.setup, msg.snapshot, set, get);
      break;

    case 'match:playerLeft':
      pushFeed(set, get, {
        kind: 'join',
        accent: 'ion',
        text: msg.takenOverByAi
          ? `${mechName(get(), msg.mechId)} disconnected — AI has the controls`
          : `${mechName(get(), msg.mechId)} left the match`,
      });
      break;

    default:
      break;
  }
}

async function beginNetMatch(
  matchId: string,
  setup: MatchSetup,
  snapshot: MatchSnapshot,
  set: Set,
  get: Get,
): Promise<void> {
  teardownMatch();
  set({
    matchSetup: setup,
    matchOrigin: 'lobby',
    matchLabel: labelForMode(setup.config.mode),
    result: null,
    rewards: [],
    killFeed: [],
    popups: [],
    toasts: [],
    paused: false,
    animating: false,
    commandInFlight: false,
    aim: { ...EMPTY_AIM },
    route: 'match',
  });
  try {
    const { createNetTransport } = await import('./transport');
    const token = getToken() ?? '';
    transport = createNetTransport(wsUrl(), token, matchId);
    set({ localMechIds: transport.localMechIds() });
    wireTransport(set, get);
    adoptSnapshot(snapshot, set, get);
  } catch (err) {
    get().toast(`Couldn't join the match. ${(err as Error)?.message ?? ''}`.trim(), 'error');
    set({ route: 'lobby' });
  }
}

// ---------------------------------------------------------------------------
// Transport wiring
// ---------------------------------------------------------------------------

function wireTransport(set: Set, get: Get): void {
  if (!transport) return;
  const t = transport;

  unsubs.push(
    t.onSnapshot((snapshot) => {
      if (get().animating) {
        pendingSnapshot = snapshot;
        return;
      }
      adoptSnapshot(snapshot, set, get);
    }),
  );

  unsubs.push(
    t.onResolution((resolution) => {
      enqueueResolution(resolution, set, get);
    }),
  );

  unsubs.push(
    t.onEnded((result, rewards) => {
      set({ result, rewards, animating: false, paused: false });
      // Let the last explosion land before cutting to the debrief.
      setTimeout(() => {
        if (get().result) set({ route: 'results' });
      }, 900);
    }),
  );

  unsubs.push(
    t.onRejected((_command, reason) => {
      // A refusal emits no resolution, so playResolution never clears this.
      // Without this, Fire / Pass / auto-fire all early-return forever.
      set({ commandInFlight: false });
      get().toast(rejectReasonText(reason), 'warn');
    }),
  );

  try {
    set({ localMechIds: t.localMechIds() });
  } catch {
    /* transport may not know yet; the snapshot will settle it */
  }
}

function adoptSnapshot(snapshot: MatchSnapshot, set: Set, get: Get): void {
  const state = hydrateSnapshot(snapshot);
  set({ matchState: state, commandInFlight: false });
  syncRenderer(get());
  resetAimForTurn(state, set, get);
}

/**
 * Queue a resolution for playback. `animating` is held true across the whole
 * chain — not per resolution — so the player can't fire into the middle of a
 * sequence of bot turns, and the countdown/auto-fire in MatchScreen stays
 * parked until the board is settled and it's genuinely their turn again.
 */
function enqueueResolution(resolution: TurnResolution, set: Set, get: Get): void {
  if (!resolutionScheduler) {
    resolutionScheduler = createResolutionScheduler<TurnResolution>({
      play: (r) => playResolution(r, set, get),
      onStart: () => {
        set({ animating: true });
        // Hold local AI solves until this presentation finishes — chooseCommand
        // is sync main-thread work and was freezing shells mid-arc.
        const t = transport as { notifyPresentationBusy?: () => void } | null;
        t?.notifyPresentationBusy?.();
      },
      onIdle: () => {
        set({ animating: false });
        renderer?.setAnimationSpeed(get().settings.animationSpeed);
        const t = transport as { notifyPresentationIdle?: () => void } | null;
        t?.notifyPresentationIdle?.();
      },
    });
  }
  resolutionScheduler.enqueue(resolution);
}

async function playResolution(resolution: TurnResolution, set: Set, get: Get): Promise<void> {
  projectEvents(resolution.events, set, get);

  const s = get();
  const activeWasAi =
    s.matchState && s.matchState.mechs[s.matchState.activeMechId]?.aiTier !== null;
  const speed = s.settings.animationSpeed * (activeWasAi ? s.settings.aiSpeed : 1);
  renderer?.setAnimationSpeed(speed);

  set({ commandInFlight: false });
  try {
    await renderer?.playResolution(resolution.events);
  } catch {
    /* a renderer hiccup must never wedge the turn loop */
  }

  if (pendingSnapshot) {
    const snap = pendingSnapshot;
    pendingSnapshot = null;
    adoptSnapshot(snap, set, get);
    return;
  }

  // Local transport already resolved — read authoritative state directly.
  if (transport && 'getState' in transport && typeof transport.getState === 'function') {
    const next = transport.getState();
    set({ matchState: next });
    syncRenderer(get());
    resetAimForTurn(next, set, get);
    return;
  }

  // Net fallback: re-derive with the same deterministic resolver the authority ran.
  const state = get().matchState;
  const content = get().content;
  if (!state || !content) return;
  try {
    const sim = (await import('@mech/sim')) as { resolveTurn?: Function };
    if (typeof sim.resolveTurn === 'function') {
      const next = sim.resolveTurn(state, resolution.command, content) as { state: MatchState };
      set({ matchState: next.state });
      syncRenderer(get());
      resetAimForTurn(next.state, set, get);
    }
  } catch {
    /* sim unavailable in this build — snapshots carry the state instead */
  }
}

function syncRenderer(s: Store): void {
  if (!renderer || !s.matchState) return;
  renderer.setState(s.matchState);
  renderer.setLocalControl(isLocalTurn(s) ? s.matchState.activeMechId : null);
  syncMovePreview(s);
}

/** Ghost the queued walk/jump using the sim's own movers — never mutates authority. */
function syncMovePreview(s: Store): void {
  if (!renderer?.setMovePreview) return;
  const state = s.matchState;
  const content = s.content;
  if (!state || !content || !isLocalTurn(s)) {
    renderer.setMovePreview(null);
    return;
  }
  const preview = previewTurnMovement(
    state,
    state.activeMechId,
    s.aim.moves,
    s.aim.jump,
    content,
  );
  if (!preview) {
    renderer.setMovePreview(null);
    return;
  }
  renderer.setMovePreview({
    x: preview.x,
    y: preview.y,
    blocked: preview.blocked !== null,
  });
}

function resetAimForTurn(state: MatchState, set: Set, get: Get): void {
  const s = get();
  if (!s.localMechIds.includes(state.activeMechId)) return;
  const mech = state.mechs[state.activeMechId];
  const firstArmed = mech?.loadout.hardpoints.findIndex(
    (w, i) => w !== null && (mech.ammo[i] === -1 || mech.ammo[i] > 0),
  );
  // Preserve angle/power between turns — wiping to EMPTY_AIM made Fire look
  // like it "only reset the dials" after a shot (and broke auto-fire carrying
  // the previous bracket). Clear move/jump/deploy only.
  const facingDefault = mech && mech.facing === -1 ? 135 : 45;
  const aim = {
    ...s.aim,
    moves: [],
    jump: false,
    toggleDeploy: false,
    hardpointIndex: firstArmed !== undefined && firstArmed >= 0 ? firstArmed : 0,
    // On a brand-new match (or facing flip) seed a sensible default; otherwise keep the dial.
    angleDeg:
      s.aim.angleDeg === EMPTY_AIM.angleDeg && mech?.facing === -1
        ? facingDefault
        : mech && mech.facing === -1 && s.aim.angleDeg <= 90
          ? 135
          : mech && mech.facing === 1 && s.aim.angleDeg > 90
            ? 45
            : s.aim.angleDeg,
    power: s.aim.power > 0.5 ? s.aim.power : EMPTY_AIM.power,
  };
  set({ aim });
  // Push it into the renderer so the trajectory arc is on screen the moment the
  // turn opens. This writes `aim` directly rather than through the `setAim`
  // action (which does the push itself), so without this the renderer kept the
  // aim it had from last turn and the preview only reappeared once the player
  // nudged a control.
  const weaponId = mech?.loadout.hardpoints[aim.hardpointIndex] ?? null;
  renderer?.setAimPreview(aim.angleDeg, aim.power, weaponId);
  syncMovePreview({ ...get(), aim });
}

/** Weapon in the currently selected hardpoint, for the aim guide's ballistics. */
function selectedWeaponId(s: Store): string | null {
  const mech = s.matchState?.mechs[s.matchState.activeMechId];
  return mech?.loadout.hardpoints[s.aim.hardpointIndex] ?? null;
}

function teardownMatch(): void {
  for (const off of unsubs) {
    try {
      off();
    } catch {
      /* ignore */
    }
  }
  unsubs = [];
  pendingSnapshot = null;
  resolutionScheduler?.clear();
  if (transport) {
    try {
      transport.disconnect();
    } catch {
      /* ignore */
    }
    transport = null;
  }
}

// ---------------------------------------------------------------------------
// Snapshot hydration — RLE terrain back into the sim's TerrainState
// ---------------------------------------------------------------------------

export function hydrateSnapshot(snapshot: MatchSnapshot): MatchState {
  const raw = snapshot.state as unknown as MatchState & {
    terrain: { width: number; height: number; runs: number[] };
  };
  const { width, height, runs } = raw.terrain;
  const solid = new Uint8Array(width * height);
  let cursor = 0;
  for (let i = 0; i + 1 < runs.length; i += 2) {
    const material = runs[i];
    const length = runs[i + 1];
    if (material !== 0) solid.fill(material, cursor, cursor + length);
    cursor += length;
  }

  const columnHeight = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    let top = height;
    for (let y = 0; y < height; y++) {
      if (solid[y * width + x] !== 0) {
        top = y;
        break;
      }
    }
    columnHeight[x] = top;
  }

  const terrain: TerrainState = { width, height, solid, columnHeight };
  return { ...(raw as unknown as MatchState), terrain };
}

// ---------------------------------------------------------------------------
// Event projections — kill feed and damage popups
// ---------------------------------------------------------------------------

function projectEvents(events: SimEvent[], set: Set, get: Get): void {
  for (const ev of events) {
    switch (ev.t) {
      case 'DamageDealt':
        set((s) => ({
          popups: [
            ...s.popups,
            {
              id: nextId(),
              mechId: ev.mechId,
              section: ev.section,
              amount: Math.round(ev.amount),
              direct: ev.wasDirect,
              at: performance.now(),
            },
          ].slice(-24),
        }));
        break;

      case 'MechDestroyed':
        pushFeed(set, get, {
          kind: 'kill',
          accent: 'alert',
          text: `${mechName(get(), ev.byMechId)} destroyed ${mechName(get(), ev.mechId)}`,
        });
        break;

      case 'ComponentDestroyed':
        pushFeed(set, get, {
          kind: 'component',
          accent: 'amber',
          text: `${mechName(get(), ev.mechId)} lost ${sectionLabel(ev.section)}`,
        });
        break;

      case 'Overload':
        pushFeed(set, get, {
          kind: 'overload',
          accent: 'alert',
          text: `${mechName(get(), ev.mechId)} OVERLOAD — emergency shutdown`,
        });
        break;

      case 'SiegeEvent':
        pushFeed(set, get, {
          kind: 'siege',
          accent: 'amber',
          text: `SIEGE EVENT — round ${ev.round}. Barrage inbound, resupply dropping.`,
        });
        break;

      case 'MoveBlocked': {
        // Only the local player needs telling; a bot getting stuck is not news.
        if (!get().localMechIds.includes(ev.mechId)) break;
        const why =
          ev.reason === 'wall'
            ? 'Terrain too steep — try jump jets, or reshape the ground.'
            : ev.reason === 'edge'
              ? 'Edge of the battlefield.'
              : 'Out of actuator charge.';
        get().toast(`Movement stopped after ${ev.movedPixels}px. ${why}`, 'warn');
        break;
      }

      case 'ShieldRaised':
        pushFeed(set, get, {
          kind: 'shield',
          accent: 'cyan',
          text: `${mechName(get(), ev.mechId)} shielded — ${Math.round(ev.amount)} absorb, ${ev.turns} turn${ev.turns === 1 ? '' : 's'}`,
        });
        break;

      case 'ShieldExpired':
        pushFeed(set, get, {
          kind: 'shield',
          accent: 'amber',
          text: `${mechName(get(), ev.mechId)} shield lapsed — ${Math.round(ev.lost)} absorb wasted`,
        });
        break;

      case 'WindChanged':
        // Banner is the source of truth. Projecting a toast here raced the
        // matchState snapshot and briefly showed a different wind value.
        break;

      default:
        break;
    }
  }
}

function pushFeed(set: Set, get: Get, entry: Omit<KillFeedEntry, 'id' | 'at'>): void {
  set({
    killFeed: [
      ...get().killFeed,
      { ...entry, id: nextId(), at: performance.now() },
    ].slice(-8),
  });
}

function mechName(s: Store, id: MechId): string {
  return s.matchState?.mechs[id]?.name ?? `Unit ${id}`;
}

export function sectionLabel(section: MechSection): string {
  return section === 'legs' ? 'legs' : section === 'arms' ? 'arm mounts' : 'core';
}

export function labelForMode(mode: GameMode): string {
  return (
    {
      skirmish: 'Skirmish',
      squad: 'Squad Battle',
      siege: 'Siege',
      duel: 'Duel',
      proving: 'Proving Grounds',
    } as Record<GameMode, string>
  )[mode];
}

// Silence "assigned but never read" for the retry counter kept for future
// reconnect work without changing behaviour today.
void socketRetry;
