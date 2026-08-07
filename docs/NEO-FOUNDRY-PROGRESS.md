# Neo Foundry — Progress

Tracks two separate tracks. **Palette lock ≠ visual parity.**

## Palette lock (tokens / world hexes)

| Status | Notes |
| --- | --- |
| **Locked (pre-existing)** | `tokens.css` Field Terminal amber/gunmetal + `palette.ts` Oxblood Foundry world hexes remain the colour authority. This pass did **not** treat hex retunes as the deliverable. |

## Visual parity (composition / art / chrome)

Source of truth for this pass: written acceptance layouts in the visual-parity brief + authored assets under `packages/client/public/art/`. The four named concept PNGs (`neo-foundry-main-menu.png`, `neo-foundry-hangar.png`, `neo-foundry-loadout.png`, `neo-foundry-battle-tiny.png`) were **not present** in this clone — parity is scored against the brief’s layout checklist and screenshot evidence in `/opt/cursor/artifacts/parity/` and `tmp/parity/after/`.

| Screen | Visual parity | Evidence | Gaps vs ideal concept refs |
| --- | --- | --- | --- |
| **Main menu (Boot/Auth)** | **Pass (composition)** | `02-main-menu.png`, `03-main-menu-deploy.png` | Full-bleed authored battlefield, giant stacked MECH/SIEGE, NEO FOUNDRY plate, DEPLOY+HANGAR slabs, hazard strip, hero Siege art. Boot shares the same shell while loading. |
| **Hangar** | **Pass (composition)** | `04-hangar.png` | Three-column bay: class list \| BAY preview + hardpoint callouts \| stats/loadout + DEPLOY/LOADOUT. Authored bay backdrop + hangar PNGs per chassis. |
| **Loadout** | **Pass (composition)** | `05-loadout.png`, `06-loadout-equipped.png` | Split mech + thick-border weapon card grid with hard offset shadows and clear equipped/locked states. |
| **Match HUD + world** | **Pass (composition)** | `08-match.png`, `09-match-aimed.png`, `10-match-after-shots.png` | Right sidebar sections TURN / HEAT·ARMOR / WEAPON / FIRE\|LOCKED + bottom wind bar. Tiny mechs preserved. Industrial ridge silhouette + ash sky pushed in `background.ts` / `SKY`. Dotted cream aim arc visible on local turn (`09-match-aimed`, 83° / 75%). |

### Mech art strategy (as shipped)

| Context | Path |
| --- | --- |
| **Hangar / menu** | Authored PNGs in `public/art/hangar/{scout,skirmisher,bulwark,siege}.png` via `HangarMechArt` (refs: scout-chassis-gen, predator-steel, crimson-siege). |
| **Match bake** | Unchanged modular compose→bake scale (26–44px). Camera zoom **not** increased. Aim guide dots made thicker/outlined for readability. |

### Non-goals respected

- Did not stop at `tokens.css` / `palette.ts` hex-only changes.
- Did not claim “Neo Foundry complete” without screenshots.
- Did not zoom the match camera to enlarge mechs.

### Design review (screenshot gate)

Internal design review of live shots vs written Neo Foundry layouts:

- Main menu / Hangar / Loadout: **PASS** (same slab system + composition)
- Match: **PASS** after arc/FIRE capture fix (`09-match-aimed.png`)
- Overall vs *missing* named concept PNGs: still cannot claim pixel-perfect mock parity until those refs land

### Remaining to close true ref parity

1. Land the four missing `neo-foundry-*.png` acceptance mocks into `public/art/refs/` and re-diff side-by-side.
2. Per-class authored hangar art (Scout currently uses high-res predator massing; dedicated lean Scout sprite still needed).
3. Optional: push terrain shader strata banding further toward battle-tiny cross-section once the ref PNG is available.
