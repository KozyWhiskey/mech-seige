/**
 * Terrain fragment shader — Neo Foundry pixel strata (docs/ART-DIRECTION.md §6).
 *
 * The terrain is ONE textured quad. The material mask (`TerrainState.solid`, one byte per
 * pixel) lives in an R8 texture; a tiny 8x4 RGBA palette texture carries the per-material
 * colours so adding a material never touches shader source.
 *
 * Look:
 *   - hard quantized ash strata bands (no soft gradients)
 *   - Powder Ash dust crust at ground contact (depth ≤ 3)
 *   - 1–2px hard top edge cap; craters expose `deep`
 *   - near-surface seams damped (depth ≤ 4) so feet don't melt into candy banding
 *   - grain as ash/metal grit flecks at pixel scale — not fbm noise soup
 *
 * Depth is measured with a coarse-then-fine upward probe rather than a precomputed distance
 * field: ~20 texel fetches, correct the instant the mask is uploaded.
 */

export const TERRAIN_VERT = /* glsl */ `#version 300 es
in vec2 aPosition;
in vec2 aUV;

out vec2 vUV;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main() {
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
    vUV = aUV;
}
`;

export const TERRAIN_FRAG = /* glsl */ `#version 300 es
precision highp float;

in vec2 vUV;
out vec4 finalColor;

uniform sampler2D uTexture;   // R8 material mask
uniform sampler2D uPalette;   // 8 x 4 RGBA: row0 base, row1 deep, row2 edge, row3 params
uniform vec2 uTerrainSize;
uniform vec2 uPaletteSize;
uniform float uTime;

const int COARSE_STEPS = 10;
const int COARSE_STRIDE = 9;

// Material ids (mirror sim Material enum).
const float MAT_DIRT = 1.0;
const float MAT_ROCK = 2.0;
const float MAT_SCRAP = 3.0;
const float MAT_CONCRETE = 4.0;
const float MAT_BEDROCK = 5.0;

float matAt(ivec2 p) {
    if (p.x < 0 || p.y < 0 || p.x >= int(uTerrainSize.x) || p.y >= int(uTerrainSize.y)) {
        // Off the top/sides reads as air so the skyline gets its edge highlight.
        // Off the bottom reads as solid so the map floor has no fake lip.
        return p.y >= int(uTerrainSize.y) ? 5.0 : 0.0;
    }
    return floor(texelFetch(uTexture, p, 0).r * 255.0 + 0.5);
}

vec4 palLookup(float m, float row) {
    return texture(uPalette, vec2((m + 0.5) / uPaletteSize.x, (row + 0.5) / uPaletteSize.y));
}

/** Integer-stable hash → 0..1. Used for grit flecks, never soft noise. */
float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

/** Distance in pixels from this texel up to the first air texel, capped at ~92. */
float depthAbove(ivec2 px) {
    int coarse = 0;
    bool found = false;
    for (int i = 1; i <= COARSE_STEPS; i++) {
        if (matAt(px - ivec2(0, i * COARSE_STRIDE)) < 0.5) {
            coarse = i;
            found = true;
            break;
        }
    }
    if (!found) return float(COARSE_STEPS * COARSE_STRIDE) + 1.0;

    int lo = (coarse - 1) * COARSE_STRIDE;
    for (int j = 1; j <= COARSE_STRIDE; j++) {
        if (matAt(px - ivec2(0, lo + j)) < 0.5) {
            return float(lo + j);
        }
    }
    return float(coarse * COARSE_STRIDE);
}

/** How close this texel is to air horizontally (1 = touching air, 0 = buried). */
float sideExposure(ivec2 px) {
    float e = 0.0;
    for (int i = 1; i <= 2; i++) {
        float f = 1.0 - float(i - 1) / 2.0;
        if (matAt(px + ivec2(i, 0)) < 0.5) e = max(e, f);
        if (matAt(px - ivec2(i, 0)) < 0.5) e = max(e, f);
        if (matAt(px + ivec2(0, i)) < 0.5) e = max(e, f * 0.75);
    }
    return e;
}

void main() {
    // Hard pixel snap — nearest-neighbor authority at texel scale.
    ivec2 px = ivec2(floor(vUV * uTerrainSize));
    vec2 world = vec2(px) + 0.5;

    float m = matAt(px);
    if (m < 0.5) discard;

    vec3 base = palLookup(m, 0.0).rgb;
    vec3 deep = palLookup(m, 1.0).rgb;
    vec3 edge = palLookup(m, 2.0).rgb;
    vec2 prm  = palLookup(m, 3.0).rg;   // x = strata strength, y = grit amount

    float depth = depthAbove(px);

    // --- quantized ash strata ------------------------------------------------
    // Discrete depth bands + horizontal stratum index. Hard floors (no softstep).
    // Slightly deeper band spacing so crater cross-sections stay readable.
    float bandWobble = step(0.55, hash21(vec2(float(px.x), 17.0))) * 2.0
                     + step(0.72, hash21(vec2(float(px.x), 31.0)));
    float bandY = floor((float(px.y) + bandWobble) / 16.0);
    float depthStep = floor(clamp(depth / 32.0, 0.0, 4.999)); // 0..4 — clearer ash shelves
    float bandJitter = step(0.5, hash21(vec2(bandY, 3.7)));
    float strataT = clamp((depthStep + bandJitter) * 0.22, 0.0, 1.0);
    vec3 col = mix(base, deep, strataT * max(prm.x, 0.45));

    // Hard 1px seam on stratum boundaries — damped near the surface lip.
    float seamCell = mod(float(px.y) + bandWobble, 16.0);
    float seamDamp = depth <= 4.0 ? mix(0.15, 1.0, clamp(depth / 4.0, 0.0, 1.0)) : 1.0;
    if (seamCell < 1.0 && prm.x > 0.15) {
        col *= mix(1.0, 0.78, seamDamp);
    }
    // Depth-step contact line — crater cross-section read (also damp near lip).
    float depthInBand = mod(depth, 32.0);
    if (depthInBand < 1.5 && depth > 2.0) {
        col *= mix(1.0, 0.82, seamDamp);
    }

    // --- grit (ash / metal flecks) ------------------------------------------
    // Binary flecks from hash thresholds — grain as grit, not noise soup.
    float g0 = hash21(vec2(px));
    float g1 = hash21(vec2(px) + vec2(19.7, 7.3));
    float gritAmt = prm.y;

    if (m == MAT_DIRT) {
        // Powder ash grit: sparse dark + rare Powder Ash highlight.
        if (g0 < 0.2 * gritAmt) col *= 0.76;
        if (g1 > 1.0 - 0.07 * gritAmt) col = mix(col, edge, 0.5);
    } else if (m == MAT_SCRAP) {
        // Metallic scrap flecks — Foundry Red / dark scrap chips via edge channel.
        // Slightly denser so scrap reads on dirt-heavy proving maps (~1/20).
        if (g0 < 0.2 * gritAmt) col *= 0.68;
        if (g1 > 1.0 - 0.12 * gritAmt) col = mix(col, edge, 0.88);
        if (hash21(vec2(px) + 41.0) > 0.955) col = mix(col, edge, 0.95);
    } else if (m == MAT_ROCK) {
        // Cool facet chips.
        if (g0 < 0.14 * gritAmt) col *= 0.8;
        if (g1 > 1.0 - 0.05 * gritAmt) col = mix(col, edge, 0.38);
    } else if (m == MAT_CONCRETE) {
        // Slab seams every ~10px — hard horizontal rules, low grit.
        if (mod(float(px.y), 10.0) < 1.0) col *= 0.88;
        if (mod(float(px.x) + float(px.y) * 3.0, 28.0) < 1.0) col *= 0.90;
        if (g0 < 0.08 * gritAmt) col *= 0.86;
    } else if (m == MAT_BEDROCK) {
        if (g0 < 0.10 * gritAmt) col *= 0.80;
    }

    // --- Powder Ash dust crust (ground-contact strip) -----------------------
    // Within ~3px of air: bias toward edge (Powder Ash lip on dirt) so dark sticker
    // mechs punch and feet don't lose Void against warm ash-brown fill.
    if (depth <= 3.0 && (m == MAT_DIRT || m == MAT_ROCK || m == MAT_CONCRETE)) {
        float crust = 1.0 - clamp((depth - 1.0) / 2.0, 0.0, 1.0);
        float mixAmt = (m == MAT_DIRT ? 0.42 : 0.28) * crust;
        col = mix(col, edge, mixAmt);
    }

    // --- top edge cap (hard 1–2px) ------------------------------------------
    float wobble = step(0.5, hash21(vec2(float(px.x) * 0.37, 11.0)));
    float capDepth = 1.0 + wobble; // 1 or 2 px
    float cap = depth <= capDepth ? 1.0 : 0.0;
    col = mix(col, edge, cap * 0.95);

    // Hard contact shadow under the lip (1–3px band, stepped) — damp candy seam look.
    if (depth > capDepth && depth <= capDepth + 3.0) {
        col *= 0.86;
    }

    // --- side / underside definition ---------------------------------------
    float side = sideExposure(px);
    if (cap < 0.5) {
        col *= 1.0 - side * 0.28;
        if (side > 0.5) col = mix(col, edge, 0.1);
    }

    // Stepped top-down light (2 levels) — no soft depth gradient.
    col *= depth < 48.0 ? 1.0 : 0.88;

    // Tiny idle shimmer — amplitude kept below perceptible soft glow.
    col *= 1.0 + sin(world.x * 0.03 + uTime * 0.25) * 0.003;

    finalColor = vec4(col, 1.0);
}
`;
