# Mech Siege — Game Design Document

**Version:** 0.1 (pre-production)
**Genre:** Turn-based artillery / tactics
**Players:** 1–8 (vs AI, hotseat, or online)
**Session length:** 6–12 minutes
**Platform:** Browser first (desktop), controller-friendly; desktop wrapper later

---

## 1. Reference analysis

### What ShellShock Live gets right (keep)

| Element | Why it works |
| --- | --- |
| Aim cone: drag for angle, pull for power | One input verb, instantly legible, high skill ceiling |
| Fully destructible terrain | Every shot changes the board; no two turns are the same |
| Wind as a per-round variable | Forces re-solving the shot each turn; rewards feel |
| Enormous weapon variety (400+) | Loadout novelty is the retention engine |
| "Use it to upgrade it" weapon tiers | Ties moment-to-moment play to long-term progression |
| Game-changing turns (11, 21, 31…) | Terrain reforms + supply drops break stalemates |
| Movement gated by fuel, same turn as firing | Positioning is a real cost, not a free action |
| 8-player FFA and team modes | Chaos scales; spectating between turns stays fun |

### What it gets wrong or leaves on the table (our openings)

| Problem | Mech Siege answer |
| --- | --- |
| Vertical weapon progression — a level-90 player's Tier-3 gun beats a new player's Tier-1 outright. Grind-gated power in a PvP game. | **Horizontal progression.** Unlocks add *options*, not raw power. Tier upgrades are sidegrades with a stated tradeoff. |
| Tanks are near-identical; identity comes from the shared weapon pool, so builds converge. | **Chassis + hardpoints.** Your mech dictates what you *can* bring. Build identity is a pre-match commitment. |
| Single HP bar — a hit is a hit. Precision beyond "close enough" isn't rewarded. | **Component damage.** Legs, torso, arms. Precision aim has tactical payoff beyond damage numbers. |
| No cost to firing your best weapon every turn other than ammo. | **Heat.** The core resource loop, and the most mech-authentic mechanic available. |
| Downtime while 7 other players take their turns. | Aggressive turn timer, between-turn agency (see §4.5), and short match length. |
| No objective modes — pure elimination. | **Siege mode** (§6), the namesake mode: attackers vs. a fortified generator. |

### Wider genre notes

- **Gunbound** — "delay" turn ordering: expensive actions push your next turn later, so the
  turn queue itself is a resource. We adopt a variant (§4.2). Mobiles with fixed weapon sets
  (1 / 2 / SS) proved that constrained kits create identity better than a shared pool.
- **Worms** — comedy weapons, personality, and terrain traversal as a puzzle. Reminder that
  utility items (ropes, teleports, girders) generate more memorable moments than damage.
- **Scorched Earth / Pocket Tanks** — the genre's fundamentals: wind, angle, power, and the
  satisfaction of a dialed-in bracket shot. Don't over-engineer past this.
- **BattleTech / MechWarrior** — the source of heat, hardpoints, weight classes, and
  component destruction. This is the flavor vocabulary we're borrowing.

---

## 2. Design pillars

1. **The shot is the whole game.** Every system must make the moment of firing more
   interesting. If a feature doesn't change how you aim, weigh it hard.
2. **Commit before you know.** Loadout is chosen before the map, wind, and opponents are
   fully known. Adaptation happens in-match, not in the menu.
3. **Heat is the pressure valve.** Power is always available; using it repeatedly is not.
   Every turn asks "can I afford this?"
4. **Terrain is a weapon.** Digging, raising, and collapsing ground is as valid as damage.
   The corollary, and it is not optional: **terrain must never be a prison.** A mech that has
   been shelled into a hole has to be able to get out — by climbing at a cost, by jumping, or
   by reshaping the ground. Ground that removes a player from the match with no counterplay
   and no message is a bug, not difficulty.
5. **Fair fights.** No unlock, purchase, or grind grants raw power over another player.
   Skill and build choice decide matches.

---

## 3. Core loops

### Match loop (seconds)
Read wind & board → pick weapon → spend movement → aim (angle/power) → fire →
watch resolution → manage heat → pass.

### Session loop (minutes)
Pick chassis → fit hardpoints → match → results (damage, kills, accuracy) → XP & currency →
next match.

### Meta loop (days)
Level pilot → unlock chassis / weapons / utility → new build archetypes → challenges →
cosmetics → ranked ladder.

---

## 4. Combat systems

### 4.1 Turn structure

Round-robin. Turn order is randomized at match start, then modified by the delay system
(§4.2). A turn has a **20-second timer** (25s in ranked) and three overlapping phases:

