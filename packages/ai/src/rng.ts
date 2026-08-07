/**
 * Deterministic RNG for bot decision jitter.
 *
 * Bots must never call `Math.random()` — bot behaviour has to be byte-reproducible
 * when a replay is re-run from `{ seed, commands[] }`.
 *
 * We deliberately do NOT advance `state.rng` (the authoritative sim stream): the AI
 * runs *outside* the sim, so consuming sim randomness would desync every client that
 * replays the same command log. Instead we derive a private stream from the current
 * match rng words plus `turnIndex`/`mechId`, which is fully determined by match state
 * and therefore reproduces exactly on replay.
 *
 * The underlying generator is the same xorshift128 as `@mech/sim`'s rng module; when
 * that module exposes a raw u32 step function we use it verbatim so the two streams
 * can never drift apart.
 */
import * as Sim from '@mech/sim';
import type { MatchState, MechId, RngState } from '@mech/sim';

/**
 * Local mirror of sim/rng's Marsaglia xorshift128 step, in the mutating form the bot
 * stream wants. Used only if `@mech/sim` ever stops exporting its own step.
 */
function xorshift128(r: RngState): number {
  const x = r.a | 0;
  let t = x ^ (x << 11);
  t = t ^ (t >>> 8);
  const w = r.d | 0;
  const nw = (w ^ (w >>> 19) ^ t) >>> 0;
  r.a = r.b >>> 0;
  r.b = r.c >>> 0;
  r.c = r.d >>> 0;
  r.d = nw;
  return nw;
}

/** Mutating step over an RngState, returning a u32. */
type U32Step = (r: RngState) => number;

/**
 * Prefer the sim's own generator so the two streams can never drift apart. sim/rng is
 * written in the pure `(state) => { state, value }` style; we adapt it to a mutating
 * step here. Probed at load against a throwaway state, so an unexpected export shape
 * can never poison the stream.
 */
const simStep: U32Step | null = (() => {
  const ns = Sim as unknown as Record<string, unknown>;
  for (const name of ['nextU32', 'rngNextU32', 'nextUint32', 'randomU32']) {
    const fn = ns[name];
    if (typeof fn !== 'function') continue;
    try {
      const out = (fn as (r: RngState) => unknown)({ a: 1, b: 2, c: 3, d: 4 });
      if (typeof out === 'number' && Number.isFinite(out) && out >= 0) {
        return fn as U32Step;
      }
      if (
        out &&
        typeof out === 'object' &&
        typeof (out as { value?: unknown }).value === 'number' &&
        (out as { state?: unknown }).state
      ) {
        const pure = fn as (r: RngState) => { state: RngState; value: number };
        return (r: RngState) => {
          const res = pure(r);
          r.a = res.state.a;
          r.b = res.state.b;
          r.c = res.state.c;
          r.d = res.state.d;
          return res.value >>> 0;
        };
      }
    } catch {
      /* not the shape we want */
    }
  }
  return null;
})();

const step: U32Step = simStep ?? xorshift128;

export interface BotRng {
  /** Uniform u32. */
  u32(): number;
  /** Uniform float in [0, 1). */
  float(): number;
  /** Uniform float in [-mag, +mag]. */
  jitter(mag: number): number;
  /** Uniform integer in [0, n). */
  int(n: number): number;
  /** Pick an element deterministically. */
  pick<T>(items: readonly T[]): T;
}

function mix(h: number, v: number): number {
  h ^= v | 0;
  h = Math.imul(h, 0x01000193);
  return h | 0;
}

/**
 * Derive a private, replay-stable RNG for one bot decision.
 * Same match state + same mech => same stream, forever.
 */
export function createBotRng(state: MatchState, mechId: MechId, salt = 0): BotRng {
  const r = state.rng;
  let h = 0x811c9dc5;
  h = mix(h, r.a);
  h = mix(h, r.b);
  h = mix(h, r.c);
  h = mix(h, r.d);
  h = mix(h, state.turnIndex);
  h = mix(h, state.tick);
  h = mix(h, mechId);
  h = mix(h, salt);

  const s: RngState = {
    a: h | 1, // never all-zero
    b: mix(h, 0x9e3779b9) | 1,
    c: mix(h, 0x85ebca6b) | 1,
    d: mix(h, 0xc2b2ae35) | 1,
  };
  // Warm up so the low-entropy seed is fully diffused.
  for (let i = 0; i < 8; i++) step(s);

  const u32 = () => step(s) >>> 0;
  const float = () => u32() / 0x1_0000_0000;
  return {
    u32,
    float,
    jitter: (mag: number) => (float() * 2 - 1) * mag,
    int: (n: number) => (n <= 0 ? 0 : u32() % n),
    pick: <T,>(items: readonly T[]): T => items[u32() % items.length],
  };
}
