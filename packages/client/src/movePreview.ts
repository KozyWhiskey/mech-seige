/**
 * Client-side preview of queued walk / jump, using the sim's own `moveMech` /
 * `jumpMech` against a cloned mech. Terrain is read-only (settle never carves),
 * so the authoritative MatchState cannot diverge from this preview.
 */
import {
  cloneMech,
  FIXED_ONE,
  jumpMech,
  moveMech,
  type ContentBundle,
  type MatchState,
  type MechId,
  type MoveBlockReason,
  type SimEvent,
} from '@mech/sim';

export interface MovePreview {
  /** Feet position in world pixels after the queued intent. */
  x: number;
  y: number;
  /** First MoveBlocked reason encountered, if any. */
  blocked: MoveBlockReason | null;
  movedPixels: number;
  jumped: boolean;
}

/**
 * Simulate the aim draft's movement against current terrain. Returns null when
 * there is nothing to preview (no moves, no jump) or the mech/chassis is missing.
 */
export function previewTurnMovement(
  state: MatchState,
  mechId: MechId,
  moves: readonly { dir: -1 | 1; ticks: number }[],
  jump: boolean,
  content: ContentBundle,
): MovePreview | null {
  if (moves.length === 0 && !jump) return null;
  const src = state.mechs[mechId];
  if (!src?.alive) return null;
  const chassis = content.chassis[src.chassisId];
  if (!chassis) return null;

  const mech = cloneMech(src);
  const events: SimEvent[] = [];
  let movedPixels = 0;
  let blocked: MoveBlockReason | null = null;

  for (const mv of moves) {
    if (!mv || (mv.dir !== -1 && mv.dir !== 1)) continue;
    const ticks = Math.max(0, Math.min(1000, Math.round(mv.ticks)));
    if (ticks <= 0) continue;
    const before = events.length;
    movedPixels += moveMech(state.terrain, mech, chassis, mv.dir, ticks, state.gravity, events);
    for (let i = before; i < events.length; i++) {
      const ev = events[i];
      if (ev.t === 'MoveBlocked') {
        blocked = ev.reason;
        break;
      }
    }
    if (blocked || !mech.alive) break;
  }

  let jumped = false;
  if (jump && mech.alive && !blocked) {
    jumped = jumpMech(state.terrain, mech, chassis, state.gravity, events);
  }

  return {
    x: Math.round(mech.x / FIXED_ONE),
    y: Math.round(mech.y / FIXED_ONE),
    blocked,
    movedPixels,
    jumped,
  };
}