| Phase | Window | Action |
| --- | --- | --- |
| **Reposition** | First 6s | Spend actuator charge to walk, hop, or jump-jet |
| **Fit** | Any time | Select weapon from equipped hardpoints; select utility |
| **Solve** | Remainder | Drag the aim cone: direction = angle, distance = power. Release to fire |

Timing out fires nothing and passes the turn. Firing ends the turn immediately, so
repositioning after your shot is impossible — the reposition/shot tradeoff is the turn's
central decision.

**Turn start upkeep**, resolved in order: heat dissipation → damage-over-time ticks →
cooldown decrement → shutdown recovery check → actuator charge refill.

### 4.2 Delay (turn order pressure)

Borrowed from Gunbound and made mech-flavored. Each weapon has a **cycle cost**. After you
fire, your next turn is scheduled `cycleCost` ticks out on a shared timeline; the mech with
the lowest scheduled tick acts next. A light autocannon might cost 100, a siege cannon 220.

This means a heavy hitter genuinely gets fewer turns — a second, independent lever on power
budgeting alongside heat, and it makes light chassis viable without inflating their damage.

*Design note: delay is powerful but confusing to new players. It ships behind a visible
"next up" turn queue on the HUD, and is disabled in the tutorial and Skirmish mode.*

### 4.3 Heat — the signature system

Every mech has a heat bar, 0–100.

- Weapons add heat on fire. Energy weapons add a lot; ballistic weapons add almost none.
- Heat dissipates at the start of your turn by your chassis's **heatsink rating**
  (modified by equipped cooling utility, and by standing in water/snow on some maps).

| Band | Effect |
| --- | --- |
| 0–59 (Nominal) | No effect |
| 60–84 (Elevated) | Aim cone gains wobble: your true angle deviates up to ±2° from your input |
| 85–99 (Critical) | Wobble up to ±4°; movement cost +50%; a warning klaxon plays for all players |
| 100 (Overload) | **Emergency shutdown.** Skip your next turn, take 8% core damage, vent to 30 heat |

Heat is public information — every mech's heat bar is visible to everyone. Pushing an
opponent toward overload with EMP or incendiary weapons is a legitimate win path, and
watching a rival redline is the game's best spectating moment.

### 4.4 Component damage

A mech is three damageable sections rather than one HP pool. Hit location is resolved from
the impact point relative to the mech's silhouette.

| Section | Integrity | On destruction |
| --- | --- | --- |
| **Legs** (lower third) | 40% of core | Movement halved; jump jets disabled; cannot climb slopes >30° |
| **Torso / Core** (middle) | 100% — this is your life | **Mech destroyed** |
| **Arms / Mounts** (upper third + weapon pods) | 35% of core | Hardpoints on that side go offline permanently |

Splash damage distributes across sections by proximity. Overkill damage to legs or arms
bleeds 25% through to the core, so nothing is ever a wasted hit — but a clean torso shot is
strictly better, and that gap is the precision reward.

*v1 simplification: arms are a single combined section. Split left/right in M6 if it earns
its complexity.*

### 4.5 Between-turn agency

The single biggest quality-of-life gap in the genre. While waiting:

- **Ranging pings** — mark a target or terrain point for teammates (team modes)
- **Preview solve** — line up your next shot; the aim cone persists into your turn
- **Trajectory ghost** — your last shot's arc stays drawn until you fire again, so you can
  bracket visually rather than re-deriving power numbers
- **Reactive utility** — one class of utility item (ECM smoke, point defense) is spent *out
  of turn* in response to an incoming shot. Costs your next turn's actuator charge.

### 4.6 Environment

- **Wind** — rerolled every full round, shown as strength (0–10) and direction. Affects
  arcing and light projectiles; **does not** affect Gauss slugs or beam weapons. This is a
  key reason to bring mixed hardpoints.
- **Gravity** — per-map constant. Low-gravity orbital platforms play completely differently
  from a dense industrial map; it's the cheapest map-identity lever we have.
- **Terrain materials** — dirt, rock, scrap, and reinforced concrete deform at different
  rates. Bunkering behind concrete works until someone brings a bore charge.
- **Siege Events** — every 8th round: an off-map barrage flattens the highest terrain
  columns and drops resupply crates (ammo, repair, one random rare weapon). Directly
  addresses turtling and stalled endgames, the same job ShellShock's turn-11 reform does.

### 4.7 Damage & feel targets

