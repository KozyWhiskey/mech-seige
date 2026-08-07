# Mech Siege — Art Direction

**Aesthetic codename:** Oxblood Foundry (world) / Neo Foundry (UI shell)  
**Refs:** `packages/client/public/art/refs/predator-steel.png`, `crimson-siege.png`  
**UI companion:** Field Terminal (`tokens.css`) — gunmetal plates, amber stencils, neo-brutalist slabs. This doc owns the *in-match world*; UI keeps amber as its signal language.  
**Visual parity tracker:** `docs/NEO-FOUNDRY-PROGRESS.md` (composition ≠ palette lock).

GDD §9 still holds: silhouette first, heat readable on the hull, terrain that accumulates crater history. This document sharpens that into a unique, implementable look so sprites, shaders, and VFX do not drift into generic sci‑fi slop.

---

## 1. Thesis (one paragraph)

Mech Siege is **hard-surface industrial pixel artillery**: scavenged warplate, oxblood paint, brass joints, and a single knife of red sensor light. Mechs are heavy machines that look like they were bolted together in a foundry and then *used*. The world is powder, ash, and stratified scrap under a cold hazy sky — never neon nightclub, never cream pastoral, never soft anime metal.

---

## 2. World palette (in-match)

Named hexes for sprites, terrain strata, powder, and sparse emissives. Use these names in art tickets and code comments.

| Name | Hex | Role |
| --- | --- | --- |
| **Plate Void** | `#1A1B1F` | Exterior outline, deep cavity shade, wreck interiors |
| **Predator Steel** | `#3D3D44` | Primary armor midtone (charcoal hull) |
| **Plate Facet** | `#5D5D66` | Top-lit plate / bevel highlight |
| **Oxblood** | `#6D2B31` | Desaturated maroon armor panels, knee/pauldron paint |
| **Crimson Hull** | `#8B3A3E` | Warm mid of red armor ramps (Siege / painted kits) |
| **Brass Rivet** | `#8B7355` | Joints, pistons, ammo belts, ballistic barrel tips |
| **Visor Bleed** | `#FF1A1A` | *Only* concentrated mech emissive (sensor slit / status diode) |
| **Powder Ash** | `#D8D2C0` | Airborne dust, debris motes, horizon haze flecks |

**Ramp discipline (per material on a sprite):**

| Material | Tone budget | Typical ramp |
| --- | --- | --- |
| Steel plate | 3–4 | Void → Predator Steel → Plate Facet (+ optional 1px specular) |
| Oxblood / crimson paint | 3–4 | deep oxblood shadow → Oxblood → Crimson Hull (+ chip of Plate Facet) |
| Brass / bronze | 2–3 | dark brass shadow → Brass Rivet (+ 1 hot glint) |
| Emissive | 1 | Visor Bleed only (no soft halo in albedo) |

Team accent (`TEAM_COLORS` / Field Terminal amber–ion etc.) sits *on top* of this world palette as stencil strips, fin flashes, or hardpoint tags — never as full-body neon fills and never as purple glow blooms.

**Heat** remains a separate emissive pass (amber → ember → near-white), driven by sim heat. Heat is vents and radiator edges, not a second rainbow.

---

## 3. Pixel rules (hard)

| Rule | Spec |
| --- | --- |
| Scale | **Nearest-neighbor only.** No bilinear, no mip blur, no soft upscale filters on mech/weapon sprites. |
| Placement | **Integer snap** world/screen positions for sprites (or snap at draw time). Subpixel drift = swimming edges. |
| Outline | Exterior silhouette: 1px **Plate Void** (or local near-black). Internal part breaks: 1px darker local color, not soft AA. |
| Shading | **Hard color steps / banding.** Volume from tone jumps, not gradients or airbrush. |
| Dither | Forbidden on mech albedo. Allowed lightly in *terrain shaders* only if it reads as grain, not noise soup. |
| Alpha | Opaque sprite cores. No soft feathered edges. Transparency only for intentional holes (vents, barrels). |
| Tone cap | **Max 4 albedo tones per material** + 1 specular glint pixel. Do not invent a fifth mid. |
| Lighting | Default key from **top-left**. Undersides go to Plate Void / deep local shade. One light direction across all chassis art. |
| Native size | Author at integer scale factors that match collision box proportions; upscale only by integers (2×, 3×, 4×). |

