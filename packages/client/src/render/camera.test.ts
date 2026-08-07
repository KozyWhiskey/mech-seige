/**
 * Proves the battlefield camera actually shows the whole map.
 *
 * The right ~300px of the world used to be permanently unreachable: the canvas
 * spanned the full window with an opaque sidebar painted over it, and the camera
 * additionally zoomed onto the active mech every turn, chased projectiles, and
 * punched in on each impact. So an opponent on the right could be off-screen
 * with no way to zoom out to them. The canvas is now inset by the sidebar width
 * and `fitWorld()` is the resting view; this locks that in.
 */
import { describe, expect, it } from 'vitest';
import { Camera } from './camera';

/** Camera only ever touches `container.scale.set` / `container.position.set`. */
function stubContainer() {
  return {
    scale: { _v: 1, set(v: number) { this._v = v; } },
    position: { x: 0, y: 0, set(x: number, y: number) { this.x = x; this.y = y; } },
  };
}

function makeCamera(viewW: number, viewH: number, worldW: number, worldH: number) {
  const container = stubContainer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cam = new Camera(container as any);
  cam.setWorldBounds(worldW, worldH);
  cam.resize(viewW, viewH);
  return cam;
}

/** World-space x currently visible at the left and right edges of the viewport. */
function visibleX(cam: Camera, viewW: number) {
  return { left: cam.screenToWorldX(0), right: cam.screenToWorldX(viewW) };
}

describe('camera whole-map framing', () => {
  // 1280px window minus the 300px sidebar; maps run 1600-1920 wide.
  const VIEW_W = 980;
  const VIEW_H = 700;

  it.each([
    ['ravine-ish', 1600, 720],
    ['orbital-ish', 1920, 800],
    ['tall', 1600, 1000],
  ])('shows the full width of a %s map', (_name, worldW, worldH) => {
    const cam = makeCamera(VIEW_W, VIEW_H, worldW, worldH);
    cam.fitWorld(true);

    const { left, right } = visibleX(cam, VIEW_W);
    // Both world edges inside the viewport — nothing hidden off either side.
    expect(left).toBeLessThanOrEqual(0.5);
    expect(right).toBeGreaterThanOrEqual(worldW - 0.5);
  });

  it('keeps a mech at the far right edge on screen', () => {
    const worldW = 1600;
    const cam = makeCamera(VIEW_W, VIEW_H, worldW, 720);
    cam.fitWorld(true);
    // A mech standing 40px from the right wall — the case that was invisible
    // behind the sidebar before the canvas was inset.
    const mechX = worldW - 40;
    const sx = cam.worldToScreenX(mechX);
    expect(sx).toBeGreaterThan(0);
    expect(sx).toBeLessThan(VIEW_W);
  });

  it('holds a constant zoom across a turn — no per-shot scaling', () => {
    const cam = makeCamera(VIEW_W, VIEW_H, 1600, 720);
    cam.fitWorld(true);
    const z0 = cam.effectiveZoom;

    // Impacts are shake-only now; the zoom punch that used to fire on every
    // detonation is gone, so scale must be untouched by them.
    cam.impact(1);
    cam.update(1 / 60);
    cam.impact(0.5);
    cam.update(1 / 60);

    expect(cam.effectiveZoom).toBeCloseTo(z0, 6);
  });

  it('re-fits to the same framing after a viewport resize', () => {
    const cam = makeCamera(VIEW_W, VIEW_H, 1600, 720);
    cam.fitWorld(true);

    cam.resize(1400, 900);
    cam.fitWorld(true);

    const { left, right } = visibleX(cam, 1400);
    expect(left).toBeLessThanOrEqual(0.5);
    expect(right).toBeGreaterThanOrEqual(1600 - 0.5);
  });
});