- An average mech survives **6–9 well-placed hits**. Matches should not be decided in two
  turns, and should not grind past 12 minutes.
- Direct hits do ~2.2× splash-edge damage. Precision must always beat spam.
- Every weapon needs a distinct **silhouette in flight** — arc shape, trail color, and
  impact sound must identify the weapon before it lands.

---

## 5. Loadouts

### 5.1 Chassis classes

Chassis is chosen before the match and cannot be changed. Hardpoint slots are **S / M / L**;
a slot accepts its own size or smaller.

| Class | Tons | Hardpoints | Move | Heatsink | Armor | Identity |
| --- | --- | --- | --- | --- | --- | --- |
| **Scout** (Light) | 30 | S, S, M | 100 | 22/turn | 60 | Jump jets, repositions freely, wins by angles |
| **Skirmisher** (Medium) | 50 | S, M, M | 75 | 16/turn | 100 | The baseline. Flexible, no gaps |
| **Bulwark** (Heavy) | 75 | S, M, L | 45 | 11/turn | 150 | Absorbs punishment, holds ground |
| **Siege** (Assault) | 90 | M, L, L | 25 | 8/turn | 185 | **Deploy stance:** forfeit movement for the match, gain +25% damage and no wind drift |

Two additional chassis unlock through progression and bend a rule each — a Scout variant
that vents heat by moving, and a Bulwark variant that converts absorbed damage into a
one-time damage buff. Rule-benders come *after* the base four are balanced, never before.

### 5.2 Hardpoint families

| Family | Heat | Ammo | Wind | Character |
| --- | --- | --- | --- | --- |
| **Ballistic** | Very low | Limited | Affected | Reliable, arcing, ammo-anxious |
| **Energy** | High | Unlimited | Immune | Flat/fast, no supply worries, cooks you |
| **Missile** | Medium | Limited | Affected | Multi-projectile spreads, area denial |
| **Utility** | Varies | 1–3 uses | — | Repair, shields, terrain shaping, EMP, recon |

The tension is deliberate: an all-energy build never runs dry but redlines by turn four; an
all-ballistic build stays cool and runs out of ammo in the endgame. Mixed builds are the
intended optimum, and the map's Siege Event resupply is what keeps ballistic builds alive.

### 5.3 v1 weapon list (13 weapons — ship this, not 400)

**Ballistic:** Autocannon (S, fast flat burst) · Mortar (M, high arc, big splash) ·
Siege Cannon (L, slow, enormous crater, 220 delay)
**Energy:** Pulse Laser (S, low damage, near-instant, no drop) · PPC (M, flat, heavy heat,
knocks target back) · Beam Lance (L, pierces terrain up to 3m of dirt)
**Missile:** SRM Pod (S, 4 sub-projectiles, tight spread) · LRM Swarm (M, 8 sub-projectiles,
wide, arcing) · Breach Missile (L, low damage, massive terrain removal)
**Utility:** Repair Pod (S, heal self or ally) · Terraformer (M, raises a wall of cover) ·
EMP Burst (M, +40 heat to everything in radius, zero damage) · Aegis Projector (M, 55-damage
absorb bubble on self or an ally, lapses after 2 turns)

Everything else is post-launch content. Thirteen weapons, each genuinely distinct and properly
balanced, beat forty samey ones — and each new weapon costs balance time forever.

> The list shipped as twelve. The Aegis Projector was added deliberately: §5.2 already names
> shields as one of the utility family's archetypes, the sim has always carried a working
> shield-absorb path, and with nothing in content using it the terrain/utility pillar was
> asymmetric — you could destroy ground and create it, but not refuse damage. Adding a
> fourteenth needs a design decision, not a PR. See `docs/ADDING-A-WEAPON.md`.

### 5.4 Weapon tiers (Field Refits)

Using a weapon accrues proficiency; thresholds unlock **Mk II** and **Mk III** refits. Each
refit is a **sidegrade with a stated cost**, selectable per-loadout:

> *Mortar Mk II — "Airburst": +40% splash radius, −25% direct-hit damage.*
> *Mortar Mk III — "Siege Shell": +50% terrain destruction, +30 delay cost.*

This preserves ShellShock's "use it to upgrade it" hook — the thing that ties play to
progression — while removing the power gap that makes its matchmaking unfair.

---

## 6. Game modes

