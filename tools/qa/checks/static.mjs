/**
 * Tier 0 — static invariants. No browser, no dev server, milliseconds.
 *
 * Every check here exists because the corresponding bug actually shipped
 * during the Neo Foundry art pass and cost real time to find by eye. They are
 * cheap enough to run on every save.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { OK, WARN, FAIL } from '../lib/report.mjs';
import { dimensions, decode, alphaCoverage, cornerAlpha } from '../lib/png.mjs';

const walk = (dir, test, out = []) => {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, test, out);
    else if (test(p)) out.push(p);
  }
  return out;
};

// ---------------------------------------------------------------------------
// CSS custom properties
// ---------------------------------------------------------------------------

/**
 * Every `var(--x)` must resolve to a `--x:` definition somewhere in the client.
 *
 * Removing a token and leaving references behind produces no error anywhere —
 * the property just resolves to nothing and the element silently loses its
 * colour or border. Renaming `--rivet` during the palette rewrite broke 21
 * references exactly this way.
 *
 * Locally-scoped props (`--face`, `--nc`, `--fam`) are legitimate, so the
 * definition set is gathered from all files rather than tokens.css alone.
 */
export function checkTokens(clientSrc) {
  const files = walk(clientSrc, (p) => /\.(css|tsx?)$/.test(p));
  const defined = new Set();
  const used = new Map(); // name -> Set(file)

  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/(--[a-z0-9-]+)\s*:/gi)) defined.add(m[1]);
    // Trailing delimiter distinguishes `var(--x)` from `var(--x, fallback)`.
    // A var with a fallback is allowed to be undefined — that is the whole
    // point of the fallback — so only the bare form is a broken reference.
    for (const m of text.matchAll(/var\(\s*(--[a-z0-9-]+)\s*([,)])/gi)) {
      if (m[2] === ',') continue;
      if (!used.has(m[1])) used.set(m[1], new Set());
      used.get(m[1]).add(relative(clientSrc, f));
    }
  }

  const unresolved = [...used.keys()].filter((n) => !defined.has(n));
  const findings = unresolved.map((n) => ({
    token: n,
    message: `var(${n}) is never defined — used in ${[...used.get(n)].slice(0, 3).join(', ')}`,
  }));

  return {
    status: findings.length ? FAIL : OK,
    summary: `${defined.size} defined, ${used.size} referenced, ${unresolved.length} unresolved`,
    findings,
  };
}

// ---------------------------------------------------------------------------
// Bundled fonts
// ---------------------------------------------------------------------------

/**
 * The typography stack is only real if something imports it. `index.html`
 * declared no `@font-face` at all for the whole first half of the art pass, so
 * Anton / Saira Condensed / Barlow Condensed / Azeret Mono silently rendered as
 * Arial Narrow and Consolas and nobody noticed until the type looked wrong.
 *
 * Checks that every family named in tokens.css has a matching bundled import.
 */
export function checkFonts(clientSrc) {
  const tokens = readFileSync(join(clientSrc, 'styles/tokens.css'), 'utf8');
  const entry = readFileSync(join(clientSrc, 'main.tsx'), 'utf8');

  const families = new Set();
  for (const m of tokens.matchAll(/--f-[a-z]+:\s*'([^']+)'/gi)) families.add(m[1]);

  // `@fontsource-variable/azeret-mono` registers the family as "Azeret Mono
  // Variable", so the CSS name carries a suffix the package name does not.
  // Strip it before matching, and accept either package scope.
  const slug = (s) => s.replace(/\s+Variable$/i, '').toLowerCase().replace(/\s+/g, '-');
  const missing = [...families].filter((f) => {
    const s = slug(f);
    return !(entry.includes(`@fontsource/${s}`) || entry.includes(`@fontsource-variable/${s}`));
  });

  return {
    status: missing.length ? FAIL : OK,
    summary: `${families.size} families declared, ${families.size - missing.length} bundled`,
    findings: missing.map((f) => ({
      family: f,
      message: `--f-* names "${f}" but main.tsx imports no @fontsource/${slug(f)} — it will fall back silently`,
    })),
  };
}

// ---------------------------------------------------------------------------
// Art assets
// ---------------------------------------------------------------------------

/**
 * Every asset the manifest can return must exist, and the weapon icons must
 * hold the contract documented in `screens/_ui/art.ts` — one shared canvas so
 * they read at the same visual weight next to each other.
 */
export function checkAssets(clientRoot, expectIconSize = { w: 224, h: 84 }) {
  const manifest = join(clientRoot, 'src/screens/_ui/art.ts');
  const artDir = join(clientRoot, 'public/art/neo');
  if (!existsSync(manifest)) {
    return { status: WARN, summary: 'no art manifest found', findings: [] };
  }

  const text = readFileSync(manifest, 'utf8');
  // Basenames appear as bare quoted strings in the lookup tables.
  const names = new Set([...text.matchAll(/'((?:bay|chassis|wpn|mod|menu|battle)-[a-z0-9-]+)'/gi)].map((m) => m[1]));

  // Backdrops are reached from CSS `url()`, not through the manifest, so the
  // stylesheets are a second source of truth for what is actually in use.
  for (const css of walk(join(clientRoot, 'src/styles'), (p) => p.endsWith('.css'))) {
    for (const m of readFileSync(css, 'utf8').matchAll(/\/art\/neo\/([a-z0-9-]+)\.png/gi)) {
      names.add(m[1]);
    }
  }

  const findings = [];
  let icons = 0;
  for (const name of names) {
    const file = join(artDir, `${name}.png`);
    if (!existsSync(file)) {
      findings.push({ asset: name, message: `art.ts references ${name}.png but it does not exist` });
      continue;
    }
    const dim = dimensions(file);
    if (!dim) {
      findings.push({ asset: name, message: `${name}.png is not a readable PNG` });
      continue;
    }
    if (name.startsWith('wpn-')) {
      icons++;
      if (dim.w !== expectIconSize.w || dim.h !== expectIconSize.h) {
        findings.push({
          asset: name,
          message: `${name}.png is ${dim.w}x${dim.h}, contract is ${expectIconSize.w}x${expectIconSize.h} — it will read at a different weight to its neighbours`,
        });
      }
    }
  }

  // Orphans: on disk but unreachable through the manifest.
  const onDisk = existsSync(artDir)
    ? readdirSync(artDir).filter((f) => f.endsWith('.png')).map((f) => basename(f, '.png'))
    : [];
  const orphans = onDisk.filter((f) => !names.has(f));

  return {
    status: findings.length ? FAIL : orphans.length ? WARN : OK,
    summary: `${names.size} referenced, ${icons} weapon icons, ${orphans.length} unreferenced on disk`,
    findings: [
      ...findings,
      ...orphans.map((o) => ({ asset: o, message: `${o}.png is on disk but nothing in art.ts returns it` })),
    ],
  };
}

