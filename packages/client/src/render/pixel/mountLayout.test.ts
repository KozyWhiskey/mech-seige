import { describe, expect, it } from 'vitest';
import { CHASSIS } from '@mech/content';
import { buildMountLayout, resolveAimMount } from './mountLayout';

describe('buildMountLayout', () => {
  it('maps Scout S,S,M to arm/arm/shoulder with M as default aim', () => {
    const layout = buildMountLayout('Scout', CHASSIS.scout.hardpoints);
    expect(layout.mounts).toHaveLength(3);
    expect(layout.mounts.map((m) => m.size)).toEqual(['S', 'S', 'M']);
    expect(layout.mounts.map((m) => m.role)).toEqual(['arm_fore', 'arm_back', 'shoulder']);
    const aim = layout.mounts.find((m) => m.defaultAim);
    expect(aim?.size).toBe('M');
    expect(aim?.role).toBe('shoulder');
  });

  it('maps Bulwark S,M,L with L shoulder as default aim', () => {
    const layout = buildMountLayout('Bulwark', CHASSIS.bulwark.hardpoints);
    expect(layout.mounts.map((m) => m.size)).toEqual(['S', 'M', 'L']);
    const aim = resolveAimMount(layout, null);
    expect(aim?.size).toBe('L');
    expect(aim?.role).toBe('shoulder');
  });

  it('staggers Siege dual shoulder mounts and prefers last L for aim', () => {
    const layout = buildMountLayout('Siege', CHASSIS.siege.hardpoints);
    const shoulders = layout.mounts.filter((m) => m.role === 'shoulder');
    expect(shoulders).toHaveLength(2);
    expect(shoulders[0].y).not.toBe(shoulders[1].y);
    const aim = resolveAimMount(layout, null);
    expect(aim?.size).toBe('L');
    // Last L wins ties.
    expect(aim?.index).toBe(2);
  });

  it('honours explicit aimHardpoint override', () => {
    const layout = buildMountLayout('Skirmisher', CHASSIS.skirmisher.hardpoints);
    const override = resolveAimMount(layout, 0);
    expect(override?.index).toBe(0);
    expect(override?.size).toBe('S');
  });

  it('keeps all mounts inside the canvas', () => {
    for (const c of Object.values(CHASSIS)) {
      const layout = buildMountLayout(c.className, c.hardpoints);
      for (const m of layout.mounts) {
        expect(m.x).toBeGreaterThanOrEqual(0);
        expect(m.y).toBeGreaterThanOrEqual(0);
        expect(m.x).toBeLessThan(layout.canvas.w);
        expect(m.y).toBeLessThan(layout.canvas.h);
      }
    }
  });
});
