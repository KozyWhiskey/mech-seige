/**
 * Floating combat text. Lives in screen space (not scaled by camera zoom, so numbers stay
 * legible whether the camera is punched in or zoomed out) — world positions are projected
 * through the `Camera` every frame. Pooled `Text` objects, no per-hit allocation.
 */

import { Container, Text, TextStyle } from 'pixi.js';

import type { MechSection } from './sim-contract';
import { UI } from './palette';
import type { Camera } from './camera';

const POOL_SIZE = 24;

interface FloatingNumber {
  text: Text;
  active: boolean;
  worldX: number;
  worldY: number;
  vy: number;
  t: number;
  life: number;
}

function colorForSection(section: MechSection, wasDirect: boolean): number {
  if (wasDirect) return UI.damageDirect;
  switch (section) {
    case 'legs':
      return UI.damageLegs;
    case 'arms':
      return UI.damageArms;
    case 'torso':
    default:
      return UI.damageTorso;
  }
}

export class DamageNumberManager {
  readonly container = new Container();

  private pool: FloatingNumber[] = [];

  constructor() {
    this.container.eventMode = 'none';
    this.container.interactiveChildren = false;
    const style = new TextStyle({
      fontFamily: 'Arial, sans-serif',
      fontWeight: '800',
      fontSize: 22,
      fill: 0xffffff,
      stroke: { color: 0x000000, width: 4 },
    });
    for (let i = 0; i < POOL_SIZE; i++) {
      const text = new Text({ text: '', style: style.clone() });
      text.anchor.set(0.5, 1);
      text.visible = false;
      this.container.addChild(text);
      this.pool.push({ text, active: false, worldX: 0, worldY: 0, vy: -46, t: 0, life: 0.95 });
    }
  }

  spawnDamage(worldX: number, worldY: number, amount: number, section: MechSection, wasDirect: boolean): void {
    const n = this.pool.find((p) => !p.active) ?? this.pool[0];
    n.active = true;
    n.worldX = worldX + (Math.random() - 0.5) * 14;
    n.worldY = worldY;
    n.vy = -50 - Math.random() * 16;
    n.t = 0;
    n.life = 0.95;
    n.text.text = wasDirect ? `${Math.round(amount)}!` : `${Math.round(amount)}`;
    n.text.style.fill = colorForSection(section, wasDirect);
    n.text.scale.set(wasDirect ? 1.25 : 1);
    n.text.alpha = 1;
    n.text.visible = true;
  }

  spawnHeal(worldX: number, worldY: number, amount: number): void {
    const n = this.pool.find((p) => !p.active) ?? this.pool[0];
    n.active = true;
    n.worldX = worldX;
    n.worldY = worldY;
    n.vy = -38;
    n.t = 0;
    n.life = 1.0;
    n.text.text = `+${Math.round(amount)}`;
    n.text.style.fill = UI.heal;
    n.text.scale.set(1);
    n.text.alpha = 1;
    n.text.visible = true;
  }

  spawnLabel(worldX: number, worldY: number, label: string, color: number): void {
    const n = this.pool.find((p) => !p.active) ?? this.pool[0];
    n.active = true;
    n.worldX = worldX;
    n.worldY = worldY;
    n.vy = -30;
    n.t = 0;
    n.life = 1.1;
    n.text.text = label;
    n.text.style.fill = color;
    n.text.scale.set(1.05);
    n.text.alpha = 1;
    n.text.visible = true;
  }

  update(dt: number, camera: Camera): void {
    for (const n of this.pool) {
      if (!n.active) continue;
      n.t += dt;
      if (n.t >= n.life) {
        n.active = false;
        n.text.visible = false;
        continue;
      }
      n.worldY += n.vy * dt;
      n.vy *= 1 - Math.min(1, dt * 2.4);

      const frac = n.t / n.life;
      n.text.alpha = frac < 0.7 ? 1 : 1 - (frac - 0.7) / 0.3;

      const sx = camera.worldToScreenX(n.worldX);
      const sy = camera.worldToScreenY(n.worldY);
      n.text.position.set(Math.round(sx), Math.round(sy));
    }
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
