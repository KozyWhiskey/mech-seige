import { describe, expect, it } from 'vitest';
import { createResolutionScheduler } from './resolutionQueue';

/** A promise you can resolve by hand, so a test can hold a "playback" open. */
interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = () => res();
  });
  return { promise, resolve };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('resolution scheduler', () => {
  it('plays one at a time — a burst never overlaps', async () => {
    const started: string[] = [];
    const finished: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const gates = new Map<string, Deferred>();

    const scheduler = createResolutionScheduler<string>({
      play: async (id) => {
        started.push(id);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const gate = deferred();
        gates.set(id, gate);
        await gate.promise;
        inFlight--;
        finished.push(id);
      },
    });

    // The exact shape of the bug: three turns land in a burst, far faster than
    // any of them can animate.
    scheduler.enqueue('player');
    scheduler.enqueue('bot1');
    scheduler.enqueue('bot2');
    await tick();

    // Only the first has begun; the other two are waiting their turn.
    expect(started).toEqual(['player']);
    expect(scheduler.pending).toBe(2);

    gates.get('player')!.resolve();
    await tick();
    expect(started).toEqual(['player', 'bot1']);

    gates.get('bot1')!.resolve();
    await tick();
    expect(started).toEqual(['player', 'bot1', 'bot2']);

    gates.get('bot2')!.resolve();
    await tick();

    expect(finished).toEqual(['player', 'bot1', 'bot2']);
    // The regression guard: before serialization this would have been 3.
    expect(maxInFlight).toBe(1);
    expect(scheduler.draining).toBe(false);
  });

  it('holds the idle callback until the whole chain is done', async () => {
    const events: string[] = [];
    const gates = new Map<number, Deferred>();

    const scheduler = createResolutionScheduler<number>({
      play: async (n) => {
        const gate = deferred();
        gates.set(n, gate);
        await gate.promise;
      },
      onStart: () => events.push('start'),
      onIdle: () => events.push('idle'),
    });

    scheduler.enqueue(1);
    scheduler.enqueue(2);
    await tick();

    // `animating` maps onto this: it must stay true across the whole chain, or
    // the player can fire into the middle of a sequence of bot turns.
    expect(events).toEqual(['start']);

    gates.get(1)!.resolve();
    await tick();
    expect(events).toEqual(['start']);

    gates.get(2)!.resolve();
    await tick();
    expect(events).toEqual(['start', 'idle']);
  });

  it('lets an item enqueued mid-playback join the running drain', async () => {
    const started: number[] = [];
    const starts: number[] = [];
    const gates = new Map<number, Deferred>();

    const scheduler = createResolutionScheduler<number>({
      play: async (n) => {
        started.push(n);
        const gate = deferred();
        gates.set(n, gate);
        await gate.promise;
      },
      onStart: () => starts.push(1),
    });

    scheduler.enqueue(1);
    await tick();
    expect(started).toEqual([1]);

    // Arrives while #1 is still animating — the common case, since the AI pump
    // fires on a timer shorter than a shot's flight time.
    scheduler.enqueue(2);
    await tick();
    expect(started).toEqual([1]); // must NOT have started early

    gates.get(1)!.resolve();
    await tick();
    expect(started).toEqual([1, 2]);

    gates.get(2)!.resolve();
    await tick();
    // One drain loop for the whole chain, not one per item.
    expect(starts).toHaveLength(1);
  });

  it('keeps draining after a playback throws', async () => {
    const played: number[] = [];
    const scheduler = createResolutionScheduler<number>({
      play: async (n) => {
        played.push(n);
        if (n === 1) throw new Error('renderer hiccup');
      },
    });

    scheduler.enqueue(1);
    scheduler.enqueue(2);
    await tick();
    await tick();

    expect(played).toEqual([1, 2]);
    expect(scheduler.draining).toBe(false);
  });

  it('clear() drops what is queued without disturbing the item in flight', async () => {
    const played: number[] = [];
    const gate = deferred();
    const scheduler = createResolutionScheduler<number>({
      play: async (n) => {
        played.push(n);
        if (n === 1) await gate.promise;
      },
    });

    scheduler.enqueue(1);
    scheduler.enqueue(2);
    scheduler.enqueue(3);
    await tick();

    scheduler.clear();
    expect(scheduler.pending).toBe(0);

    gate.resolve();
    await tick();

    expect(played).toEqual([1]);
    expect(scheduler.draining).toBe(false);
  });
});
