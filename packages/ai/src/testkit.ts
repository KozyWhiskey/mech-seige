/**
 * Headless match harness for the AI tests and the balance work that follows.
 *
 * This is the payoff described in ARCHITECTURE §1: because the sim is pure and needs
 * no renderer, a full match is a `for` loop in a Node process. `runHeadlessMatch` is
 * the same loop the nightly balance harness will use — the AI tests are the first
 * consumer, and the first real balance datapoint.
 */
import { createMatch, resolveTurn } from '@mech/sim';
import type {
  AiTier,
  ContentBundle,
  Loadout,
  MatchSetup,
  MatchState,
  MechId,
  TurnCommand,
} from '@mech/sim';
import { createBotController, type BotController } from './controller.js';
import { validateBotCommand } from './loadout.js';

export interface HeadlessParticipant {
  name: string;
  team: number;
  loadout: Loadout;
  aiTier: AiTier | null;
}

export function makeSetup(
  participants: HeadlessParticipant[],
  seed: number,
  overrides: Partial<MatchSetup['config']> = {},
): MatchSetup {
  return {
    config: {
      mode: 'skirmish',
      mapId: 'ravine',
      seed,
      turnTimeTicks: 20 * 60,
      delayEnabled: false,
      siegeEventInterval: 8,
      friendlyFire: false,
      ...overrides,
    },
    participants,
  };
}

export interface HeadlessResult {
  winnerIds: MechId[];
  winningTeam: number | null;
  turns: number;
  /** Reason the loop stopped. `elimination` etc. come from the sim. */
  reason: string;
  state: MatchState;
  commandLog: TurnCommand[];
  /** Commands that failed structural validation — must always be zero. */
  invalidCommands: { command: TurnCommand; reason: string }[];
  damageByMech: number[];
}

export interface HeadlessOptions {
  maxTurns?: number;
  /** Validate every bot command against the authority's rules. Default true. */
  validate?: boolean;
  onTurn?: (state: MatchState, command: TurnCommand) => void;
}

/** Run a match to completion with every mech driven by its declared AI tier. */
export function runHeadlessMatch(
  setup: MatchSetup,
  content: ContentBundle,
  options: HeadlessOptions = {},
): HeadlessResult {
  const maxTurns = options.maxTurns ?? 400;
  const validate = options.validate ?? true;

  let state = createMatch(setup, content);
  const controllers = new Map<AiTier, BotController>();
  const controllerFor = (tier: AiTier): BotController => {
    let c = controllers.get(tier);
    if (!c) {
      c = createBotController(tier);
      controllers.set(tier, c);
    }
    return c;
  };

  const commandLog: TurnCommand[] = [];
  const invalidCommands: HeadlessResult['invalidCommands'] = [];
  let turns = 0;

  while (state.phase !== 'ended' && turns < maxTurns) {
    const mechId = state.activeMechId;
    const mech = state.mechs[mechId];
    const tier: AiTier = mech?.aiTier ?? 'regular';

    const command = controllerFor(tier).chooseCommand(state, mechId, content);

    if (validate) {
      const reason = validateBotCommand(state, command, content);
      if (reason) invalidCommands.push({ command, reason });
    }

    commandLog.push(command);
    options.onTurn?.(state, command);

    let next: MatchState;
    try {
      next = resolveTurn(state, command, content).state;
    } catch (err) {
      invalidCommands.push({
        command,
        reason: `sim rejected: ${err instanceof Error ? err.message : String(err)}`,
      });
      // Fall back to a pass so a single bad command can't hang the harness.
      next = resolveTurn(state, { ...command, passed: true, moves: [] }, content).state;
    }

    // Guard against a sim that fails to advance — an infinite loop in CI is worse
    // than a failed assertion.
    if (next.turnIndex === state.turnIndex && next.tick === state.tick) {
      state = next;
      break;
    }
    state = next;
    turns++;
  }

  return {
    winnerIds: state.result?.winnerIds ?? [],
    winningTeam: state.result?.winningTeam ?? null,
    turns,
    reason: state.result?.reason ?? (turns >= maxTurns ? 'turn-cap' : 'unfinished'),
    state,
    commandLog,
    invalidCommands,
    damageByMech: state.mechs.map((m) => m.stats.damageDealt),
  };
}

/** A balanced, mixed-family loadout — the intended optimum per GDD §5.2. */
export function mixedLoadout(chassisId: string, content: ContentBundle): Loadout {
  const chassis = content.chassis[chassisId];
  const slots = chassis?.hardpoints ?? ['S', 'M', 'M'];
  const preference: Record<string, string[]> = {
    S: ['autocannon', 'pulse_laser', 'srm_pod'],
    M: ['mortar', 'ppc', 'lrm_swarm'],
    L: ['siege_cannon', 'beam_lance', 'breach_missile'],
  };
  const hardpoints = slots.map((slot, i) => {
    const options = preference[slot] ?? preference.M;
    return options[i % options.length] ?? null;
  });
  return { chassisId, hardpoints };
}
