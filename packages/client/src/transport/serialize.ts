/**
 * MatchState <-> MatchSnapshot conversion.
 *
 * `MatchSnapshot` exists because the terrain mask is 2 MB of `Uint8Array` and JSON is
 * a terrible container for it. We ship run-length pairs instead (the same encoding the
 * map compiler emits) and rebuild the column-height cache on the receiving side rather
 * than transmitting it — it is derived data, and sending derived data is how caches go
 * stale on the wire.
 *
 * Used by every transport: Local produces snapshots for the UI, Net consumes them from
 * the server, Replay produces them while scrubbing.
 */
import type { MatchSnapshot, SerializedMatchState } from '@mech/protocol';
import type { MatchState, TerrainState } from '@mech/sim';

/** Flat `[material, runLength, ...]` in row-major order. */
export function encodeTerrainRLE(terrain: TerrainState): number[] {
  const { solid } = terrain;
  const runs: number[] = [];
  if (solid.length === 0) return runs;

  let current = solid[0];
  let length = 1;
  for (let i = 1; i < solid.length; i++) {
    const v = solid[i];
    if (v === current) {
      length++;
    } else {
      runs.push(current, length);
      current = v;
      length = 1;
    }
  }
  runs.push(current, length);
  return runs;
}

export function decodeTerrainRLE(width: number, height: number, runs: number[]): TerrainState {
  const solid = new Uint8Array(width * height);
  let offset = 0;
  for (let i = 0; i + 1 < runs.length; i += 2) {
    const material = runs[i];
    const length = runs[i + 1];
    if (material !== 0) solid.fill(material, offset, Math.min(offset + length, solid.length));
    offset += length;
  }
  return { width, height, solid, columnHeight: rebuildColumnHeight(width, height, solid) };
}

/** Topmost solid y per column, or `height` when the column is empty. */
export function rebuildColumnHeight(
  width: number,
  height: number,
  solid: Uint8Array,
): Int32Array {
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
  return columnHeight;
}

export function serializeState(state: MatchState): SerializedMatchState {
  const { terrain, ...rest } = state;
  return {
    ...structuredClone(rest),
    terrain: {
      width: terrain.width,
      height: terrain.height,
      runs: encodeTerrainRLE(terrain),
    },
  } as SerializedMatchState;
}

export function deserializeState(serialized: SerializedMatchState): MatchState {
  const { terrain, ...rest } = serialized;
  return {
    ...(structuredClone(rest) as Omit<MatchState, 'terrain'>),
    terrain: decodeTerrainRLE(terrain.width, terrain.height, terrain.runs),
  };
}

export function makeSnapshot(matchId: string, state: MatchState): MatchSnapshot {
  return { matchId, turnIndex: state.turnIndex, state: serializeState(state) };
}