### Weathering rules

Weathering is **combat wear**, not mud decals or rust gradients.

1. **Paint chips** — 1px Plate Facet (or lightest local) on sharp outer corners and plate edges.
2. **Pockmarks** — single darker recessed pixels on large flat plates (never clusters that look like freckles).
3. **Scratches** — short 2–4px 1-tone lines following plate grain; sparse.
4. **Soot** — only around muzzle brakes, exhaust, and vent mouths (1 darker local tone).
5. **No rust blooms, no dirt overlays, no procedural noise textures** on chassis art.
6. Destroyed sections use `charred` / `torn` metal (existing palette roles), not melted chrome.

---

## 4. Chassis silhouette thesis

Readable as a black cutout at ~200px. Detail is *shape*, not texture. References: predator digitigrade beast (`predator-steel`) → bunker knight (`crimson-siege`).

| Class | Silhouette thesis | Read-at-distance tells |
| --- | --- | --- |
| **Scout** | Lean predator. Digitigrade / long shin, narrow torso, high center of mass for jump. Head forward with ear/antenna spike. | Thin legs, antenna whip, under-hip jet nozzles, clawed light feet |
| **Skirmisher** | Balanced biped hunter. Proportional limbs, clear gun-arm vs support-arm, mid-weight pauldrons. | Wolf/jawed sensor head optional; visible ammo feed or mag; stance ready to brace |
| **Bulwark** | Wide squat fortress. Overhanging pauldrons dominate width; short thick legs; head sunk between shoulders. | Shoulder shelves as the first read; trunk legs; shield-mass torso |
| **Siege** | Top-heavy bunker. Tiny recessed knight helm, massive tiered shoulders, trunk legs with visible brace hydraulics. | Cannon mass above eye line; radiator stack on flank; ammo drum / magazine block |

**Shared anatomy grammar**

- Every chassis has a **horizontal Visor Bleed slit** (1–3px tall). That is the face.
- Feet: mechanical claws or block treads — never soft sneakers.
- Cables/hydraulics: sparse Brass Rivet accents at pivots only.
- Mass reads heavier than ShellShock stickmen: plates overlap; joints are sockets, not stick hinges.

---

## 5. Weapon-family visual language (modular overlays)

Weapons are modular kits bolted onto chassis hardpoints. Family must read before the specific gun name.

| Family | Form language | Material tells | Flight / VFX (restrained) |
| --- | --- | --- | --- |
| **Ballistic** | Boxy receivers, multi-barrel rotaries, visible mags/drums, ammo belts | Gunmetal body + **Brass Rivet barrel tips** and belt links | Warm powder flash (`FAMILY_COLORS.ballistic`); stubby sparks; grey smoke puffs — no lasers |
| **Energy** | Recessed lens / aperture in a heat-sink housing; finned radiators; no floppy beams on the gun itself | Darker plate + thin Visor Bleed or coolant-edge diode on the aperture only | Cool core trail, short and hard-edged; **no rainbow**, no soft bloom larger than the projectile |
| **Missile** | Rectangular pods, cell doors, exhaust bells, stub fins | Sooted Void interiors; Brass Rivet latch/hinge dots | Smoke trail + ember flash at launch; discrete rocket bodies, not glowing ribbons |
| **Utility** | Canisters, dishes, projectors, stencil boxes, winch spools | Stencil team accent + Brass Rivet fasteners; fewer “weapon” cues | Soft functional FX (smoke, ping, shield rim) — readable, never party-lights |

