/**
 * Serial playback scheduler for turn resolutions.
 *
 * The authority resolves turns as fast as it likes and has no idea how long a
 * shot takes to animate — LocalTransport chain-fires every bot turn on a fixed
 * ~450ms think-delay timer, and a server can deliver a burst of resolutions on
 * reconnect. That's correct: the transport seam deliberately knows nothing about
 * rendering. Pacing playback is the presentation layer's job.
 *
 * Resolutions used to be handed straight to the renderer as they arrived, but
 * `MatchRenderer.playResolution` drops whatever is in flight to start the new
 * batch. A three-second projectile arc therefore got cut off ~450ms in by the
 * next bot's turn, and only the final shot in a chain — with nothing behind it
 * to interrupt — ever played through to impact.
 *
 * This queues them so each one animates fully before the next begins.
 */

export interface ResolutionScheduler<T> {
  /** Queue an item; starts the drain loop if it isn't already running. */
  enqueue(item: T): void;
  /** Drop everything still queued. Does not interrupt the item already playing. */
  clear(): void;
  /** Items waiting, excluding the one currently playing. */
  readonly pending: number;
  readonly draining: boolean;
}

export interface ResolutionSchedulerOptions<T> {
  /** Plays one item to completion. Rejections are swallowed so one bad frame can't wedge the queue. */
  play: (item: T) => Promise<void>;
  /** Fired when the queue goes from idle to draining. */
  onStart?: () => void;
  /** Fired once the queue is genuinely empty and nothing is playing. */
  onIdle?: () => void;
}

export function createResolutionScheduler<T>(
  options: ResolutionSchedulerOptions<T>,
): ResolutionScheduler<T> {
  const queue: T[] = [];
  let draining = false;

  async function drain(): Promise<void> {
    draining = true;
    options.onStart?.();
    try {
      // Re-checks `queue.length` each pass, so anything enqueued *during* a
      // playback joins this same drain rather than spawning a second loop.
      while (queue.length > 0) {
        const next = queue.shift() as T;
        try {
          await options.play(next);
        } catch {
          /* a renderer hiccup must never wedge the turn loop */
        }
      }
    } finally {
      draining = false;
      options.onIdle?.();
    }
  }

  return {
    enqueue(item: T): void {
      queue.push(item);
      if (!draining) void drain();
    },
    clear(): void {
      queue.length = 0;
    },
    get pending(): number {
      return queue.length;
    },
    get draining(): boolean {
      return draining;
    },
  };
}
