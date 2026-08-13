/**
 * Route contracts.
 *
 * One entry per screen describing what must be true when it renders. This is
 * the cheapest useful form of UI testing: it catches the failure modes that
 * actually happen (a screen that renders nothing, a screen that renders
 * `undefined`, a screen still wearing the old design system) without anyone
 * looking at a picture.
 *
 * Fields:
 *   requires  selectors that must be present and visible
 *   forbids   selectors that must NOT appear — used to assert a ported screen
 *             has fully left the old kit behind
 *   includes  text that must appear somewhere in the screen. ALWAYS use the /i
 *             flag: assertions run against source text, but this UI uppercases
 *             most labels via `text-transform`, so the source reads "Mech
 *             stats" while the screen reads "MECH STATS".
 *   excludes  text that must not — defaults catch data-binding bugs
 *   ported    true once the screen has been art-directed; un-ported screens get
 *             a light contract so the suite is useful today and tightens as
 *             each screen lands
 *   skip      reason string; documents why a route is not covered
 */

/**
 * Applied to every route — these in the DOM are always a data-binding bug.
 *
 * No `\b` anchors: these are tested against individual text nodes, where the
 * node either is the bad value or contains it. Word boundaries only made them
 * fragile against neighbouring markup.
 */
export const GLOBAL_EXCLUDES = [/undefined/, /NaN/, /\[object Object\]/];

/** Legacy chrome that must be gone from a ported screen. */
const LEGACY = ['.plate', '.routecard', '.mechcard', '.weaponpicker', '.turnqueue'];

export const ROUTES = [
  {
    route: 'auth',
    name: 'main menu',
    ported: true,
    requires: ['.menu', '.menu__title', '.menu__word--mech', '.menu__scene', 'form button[type="submit"]'],
    forbids: LEGACY,
    includes: [/mech/i, /siege/i, /steel\. fire\. dominion\./i],
    // Reached before sign-in, so the driver visits it without authenticating.
    preAuth: true,
  },
  {
    route: 'hangar',
    name: 'hangar',
    ported: true,
    requires: [
      '.hangar2',
      '.hangar2__brand',
      '.hangar2__bay img[src*="/art/neo/bay-"]',
      '.nf-row[data-active="true"]',
      '.hangar2__foot .nf-btn',
    ],
    forbids: LEGACY,
    includes: [/CHASSIS SELECT/i, /FRAME STATS/i, /LOADOUT/i, /DEPLOY/i],
  },
  {
    route: 'loadout',
    name: 'loadout',
    ported: true,
    requires: ['.loadout2', '.loadout2__title', '.loadout2__grid .nf-wcard', '.nf-tab', '.loadout2__rail'],
    forbids: LEGACY,
    includes: [/WEAPONS/i, /MECH STATS/i],
    // The grid must actually be populated — an empty inventory still satisfies
    // a selector check on its container.
    minCounts: { '.nf-wcard': 8 },
  },
  {
    route: 'play',
    name: 'play',
    ported: false,
    requires: ['#main'],
    includes: [/DEPLOY/i],
  },
  { route: 'lobby', name: 'lobby', ported: false, requires: ['#main'] },
  { route: 'proving', name: 'proving grounds', ported: false, requires: ['#main'] },
  { route: 'leaderboard', name: 'leaderboard', ported: false, requires: ['#main'] },
  { route: 'settings', name: 'settings', ported: false, requires: ['#main'] },
  {
    route: 'results',
    name: 'results',
    ported: false,
    requires: ['#main'],
    // Visited with no match in state, so this is the empty state by design.
    note: 'empty state — no match in store',
  },
  {
    route: 'match',
    name: 'match',
    ported: true,
    skip: 'needs a live match; headless software WebGL crashes under sustained particle VFX. Run with --match to include.',
    requires: ['.matchhud', '.hud2', '.hud2__fire', '.hud2__bottom'],
    includes: [/TURN/i, /WIND/i],
  },
];

/**
 * Widths the responsive sweep checks. Only overflow and the root selector are
 * asserted here — running full contracts at every width triples runtime for
 * very little extra signal.
 */
export const WIDTHS = [1536, 1280, 960];

/** Root selector per route, for the responsive sweep. */
export const ROOTS = Object.fromEntries(
  ROUTES.filter((r) => !r.skip).map((r) => [r.route, r.requires[0]]),
);