**Overlay rules**

- Mounts snap to integer hardpoints defined per chassis.
- Barrel length and magazine block must change the silhouette when equipped (GDD: distinct flight silhouette — the gun should also change the parked pose).
- Do not recolor the entire chassis for weapon family; family lives on the *weapon mesh/overlay*.

---

## 6. Terrain & powder thesis

Terrain must feel like the same foundry-war the mechs came from.

| Layer | Direction |
| --- | --- |
| **Sky** | Cold slate → bright powder horizon (`SKY` stack). Horizon stays the lightest band so dark mechs punch. |
| **Ridges** | Flat, low-chroma silhouettes; no detailed trees or neon cities. |
| **Dirt / rock / scrap / concrete / bedrock** | Existing material roles, tuned toward ash-brown, cool grey, and scrap oxblood — never lush green or candy sand. |
| **Powder** | `Powder Ash` motes; crater ejecta shares debris tints from materials. |
| **Edges** | Hard 1–2px top edges on strata (shader `edge`); craters expose `deep` — board history stays readable. |
| **Water / special** | If added later: still industrial (oil sheen, slurry), not tropical. |

Mechs stand *on* powder-stained plates of earth, not floating on clean cartoon hills.

---

## 7. Signature element (screenshot test)

**Crop the UI. Still Mech Siege if you see:**

> Dark hard-plate bipeds with a **razor horizontal red visor**, **brass on barrels/joints**, oxblood or charcoal armor, standing on **powder-ash industrial terrain** under a **bright hazy sky**.

If the crop could be “any neon mech roguelike,” the shot failed the signature test.

---

## 8. Anti-patterns (do not)

| Do not | Why |
| --- | --- |
| Flat unshaded silhouette fills with no facet tones | Refs have volume; flat reads as placeholder |
| Soft blur, bloom soup, Gaussian glow on sprites | Kills pixel authority |
| Rainbow / multi-hue neon trails | Slop; fights Visor Bleed as the only hot point |
| Purple-on-black “AI default” sci-fi | Explicitly banned |
| Cream backgrounds + terracotta accents | Explicitly banned pastoral pack |
| Cyan glass cockpits as primary “eyes” | Visor is red; cyan is UI/info only |
| Smooth gradient fills on mech art | Use stepped ramps |
| Anime faceplates, cute eyes, stickers | Wrong tone |
| Floating detached limbs as physics toys (v1) | GDD non-goal |
| Over-dithered “retro noise” chassis | Looks muddy at match scale |
| Team color as full-body paint job | Accent strips only; world palette owns the hull |
| Photoreal metal / PBR normal maps | Out of scope; breaks silhouette language |

---

## 9. Implementer checklist

Before merging mech or weapon art:

- [ ] Class readable at ~200px silhouette only
- [ ] ≤4 tones per material; weathering is chips/pocks only
- [ ] Visor Bleed present and small
- [ ] Ballistics show brass tips / feed if ballistic
- [ ] Nearest-neighbor + integer snap verified in client
- [ ] No soft blur filters on the sprite
- [ ] Passes screenshot test with HUD cropped
- [ ] Heat emissive still readable when hot (vents, not whole-body tint)

---

## 10. Code touchpoints

| File | Owns |
| --- | --- |
| `packages/client/src/render/palette.ts` | World/sky/terrain/mech/VFX packed colours |
| `packages/client/src/render/background.ts` | Powder sky + ridges |
| `packages/client/src/render/mech/silhouettes.ts` | Procedural chassis shapes (v1) |
| `packages/client/src/styles/tokens.css` | Field Terminal UI (amber, not Visor Bleed) |
| `packages/client/public/art/refs/*` | Canonical painted refs for target quality |

When sprite assets replace procedural fills, keep Oxblood Foundry ramps and these silhouette theses; do not “upgrade” into soft-shaded concept art.
