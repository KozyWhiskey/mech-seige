import type { MapDef, MapDefId } from '@mech/sim';

import { canyon } from './canyon.js';
import { craterField } from './crater_field.js';
import { dunes } from './dunes.js';
import { foundry } from './foundry.js';
import { industrial } from './industrial.js';
import { orbitalPlatform } from './orbital_platform.js';
import { ravine } from './ravine.js';
import { scrapyard } from './scrapyard.js';

export { buildCanyon } from './canyon.js';
export { buildCraterField } from './crater_field.js';
export { buildDunes } from './dunes.js';
export { buildFoundry } from './foundry.js';
export { buildIndustrial } from './industrial.js';
export { buildOrbitalPlatform } from './orbital_platform.js';
export { buildRavine } from './ravine.js';
export { buildScrapyard } from './scrapyard.js';
export * from './terrain.js';

export const MAPS = {
  ravine,
  industrial,
  dunes,
  scrapyard,
  orbital_platform: orbitalPlatform,
  canyon,
  foundry,
  crater_field: craterField,
} satisfies Record<MapDefId, MapDef>;

export type MapId = keyof typeof MAPS;

export const MAP_LIST: readonly MapDef[] = Object.values(MAPS);
export const MAP_IDS = Object.keys(MAPS) as MapId[];