| Mode | Players | Rules |
| --- | --- | --- |
| **Skirmish (FFA)** | 2–8 | Last mech standing. Delay system off. The default and the tutorializer |
| **Squad Battle** | 2v2 / 3v3 / 4v4 | Team elimination, best of 3 rounds. Friendly fire on (halved) |
| **Siege** ★ | 3v3 / 4v4 | Asymmetric. Defenders hold a fortified generator behind destructible walls; attackers get bonus resupply and a 10-round clock. Sides swap. **The namesake mode — build the game's identity here** |
| **Duel** | 1v1 | Ranked ladder. Mirrored terrain, fixed wind seed per match. The competitive integrity mode |
| **Proving Grounds** | 1 + AI | Scenario campaign that teaches one system per mission (arc, wind, heat, components, terrain). Doubles as the tutorial and the AI testbed |

---

## 7. Progression & economy

- **Pilot level** (1–60) gates unlock breadth: chassis, weapons, utility, cosmetic slots.
- **Skill points** — a shallow, symmetric tree (Cooling / Actuators / Targeting / Salvage),
  capped so the total stat delta between a fresh and maxed pilot is **under 8%**. Present but
  never decisive. If playtests show it's decisive, cut it.
- **Currency: Salvage** — earned from damage dealt, objectives, and match completion.
  Spends on cosmetics and refit unlocks only.
- **Cosmetics** — paint schemes, decals, hardpoint skins, destruction animations, victory
  poses. This is the monetization surface if the game ever needs one.
- **Challenges** — weekly rotating ("land 20 direct hits with arcing weapons", "win a Siege
  as defender without losing a wall"). Drives weapon variety and refit proficiency.

**Non-negotiable:** nothing purchasable or grindable increases damage, health, or accuracy.

---

## 8. AI opponents

The AI is a first-class feature, not a fallback — it carries solo play, fills lobbies, and
serves as the balance-testing harness.

Because the simulation is pure and headless (see [Architecture §3](ARCHITECTURE.md#3-the-simulation-core)),
the AI can **run the real sim** to solve shots rather than approximating ballistics:

1. **Target selection** — score each enemy by `(damage potential) × (kill likelihood) / (exposure)`.
2. **Solve** — binary search over power at several candidate angles, running the actual
   projectile sim headless until impact lands within tolerance. ~40 sim runs, ~1 ms.
3. **Degrade** — apply a difficulty-scaled error to angle and power. This is the *only*
   difficulty knob for aim; the AI never gets stat bonuses.
4. **Loadout & resource play** — higher tiers manage heat, save utility for the right moment,
   reposition for angles, and target components (legs on runners, arms on snipers).

| Tier | Angle error | Behavior |
| --- | --- | --- |
| Recruit | ±6° | Fires whatever is cool, ignores heat |
| Regular | ±3° | Respects heat, picks reasonable weapons |
| Veteran | ±1.2° | Manages heat and delay, uses terrain, targets components |
| Ace | ±0.4° | Full solve, utility timing, focus fire, plays the Siege objective |

---

## 9. Art & audio direction

Solo-dev-realistic and deliberately non-photorealistic. **Canon aesthetic: Neo Foundry** — full
rules and palette in [`docs/ART-DIRECTION.md`](./ART-DIRECTION.md) (Oxblood Foundry is prior only).

- **Silhouette first.** Sticker mechs with thick ink outlines read as strong shapes against a cold
  slate→ash sky. Class must stay identifiable at match scale (tiny on a large map). Detail lives
  in the silhouette, not the texture.
- **Palette:** ≤3 flat armor tones + foundry-red accents / visor slit over powder-ash industrial
  terrain. Heat glow (amber) intensity is driven by the heat stat — the mech visibly runs hot.
- **Terrain:** layered flat-color strata with a hand-drawn edge. Craters expose the layer
  beneath, so the board visibly accumulates history.
- **Camera:** whole-map battle framing (do not zoom to enlarge mechs). Follows projectiles with a
  slight lead, punches in on impact, shakes by damage. Free-look between turns.
- **UI:** Foundry Terminal — neo-brutalist thick borders, hard offset shadows, flat panels
  (foundry-red accent; amber for heat only). See art direction doc.
- **Audio is the feedback channel.** Each weapon has a distinct launch, flight, and impact
  triad. Heat has an escalating hum; the critical-heat klaxon is audible to all players.

---

## 10. Explicit non-goals for v1

Cut now, revisit only with a reason:

- 3D or 2.5D rendering
- Mech walking animation beyond a two-pose shuffle
- Destructible mech limbs as physical detached objects
- Voice chat
- Mobile / touch controls
- Clan systems, trading, marketplace
- More than 12 weapons or 4 chassis
- Procedural map generation (hand-author 8 good maps instead)
