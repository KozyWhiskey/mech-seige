/**
 * Terrain layer — CPU mirror of `TerrainState.solid` + one textured quad on the GPU.
 *
 * Performance contract (ARCHITECTURE §8: "terrain dirty-rect upload < 2 ms"):
 *   - the 2 MB mask is uploaded in full exactly once, on `setState`, and only when the
 *     bytes actually changed;
 *   - every deformation during a resolution marks a dirty rect and uploads ONLY that rect
 *     via `texSubImage2D` with `UNPACK_ROW_LENGTH` pointing into the big array, so there is
 *     no staging copy and no per-frame full re-upload, ever;
 *   - rects accumulated within one frame are merged before upload.
 *
 * The renderer keeps its own mirror rather than pointing at `state.terrain.solid` because
 * `playResolution` animates deformations that the authoritative state has *already* applied
 * — the mirror is the "as presented" board, the state is the "as resolved" board.
 */

import { BufferImageSource, Container, Geometry, GlProgram, Mesh, Shader, Texture } from 'pixi.js';
import type { Renderer, TextureSource, WebGLRenderer } from 'pixi.js';

import { deformCircle } from '@mech/sim';

import { Material, MATERIAL_COUNT, type TerrainState } from '../sim-contract';
import { MATERIALS } from '../palette';
import { TERRAIN_FRAG, TERRAIN_VERT } from './terrainShader';

const PALETTE_W = 8;
const PALETTE_H = 4;
const MAX_TRACKED_RECTS = 12;

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Tally of what a deformation destroyed, used to tint debris particles. */
export interface CarveResult {
  removed: number;
  /** Material id that contributed the most removed pixels, or Air if nothing broke. */
  dominant: number;
  /** Per-material removed pixel counts, indexed by material id. Reused — copy if retained. */
  counts: Int32Array;
}

export class TerrainLayer {
  readonly container = new Container();

  width = 0;
  height = 0;

  /** The "as presented" material mask. One byte per pixel, row-major, y=0 at top. */
  private mirror: Uint8Array = new Uint8Array(0);
  /** Topmost solid y per column, maintained incrementally on carve. */
  private columnHeight: Int32Array = new Int32Array(0);

  private source: TextureSource | null = null;
  private texture: Texture | null = null;
  private paletteSource: TextureSource | null = null;
  // PixiJS's bare `Mesh` type parameter default is `<MeshGeometry, TextureShader>`,
  // but a custom terrain shader is a plain `Geometry`/`Shader` pair — a standard
  // Pixi v8 pattern for custom meshes, just narrower than the bare type default.
  private mesh: Mesh<Geometry, Shader> | null = null;
  private shader: Shader | null = null;
  private geometry: Geometry | null = null;

  private renderer: Renderer | null = null;

  private dirty: Rect[] = [];
  private dirtyAll = false;

  private readonly carveCounts = new Int32Array(MATERIAL_COUNT);
  private readonly carveResult: CarveResult = {
    removed: 0,
    dominant: Material.Air,
    counts: this.carveCounts,
  };

  private time = 0;

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  attach(renderer: Renderer): void {
    this.renderer = renderer;
    // A terrain may have been set before the renderer existed; build now.
    if (!this.source && this.width > 0 && this.height > 0) {
      this.buildGpu();
      this.dirtyAll = true;
    }
  }

  /**
   * (Re)builds GPU resources for a terrain of the given dimensions and copies in the mask.
   * Cheap to call every `setState`: if dimensions are unchanged it reuses the texture.
   *
   * GPU construction is deferred until a renderer is attached. The mask is the
   * layer's real state — carve/settle/column bookkeeping all operate on it — and
   * it is worth being able to exercise that without a WebGL context. Building
   * the shader eagerly also meant `setTerrain` reached for `document` before
   * anything had asked it to draw.
   */
  setTerrain(terrain: TerrainState): void {
    const { width, height } = terrain;

    if (width !== this.width || height !== this.height || (this.renderer && !this.source)) {
      this.disposeGpu();
      this.width = width;
      this.height = height;
      this.mirror = new Uint8Array(width * height);
      this.columnHeight = new Int32Array(width);
      if (this.renderer) this.buildGpu();
    }

    // Copy in and detect whether anything actually changed, so an idle `setState` is free.
    const src = terrain.solid;
    const dst = this.mirror;
    const n = Math.min(src.length, dst.length);
    let changed = false;
    for (let i = 0; i < n; i++) {
      if (dst[i] !== src[i]) {
        dst[i] = src[i];
        changed = true;
      }
    }

    if (terrain.columnHeight && terrain.columnHeight.length === width) {
      this.columnHeight.set(terrain.columnHeight);
    } else {
      this.rebuildAllColumns();
    }

    if (changed) this.dirtyAll = true;
  }

