/**
 * Match transports.
 *
 * Three implementations, one interface (`MatchTransport`, declared in @mech/protocol):
 *
 *   local   — authoritative sim in-process. Hotseat, vs-AI, Proving Grounds.
 *   net     — WebSocket to a server match room. Online play.
 *   replay  — a recorded command log, with step/play/seek. Replays and spectating.
 *
 * The match UI is written against the interface and never learns which one it got.
 * That is the seam that made "local first, online later" a swap instead of a rewrite
 * (ARCHITECTURE §5.2) — keep it clean: no transport-specific branches upstream.
 */
export type { MatchTransport, TurnResolution, MatchSnapshot } from '@mech/protocol';

export {
  createLocalTransport,
  type LocalTransport,
  type LocalTransportOptions,
} from './local.js';

export {
  createNetTransport,
  type NetTransport,
  type NetTransportOptions,
  type NetStatus,
} from './net.js';

export {
  createReplayTransport,
  type ReplayTransport,
  type ReplayTransportOptions,
} from './replay.js';

export {
  serializeState,
  deserializeState,
  makeSnapshot,
  encodeTerrainRLE,
  decodeTerrainRLE,
  rebuildColumnHeight,
} from './serialize.js';
