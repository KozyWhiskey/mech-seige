# Mech Siege QA — tiers 0 and 1

```bash
pnpm qa           # static invariants + route contracts (needs both dev servers)
pnpm qa:static    # tier 0 only — no browser, no servers, ~100ms
pnpm qa -- --match  # also cover the match route (see caveat below)
```

Exit code is 1 on any failure, so this drops straight into CI or a pre-push hook.
Full detail lands in `tools/qa/out/report.json`; the console output is
deliberately capped at one line per check plus a short block per finding.

## Why it is shaped this way

The expensive part of verifying this app was never running the checks — it was
**looking at screenshots**. A full-viewport PNG costs a couple of thousand
tokens to read, and a single art pass burned tens of thousands of them on
images alone.

So the design rule is: **turn visual and behavioural truth into cheap text
assertions, and never make a human or an agent the pass/fail decision.** Every
check here has a verdict the machine produces on its own.

Of the eleven bugs that actually shipped during the Neo Foundry art pass, nine
were detectable without rendering anything. Those nine are what tiers 0 and 1
cover. The remaining two — baked-in text inside a cropped asset, and a seam
where a background image starts — genuinely need pixels, and belong to a
future tier 2 (golden-image diffing, compared by `pixelmatch`, with the
harness emitting a tight crop of the changed region so review costs one small
image instead of one large one).

## Tier 0 — static invariants (`checks/static.mjs`)

No browser. Every check exists because the matching bug shipped.

| Check | Catches |
| --- | --- |
| `tokens` | `var(--x)` with no definition. Renaming a token leaves references that silently resolve to nothing — the element just loses its colour. Ignores `var(--x, fallback)`, which is legitimately allowed to be undefined. |
| `fonts` | A family named in `tokens.css` that nothing bundles. |
| `assets` | Anything `art.ts` or the stylesheets reference that is missing, plus weapon icons off the shared 224×84 canvas, plus orphans on disk. |
| `asset-alpha` | Icons with opaque corners (background never keyed out), blank icons, and icons that are effectively a solid rectangle. Uses a hand-rolled PNG reader in `lib/png.mjs` so the suite has no image dependency. |
| `vocabulary` | Screens built out of two design systems at once. Doubles as the migration metric — "3 ported, 8 legacy" falls out for free. |

`KNOWN_MIXED` in `static.mjs` records screens that knowingly straddle both
vocabularies, with the reason. Anything *not* on that list that mixes them
fails, which is what stops the two systems bleeding together by accident.

## Tier 1 — route contracts (`contracts.mjs`, `checks/dom.mjs`)

Drives the real app in headless Chromium and asserts, per route: required
selectors are present *and visible*, forbidden legacy chrome is absent,
required copy is present, no `undefined` / `NaN` / `[object Object]` reaches
the DOM, no console errors, no horizontal overflow at 1536 / 1280 / 960.

Un-ported screens get a light contract (renders, no errors, no overflow) so
the suite is useful today and tightens as each screen lands. Set `ported: true`
and fill in `requires` / `forbids` when you convert one.

### Three things that will bite you if you edit the contracts

- **Always use `/i` on `includes`.** Assertions run against *source* text, but
  this UI uppercases most labels via `text-transform`, so the source reads
  `Mech stats` while the screen reads `MECH STATS`.
- **Text is matched per text node, not on `innerText` or `textContent`.**
  `innerText` applies `text-transform` (so `NaN` becomes `NAN` and a
  case-sensitive pattern misses it); `textContent` concatenates neighbours with
  no separator (so `Mech Siege` + `NaN` becomes `Mech SiegeNaN` and destroys
  `\b` anchors). Both of those cost a debugging round when this was built.
- **Both dev servers must be up.** With the API down, screens `return null` and
  render pure black with no console error — indistinguishable from a layout bug
  from the outside. The suite probes for this first and says so plainly rather
  than reporting twelve phantom failures.

### The fixture account

Tier 1 signs in as `qa-fixture@mech.local` and creates it on first run, rather
than making a fresh guest each time. Creating a guest per run writes a real row
to the dev database — which is exactly why the in-game leaderboard filled up
with `TESTPILOT`, `QAVIPER` and `Polish01..06` from earlier QA passes. One
account, reused forever.

### The match route

Skipped by default and covered only under `--match`. Headless software WebGL
crashes under sustained particle VFX, so an unattended match run is flaky for
reasons that have nothing to do with the code under test.

## Adding a check

Return `{ status, summary, findings }` from a function in `checks/`, register
it in `run.mjs`. Keep `summary` to one line and put everything else in
`findings` — the output budget is the feature.

## Proving it works

A check that has never failed on a real break is unproven. This suite was
validated by injecting three regressions (a dangling token reference, a renamed
required selector, and `{undefined + 1}` rendering into the DOM) and confirming
each was reported with a precise message before restoring them. Do that again
after any significant change to the checks themselves.