  private buildGpu(): void {
    const source = new BufferImageSource({
      resource: this.mirror,
      width: this.width,
      height: this.height,
      format: 'r8unorm',
      scaleMode: 'nearest',
      addressMode: 'clamp-to-edge',
      autoGenerateMipmaps: false,
      alphaMode: 'no-premultiply-alpha',
    });
    this.source = source;
    this.texture = new Texture({ source });

    this.paletteSource = this.buildPaletteSource();

    const positions = new Float32Array([0, 0, this.width, 0, this.width, this.height, 0, this.height]);
    const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
    const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);

    // Local consts, not direct `this.x` assignment-then-read: TS doesn't
    // narrow `this.field` across statements the way it narrows locals, so
    // passing `this.geometry`/`this.shader` straight into `new Mesh(...)`
    // two lines after assigning them still types as `T | null`.
    const geometry = new Geometry({
      attributes: {
        aPosition: { buffer: positions, format: 'float32x2', stride: 8, offset: 0 },
        aUV: { buffer: uvs, format: 'float32x2', stride: 8, offset: 0 },
      },
      indexBuffer: indices,
    });

    const shader = new Shader({
      glProgram: GlProgram.from({
        name: 'mech-terrain',
        vertex: TERRAIN_VERT,
        fragment: TERRAIN_FRAG,
      }),
      resources: {
        uTexture: source,
        uSampler: source.style,
        uPalette: this.paletteSource,
        uPaletteSampler: this.paletteSource.style,
        terrainUniforms: {
          uTerrainSize: { type: 'vec2<f32>', value: new Float32Array([this.width, this.height]) },
          uPaletteSize: { type: 'vec2<f32>', value: new Float32Array([PALETTE_W, PALETTE_H]) },
          uTime: { type: 'f32', value: 0 },
        },
      },
    });

    this.geometry = geometry;
    this.shader = shader;
    this.mesh = new Mesh({ geometry, shader });
    this.mesh.cullable = false;
    this.container.addChild(this.mesh);

