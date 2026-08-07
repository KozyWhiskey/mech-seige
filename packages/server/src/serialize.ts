/**
 * MatchState <-> SerializedMatchState.
 *
 * The only non-JSON parts of MatchState are the two typed arrays inside
 * `terrain`. `solid` is run-length encoded (a 2 MB mask collapses to a few KB
 * for typical maps) and `columnHeight` is a pure derivation of `solid`, so it
 * is dropped on the wire and rebuilt on receipt.
 */
import type { MatchState, TerrainState } from '@mech/sim';
import type { SerializedMatchState } from '@mech/protocol';

/** Flat `[material, runLength, ...]` in row-major order. */
export function encodeTerrainRuns(solid: Uint8Array): number[] {
  const runs: number[] = [];
  if (solid.length === 0) return runs;
  let current = solid[0];
  let len = 1;
  for (let i = 1; i < solid.length; i++) {
    const v = solid[i];
    if (v === current) {
      len++;
    } else {
      runs.push(current, len);
      current = v;
      len = 1;
    }
  }
  runs.push(current, len);
  return runs;
}

export function decodeTerrainRuns(runs: number[], expectedLength: number): Uint8Array {
  const out = new Uint8Array(expectedLength);
  let offset = 0;
  for (let i = 0; i + 1 < runs.length; i += 2) {
    const material = runs[i];
    const len = runs[i + 1];
    if (len <= 0) continue;
    const end = Math.min(offset + len, expectedLength);
    if (material !== 0) out.fill(material, offset, end);
    offset = end;
    if (offset >= expectedLength) break;
  }
  return out;
}

/** Topmost solid y per column, or `height` when the column is empty. */
export function rebuildColumnHeight(
  solid: Uint8Array,
  width: number,
  height: number,
): Int32Array {
  const out = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    let found = height;
    for (let y = 0; y < height; y++) {
      if (solid[y * width + x] !== 0) {
        found = y;
        break;
      }
    }
    out[x] = found;
  }
  return out;
}

export function serializeTerrain(t: TerrainState): {
  width: number;
  height: number;
  runs: number[];
} {
  return { width: t.width, height: t.height, runs: encodeTerrainRuns(t.solid) };
}

export function deserializeTerrain(t: {
  width: number;
  height: number;
  runs: number[];
}): TerrainState {
  const solid = decodeTerrainRuns(t.runs, t.width * t.height);
  return {
    width: t.width,
    height: t.height,
    solid,
    columnHeight: rebuildColumnHeight(solid, t.width, t.height),
  };
}

/**
 * Structured-clone-safe wire form. Everything outside `terrain` is already
 * plain JSON, so a shallow spread plus a deep clone of the mutable arrays is
 * enough — and cheaper than a full structuredClone of a 2 MB state.
 */
export function serializeMatchState(state: MatchState): SerializedMatchState {
  const { terrain, ...rest } = state;
  return {
    ...(JSON.parse(JSON.stringify(rest)) as Omit<MatchState, 'terrain'>),
    terrain: serializeTerrain(terrain),
  };
}

export function deserializeMatchState(s: SerializedMatchState): MatchState {
  const { terrain, ...rest } = s;
  return {
    ...(JSON.parse(JSON.stringify(rest)) as Omit<MatchState, 'terrain'>),
    terrain: deserializeTerrain(terrain),
  };
}
