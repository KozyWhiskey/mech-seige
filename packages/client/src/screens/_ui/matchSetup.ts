/**
 * Client-side helpers for assembling a `MatchSetup` before a local transport
 * exists. None of this is simulation logic — it only decides *what* to ask
 * the sim to build (mode, map, participants). Randomness here is cosmetic
 * (AI callsigns, filler loadouts) and never touches `@mech/sim` internals.
 */
import { TICKS_PER_SECOND } from '@mech/sim';
import type {
  AiTier,
  ChassisDefId,
  ContentBundle,
  GameMode,
  Loadout,
  MapDefId,
  MatchConfig,
  MatchSetup,
} from '@mech/sim';

const AI_CALLSIGNS = [
  'VULTURE', 'RUSTBACK', 'SLAG', 'CINDER', 'HOLLOW', 'GRIMWALL',
  'ASHEN', 'BREAKER', 'FAULTLINE', 'CROWBAR', 'SCRAPHEAP', 'DUSTOFF',
];

export function aiName(seed: number): string {
  return AI_CALLSIGNS[seed % AI_CALLSIGNS.length];
}

const RANK = { S: 0, M: 1, L: 2 } as const;

/** A filler build for a mech nobody configured by hand (AI, hotseat co-pilots). */
export function randomLoadout(content: ContentBundle): Loadout {
  const chassisIds = Object.keys(content.chassis);
  const chassisId: ChassisDefId = chassisIds[Math.floor(Math.random() * chassisIds.length)];
  const chassis = content.chassis[chassisId];
  const allWeapons = Object.values(content.weapons);
  const hardpoints = chassis.hardpoints.map((slot) => {
    const fits = allWeapons.filter((w) => RANK[w.slot] <= RANK[slot]);
    if (!fits.length) return null;
    return fits[Math.floor(Math.random() * fits.length)].id;
  });
  return { chassisId, hardpoints };
}

export function buildConfig(
  mode: GameMode,
  mapId: MapDefId,
  overrides?: Partial<MatchConfig>,
): MatchConfig {
  return {
    mode,
    mapId,
    seed: Math.floor(Math.random() * 0x7fffffff),
    turnTimeTicks: 20 * TICKS_PER_SECOND,
    delayEnabled: mode !== 'skirmish' && mode !== 'proving',
    siegeEventInterval: mode === 'siege' ? 4 : 0,
    friendlyFire: mode === 'squad' || mode === 'siege',
    ...overrides,
  };
}

export interface QuickMatchParams {
  mode: GameMode;
  mapId: MapDefId;
  opponents: number;
  aiTier: AiTier;
}

/** One human (the pilot) plus N AI opponents. FFA gets a team each; Squad splits 1 vs N. */
export function quickMatchSetup(
  content: ContentBundle,
  params: QuickMatchParams,
  playerName: string,
  playerLoadout: Loadout,
): MatchSetup {
  const mapId = params.mapId || Object.keys(content.maps)[0];
  const config = buildConfig(params.mode, mapId);
  const participants: MatchSetup['participants'] = [
    { name: playerName || 'PILOT', team: 0, loadout: playerLoadout, aiTier: null },
  ];
  for (let i = 0; i < params.opponents; i++) {
    const team = params.mode === 'squad' || params.mode === 'siege' ? 1 : i + 1;
    participants.push({
      name: aiName(i),
      team,
      loadout: randomLoadout(content),
      aiTier: params.aiTier,
    });
  }
  return { config, participants };
}

/** Every seat is a human, taking turns on the same machine. */
export function hotseatSetup(
  content: ContentBundle,
  mode: GameMode,
  mapId: MapDefId,
  players: number,
  playerLoadout: Loadout,
): MatchSetup {
  const config = buildConfig(mode, mapId);
  const participants: MatchSetup['participants'] = Array.from({ length: players }, (_, i) => ({
    name: `PILOT ${i + 1}`,
    team: mode === 'squad' ? i % 2 : i,
    loadout: i === 0 ? playerLoadout : randomLoadout(content),
    aiTier: null,
  }));
  return { config, participants };
}

// ---------------------------------------------------------------------------
// Proving Grounds — eight scripted 1-system scenarios (GDD §6)
// ---------------------------------------------------------------------------

export interface Scenario {
  id: string;
  index: string;
  system: string;
  title: string;
  blurb: string;
  aiTier: AiTier;
}

export const SCENARIOS: Scenario[] = [
  { id: 'arc', index: 'PG1', system: 'Arc', title: 'Reading the arc', blurb: 'Power and angle alone — flat range, no wind.', aiTier: 'recruit' },
  { id: 'wind', index: 'PG2', system: 'Wind', title: 'Fighting the wind', blurb: 'Same shot, a gauge you now have to respect.', aiTier: 'recruit' },
  { id: 'heat', index: 'PG3', system: 'Heat', title: 'The redline', blurb: 'Fire fast enough and the mech shuts itself off.', aiTier: 'recruit' },
  { id: 'components', index: 'PG4', system: 'Components', title: 'Legs, core, arms', blurb: 'Aim for a section, not just a silhouette.', aiTier: 'regular' },
  { id: 'terrain', index: 'PG5', system: 'Terrain', title: 'The map is a weapon', blurb: 'Craters, cover, and collapsing footing.', aiTier: 'regular' },
  { id: 'delay', index: 'PG6', system: 'Delay', title: 'The turn queue', blurb: 'Cycle cost decides who acts next, not who went last.', aiTier: 'regular' },
  { id: 'utility', index: 'PG7', system: 'Utility', title: 'Repair, shield, reshape', blurb: 'Not every hardpoint is meant to deal damage.', aiTier: 'veteran' },
  { id: 'siege', index: 'PG8', system: 'Siege', title: 'Under barrage', blurb: 'Everything at once, on the clock.', aiTier: 'veteran' },
];

export function scenarioSetup(
  content: ContentBundle,
  scenario: Scenario,
  playerLoadout: Loadout,
): MatchSetup {
  const mapId = Object.keys(content.maps)[0];
  const config = buildConfig('proving', mapId, {
    delayEnabled: scenario.id === 'delay' || scenario.id === 'siege',
    siegeEventInterval: scenario.id === 'siege' ? 2 : 0,
  });
  return {
    config,
    participants: [
      { name: 'PILOT', team: 0, loadout: playerLoadout, aiTier: null },
      { name: aiName(scenario.id.length), team: 1, loadout: randomLoadout(content), aiTier: scenario.aiTier },
    ],
  };
}