    this.dirtyAll = true;
  }

  private buildPaletteSource(): TextureSource {
    const data = new Uint8Array(PALETTE_W * PALETTE_H * 4);
    const put = (col: number, row: number, r: number, g: number, b: number, a = 255) => {
      const o = (row * PALETTE_W + col) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = a;
    };
    for (let m = 0; m < MATERIAL_COUNT; m++) {
      const p = MATERIALS[m] ?? MATERIALS[Material.Dirt];
      put(m, 0, (p.base >> 16) & 255, (p.base >> 8) & 255, p.base & 255);
      put(m, 1, (p.deep >> 16) & 255, (p.deep >> 8) & 255, p.deep & 255);
      put(m, 2, (p.edge >> 16) & 255, (p.edge >> 8) & 255, p.edge & 255);
      put(m, 3, Math.round(p.strata * 255), Math.round(p.grain * 255), 0);
    }
    return new BufferImageSource({
      resource: data,
      width: PALETTE_W,
      height: PALETTE_H,
      format: 'rgba8unorm',
      scaleMode: 'nearest',
      addressMode: 'clamp-to-edge',
      autoGenerateMipmaps: false,
      alphaMode: 'no-premultiply-alpha',
    });
  }

  private disposeGpu(): void {
    this.mesh?.destroy();
    this.mesh = null;
    this.geometry?.destroy();
    this.geometry = null;
    this.shader?.destroy();
    this.shader = null;
    this.texture?.destroy();
    this.texture = null;
    this.source?.destroy();
    this.source = null;
    this.paletteSource?.destroy();
    this.paletteSource = null;
    this.container.removeChildren();
  }

  destroy(): void {
    this.disposeGpu();
    this.container.destroy({ children: true });
    this.renderer = null;
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  materialAt(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return Material.Air;
    return this.mirror[(y | 0) * this.width + (x | 0)];
  }

  isSolid(x: number, y: number): boolean {
    return this.materialAt(x, y) !== Material.Air;
  }

  /** Topmost solid y for a column, or `height` when the column is empty. */
  groundY(x: number): number {
    const cx = x | 0;
    if (cx < 0 || cx >= this.width) return this.height;
    return this.columnHeight[cx];
  }

  private rebuildColumn(cx: number): void {
    const W = this.width;
    const H = this.height;
    const m = this.mirror;
    let y = 0;
    for (; y < H; y++) {
      if (m[y * W + cx] !== Material.Air) break;
    }
    this.columnHeight[cx] = y;
  }

  private rebuildAllColumns(): void {
    for (let x = 0; x < this.width; x++) this.rebuildColumn(x);
  }

  // -------------------------------------------------------------------------
  // Deformation
  // -------------------------------------------------------------------------

  /**
   * Carves a circular crater. Bedrock is indestructible (it is the map floor/border).
   * Returns the material tally so the VFX layer can colour debris by what it destroyed.
   * The returned object is reused between calls.
   */
  /**
   * `budget` is `TerrainDeformed.budget` — the radius the authority *requested*,
   * not the one it achieved.
   *
   * This used to carve a plain jittered disc with no material model at all,
   * while the sim spends `1/resistance` of its ray budget per pixel and stops
   * dead at bedrock. On rock and concrete maps the presentation dug up to twice
   * the correct area (25k pixels of disagreement on a single breach shot): the
   * player read a sightline off a crater that did not exist, and half a second
   * later the end-of-turn resync snapped the wall back into place.
   *
   * Running the authority's own `deformCircle` over the mirror removes the
   * divergence entirely rather than approximating it. It costs about the same —
   * the settle dominates either way, and both sides now share one settle budget.
   */
  carveCircle(cx: number, cy: number, budget: number): CarveResult {
    const W = this.width;
    const H = this.height;
    const before = this.mirror.slice();

    const view: TerrainState = {
      width: W,
      height: H,
      solid: this.mirror,
      columnHeight: this.columnHeight,
    };
    const res = deformCircle(view, cx, cy, Math.max(1, budget), 1);

    this.carveCounts.fill(0);
    let removed = 0;
    if (res.changed) {
      // Tally what was destroyed so debris particles take the right colour.
      const r = Math.max(1, res.reach) + 2;
      const x0 = Math.max(0, Math.floor(cx - r));
      const x1 = Math.min(W - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r));
      const y1 = Math.min(H - 1, Math.ceil(cy + r));
      for (let y = y0; y <= y1; y++) {
        const row = y * W;
        for (let x = x0; x <= x1; x++) {
          const i = row + x;
          const was = before[i];
          if (was === Material.Air || this.mirror[i] !== Material.Air) continue;
          this.carveCounts[was]++;
          removed++;
        }
      }
      // Powder can fall the full column; upload the expanded vertical span.
      this.markDirty(res.minX, 0, res.maxX - res.minX + 1, H);
    }

    let dominant: Material = Material.Air;
    let best = 0;
    for (let i = 1; i < MATERIAL_COUNT; i++) {
      if (this.carveCounts[i] > best) {
        best = this.carveCounts[i];
        dominant = i;
      }
    }
    this.carveResult.removed = removed;
    this.carveResult.dominant = dominant;
    return this.carveResult;
  }

  /**
   * Fills a rect with a material (Terraformer). `fraction` 0..1 fills from the bottom up so
   * the wall can be animated rising out of the ground.
   */
  addRect(x: number, y: number, w: number, h: number, material: number, fraction = 1): void {
    const W = this.width;
    const H = this.height;
    const m = this.mirror;
    const x0 = Math.max(0, Math.floor(x));
    const x1 = Math.min(W - 1, Math.floor(x + w - 1));
    const yBottom = Math.min(H - 1, Math.floor(y + h - 1));
    const filled = Math.max(0, Math.round(h * Math.max(0, Math.min(1, fraction))));
    const y0 = Math.max(0, yBottom - filled + 1);
    if (x1 < x0 || yBottom < y0 || filled === 0) return;

    let touched = false;
    for (let yy = y0; yy <= yBottom; yy++) {
      const row = yy * W;
      for (let xx = x0; xx <= x1; xx++) {
        // Overwrite anything but bedrock, matching the authority's `addRect`.
        // Filling only Air meant a slab straddling the surface line wrote 520 of
        // its 1144 pixels here versus all 1144 in the sim, so the riser animated
        // as a hollow shell over the existing ground and then popped solid at
        // the end-of-turn resync.
        const i = row + xx;
        if (m[i] === Material.Bedrock || m[i] === material) continue;
        m[i] = material;
        touched = true;
      }
    }
    if (!touched) return;
    for (let xx = x0; xx <= x1; xx++) this.rebuildColumn(xx);
    this.markDirty(x0, y0, x1 - x0 + 1, yBottom - y0 + 1);
  }

  // -------------------------------------------------------------------------
  // Dirty rect tracking + upload
  // -------------------------------------------------------------------------

  markDirty(x: number, y: number, w: number, h: number): void {
    if (this.dirtyAll) return;
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(this.width, (x + w) | 0);
    const y1 = Math.min(this.height, (y + h) | 0);
    if (x1 <= x0 || y1 <= y0) return;

    // Merge into an existing rect when they touch — craters from one salvo overlap a lot.
    for (let i = 0; i < this.dirty.length; i++) {
      const r = this.dirty[i];
      if (x0 <= r.x1 + 8 && x1 >= r.x0 - 8 && y0 <= r.y1 + 8 && y1 >= r.y0 - 8) {
        r.x0 = Math.min(r.x0, x0);
        r.y0 = Math.min(r.y0, y0);
        r.x1 = Math.max(r.x1, x1);
        r.y1 = Math.max(r.y1, y1);
        return;
      }
    }

    if (this.dirty.length >= MAX_TRACKED_RECTS) {
      // Too fragmented to be worth tracking; collapse to one bounding rect.
      const r = this.dirty[0];
      for (let i = 1; i < this.dirty.length; i++) {
        const o = this.dirty[i];
        r.x0 = Math.min(r.x0, o.x0);
        r.y0 = Math.min(r.y0, o.y0);
        r.x1 = Math.max(r.x1, o.x1);
        r.y1 = Math.max(r.y1, o.y1);
      }
      r.x0 = Math.min(r.x0, x0);
      r.y0 = Math.min(r.y0, y0);
      r.x1 = Math.max(r.x1, x1);
      r.y1 = Math.max(r.y1, y1);
      this.dirty.length = 1;
      return;
    }

    this.dirty.push({ x0, y0, x1, y1 });
  }

  /** Uploads pending changes. Called once per frame, before the scene renders. */
  flush(dt: number): void {
    this.time += dt;
    if (this.shader) {
      const g = this.shader.resources.terrainUniforms as { uniforms: { uTime: number } } | undefined;
      if (g) g.uniforms.uTime = this.time;
    }

    if (!this.source || !this.renderer) return;
    if (!this.dirtyAll && this.dirty.length === 0) return;

    const gl = (this.renderer as WebGLRenderer).gl as WebGL2RenderingContext | undefined;

    if (this.dirtyAll || !gl || typeof gl.texSubImage2D !== 'function') {
      // Full upload: only ever on a snapshot set, or on a WebGPU/unknown backend.
      this.source.update();
      this.dirtyAll = false;
      this.dirty.length = 0;
      return;
    }

    const texSystem = (this.renderer as WebGLRenderer).texture;
    texSystem.initSource(this.source);
    const glTex = texSystem.getGlSource(this.source);
    if (!glTex) {
      this.source.update();
      this.dirty.length = 0;
      return;
    }
    // Bind through Pixi so its own texture-binding cache stays coherent.
    texSystem.bindSource(this.source, 0);

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, this.width);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);

    for (let i = 0; i < this.dirty.length; i++) {
      const r = this.dirty[i];
      const w = r.x1 - r.x0;
      const h = r.y1 - r.y0;
      if (w <= 0 || h <= 0) continue;
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, r.x0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, r.y0);
      gl.texSubImage2D(glTex.target, 0, r.x0, r.y0, w, h, glTex.format, glTex.type, this.mirror);
    }

    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);

    this.dirty.length = 0;
  }
}
