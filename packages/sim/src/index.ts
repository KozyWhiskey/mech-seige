/**
 * @mech/sim — the deterministic simulation core.
 *
 * Everything the rest of the monorepo is allowed to touch is exported here.
 * This package imports nothing outside itself, uses no DOM or Node builtins,
 * never calls `Math.random()` or `Date.now()`, and never calls
 * `Math.sin/cos/tan/pow/sqrt` on a gameplay path.
 *
 * The headline entry points are `createMatch`, `resolveTurn` and `hashState`.
 */

export * from './types.js';
export * from './constants.js';

export * as fixed from './fixed/index.js';
export * from './fixed/index.js';

export * as rng from './rng/index.js';
export {
  createRng,
  cloneRng,
  nextU32,
  nextInt,
  nextIntInclusive,
  nextFixed01,
  nextFixedRange,
  nextBool,
  shuffle,
  pick,
} from './rng/index.js';
export type { RngResult } from './rng/index.js';

export * from './hash/index.js';
export * from './terrain/index.js';
export * from './entities/index.js';
export * from './weapons/index.js';
export * from './match/index.js';
