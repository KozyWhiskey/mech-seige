/**
 * PixelBuffer → Pixi Texture with nearest-neighbour scale mode.
 */

import { Texture } from 'pixi.js';
import type { PixelBuffer } from './buffer';

/** Create or replace a nearest-neighbour texture from a pixel buffer. */
export function textureFromBuffer(buf: PixelBuffer, existing?: Texture | null): Texture {
  const canvas = buf.toCanvas();
  if (existing && !existing.destroyed) {
    existing.destroy(true);
  }

  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  // Prevent mip blur on scale-up.
  if ('autoGenerateMipmaps' in texture.source) {
    (texture.source as { autoGenerateMipmaps: boolean }).autoGenerateMipmaps = false;
  }
  return texture;
}

/** Offscreen canvas paint for hangar / DOM (integer scale). */
export function paintBufferToCanvas(
  buf: PixelBuffer,
  scale: number,
  dest?: HTMLCanvasElement,
): HTMLCanvasElement {
  const c = dest ?? document.createElement('canvas');
  c.width = buf.w * scale;
  c.height = buf.h * scale;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const src = buf.toCanvas();
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