/**
 * Weapon icons must be cleanly keyed: transparent at the corners, and carrying
 * a plausible amount of ink. A crop that kept its source card background looks
 * fine in isolation and only reveals itself as a coloured rectangle once it
 * sits on a differently-tinted card — which is exactly how three icons shipped
 * unkeyed during the art pass.
 */
export function checkAssetAlpha(clientRoot) {
  const artDir = join(clientRoot, 'public/art/neo');
  if (!existsSync(artDir)) return { status: WARN, summary: 'no neo art dir', findings: [] };

  const icons = readdirSync(artDir).filter((f) => /^wpn-.*\.png$/.test(f));
  const findings = [];
  let checked = 0;

  for (const f of icons) {
    const img = decode(join(artDir, f));
    if (!img) continue; // format we deliberately do not decode — skip honestly
    checked++;
    const corner = cornerAlpha(img);
    const cover = alphaCoverage(img);
    if (corner > 16) {
      findings.push({ asset: f, message: `${f} has opaque corners (alpha ${corner}) — background was not keyed out` });
    }
    if (cover < 0.04) {
      findings.push({ asset: f, message: `${f} is ${(cover * 100).toFixed(1)}% ink — effectively blank` });
    } else if (cover > 0.9) {
      findings.push({ asset: f, message: `${f} is ${(cover * 100).toFixed(0)}% opaque — looks like an unkeyed rectangle` });
    }
  }

  return {
    status: findings.length ? FAIL : OK,
    summary: `${checked}/${icons.length} icons decoded, ${icons.length - checked} skipped (unsupported format)`,
    findings,
  };
}

// ---------------------------------------------------------------------------
// Design-system vocabulary
// ---------------------------------------------------------------------------

/**
 * Chrome classes owned by the pre-Neo-Foundry kit — the ones that define a
 * screen's layout and identity.
 *
 * Deliberately excludes shared content utilities (`statgrid`, `presetslot`,
 * `dtable`, `weapon-row`…). A ported screen may still use those inside a
 * modal, and flagging them produced false positives on Hangar and Loadout,
 * which are fully ported at the screen level. The rule is "don't build a
 * screen out of two design systems", not "never touch a legacy class".
 */
const LEGACY_CHROME = [
  'plate', 'routecard', 'mechcard', 'roster', 'weaponpicker',
  'turnqueue', 'windbanner', 'turntimer', 'aimreadout',
  'killfeed', 'popupfeed', 'matchhud__callout',
];

/**
 * Screens that knowingly straddle both vocabularies, with the reason. These do
 * not fail the suite; anything NOT on this list that mixes them does, which is
 * what stops the two systems bleeding into each other by accident.
 */
const KNOWN_MIXED = {
  'MatchScreen.tsx': 'kill feed, damage popups and callouts still use the old kit — tracked in ART-DIRECTION.md §7b',
};

/**
 * Classifies each screen as ported / legacy / mixed. Doubles as the migration
 * progress metric: "4 ported, 7 legacy" comes out of this for free.
 */
export function checkVocabulary(clientSrc) {
  const screens = walk(join(clientSrc, 'screens'), (p) => /\.tsx$/.test(p) && !p.includes('_ui'));
  const ported = [];
  const legacy = [];
  const mixed = [];
  const findings = [];

  for (const f of screens) {
    const name = basename(f);
    const text = readFileSync(f, 'utf8');
    const classes = [...text.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)]
      .map((m) => m[1] ?? m[2])
      .join(' ');

    const hasNew = /\b(nf-|hud2)/.test(classes) || /from '\.\/_ui\/foundry'/.test(text);
    const hasOld = LEGACY_CHROME.some((c) => new RegExp(`\\b${c}(\\b|__|--)`).test(classes));

    if (hasNew && hasOld) {
      mixed.push(name);
      if (!KNOWN_MIXED[name]) {
        findings.push({
          screen: name,
          message: `${name} mixes nf-*/hud2 with legacy chrome classes — port it wholesale or leave it alone (ART-DIRECTION.md §6)`,
        });
      }
    } else if (hasNew) ported.push(name);
    else legacy.push(name);
  }

  const knownMixed = mixed.filter((m) => KNOWN_MIXED[m]);
  return {
    status: findings.length ? FAIL : legacy.length ? WARN : OK,
    summary:
      `${ported.length} ported, ${legacy.length} legacy, ${mixed.length} mixed` +
      (knownMixed.length ? ` (${knownMixed.length} known)` : '') +
      ` — legacy: ${legacy.map((l) => l.replace('Screen.tsx', '')).join(', ') || 'none'}`,
    findings,
  };
}
