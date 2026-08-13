/**
 * Tier 1 — route contracts, in a real browser, asserted as text.
 *
 * Answers "does every screen render, wired up, in the right design system, at
 * every width we support" without producing a single image.
 */
import { OK, WARN, FAIL } from '../lib/report.mjs';
import { ROUTES, WIDTHS, ROOTS, GLOBAL_EXCLUDES } from '../contracts.mjs';
import { goto, loadedFontFamilies } from '../lib/drive.mjs';

/**
 * Runs inside the page. Returns raw measurements only — all judgement happens
 * in node so the verdicts live next to the reasons for them.
 */
const probe = (contract) => {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };

  const missing = [];
  const invisible = [];
  for (const sel of contract.requires ?? []) {
    const el = document.querySelector(sel);
    if (!el) missing.push(sel);
    else if (!vis(el)) invisible.push(sel);
  }

  const present = (contract.forbids ?? []).filter((sel) => {
    const el = document.querySelector(sel);
    return el && vis(el);
  });

  const counts = {};
  for (const sel of Object.keys(contract.minCounts ?? {})) {
    counts[sel] = document.querySelectorAll(sel).length;
  }

  const main = document.querySelector('#main') ?? document.body;

  // Raw text NODES, not innerText or textContent. Both of those lie here:
  //   - innerText applies `text-transform`, and this UI uppercases nearly
  //     every label, so "NaN" renders as "NAN" and case-sensitive patterns
  //     miss it entirely;
  //   - textContent concatenates adjacent nodes with no separator, turning
  //     "Mech Siege" + "NaN" into "Mech SiegeNaN", which destroys \b anchors.
  // Per-node source text has neither problem.
  const nodes = [];
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const v = (n.nodeValue || '').trim();
    if (v) nodes.push(v);
  }

  return {
    nodes: nodes.slice(0, 800),
    text: nodes.join(' ').slice(0, 20000),
    missing,
    invisible,
    forbidden: present,
    counts,
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    interactive: document.querySelectorAll('button, a[href], input, select').length,
    // A screen that renders a container and nothing else still passes a
    // selector check; ink area is the cheap proxy for "actually drew something".
    inkNodes: document.querySelectorAll('#main *').length,
  };
};

export async function runRoutes(page, errors, { includeMatch = false } = {}) {
  const sections = [];
  const routeFindings = [];
  let passed = 0;
  let skipped = 0;

  for (const contract of ROUTES) {
    if (contract.skip && !(includeMatch && contract.route === 'match')) {
      skipped++;
      continue;
    }

    const before = errors.length;
    const landed = await goto(page, contract.route);
    if (landed !== contract.route) {
      routeFindings.push({
        route: contract.route,
        message: `${contract.name}: asked for route "${contract.route}" but the store settled on "${landed}"`,
      });
      continue;
    }

    const r = await page.evaluate(probe, {
      requires: contract.requires,
      forbids: contract.ported ? contract.forbids : [],
      minCounts: contract.minCounts,
    });

    const problems = [];
    if (r.missing.length) problems.push(`missing ${r.missing.join(', ')}`);
    if (r.invisible.length) problems.push(`present but not visible: ${r.invisible.join(', ')}`);
    if (r.forbidden.length) problems.push(`legacy chrome still rendered: ${r.forbidden.join(', ')}`);
    if (r.overflowX) problems.push('horizontal overflow');
    if (r.inkNodes < 3) problems.push(`renders almost nothing (${r.inkNodes} nodes under #main)`);

    for (const [sel, min] of Object.entries(contract.minCounts ?? {})) {
      if ((r.counts[sel] ?? 0) < min) {
        problems.push(`only ${r.counts[sel] ?? 0} ${sel} (expected >= ${min})`);
      }
    }

    for (const re of contract.includes ?? []) {
      if (!re.test(r.text)) problems.push(`text missing ${re}`);
    }
    // Excludes are matched per text node so a value cannot hide by being
    // concatenated onto its neighbour.
    for (const re of [...GLOBAL_EXCLUDES, ...(contract.excludes ?? [])]) {
      const hit = r.nodes.find((n) => re.test(n));
      if (hit) problems.push(`renders ${JSON.stringify(hit.slice(0, 40))}`);
    }

    const fresh = errors.slice(before);
    if (fresh.length) problems.push(`console: ${fresh[0].slice(0, 120)}`);

    if (problems.length) {
      routeFindings.push({
        route: contract.route,
        message: `${contract.name}: ${problems.join('; ')}`,
      });
    } else {
      passed++;
    }
  }

  const total = ROUTES.length - skipped;
  sections.push({
    check: 'routes',
    status: routeFindings.length ? FAIL : OK,
    summary: `${passed}/${total} routes pass${skipped ? `, ${skipped} skipped` : ''}`,
    findings: routeFindings,
  });

  return sections;
}

/**
 * Overflow sweep. Only the root selector and overflow are asserted — running
 * full contracts at every width triples runtime for very little extra signal,
 * and layout breakage shows up as overflow first.
 */
export async function runResponsive(page) {
  const findings = [];
  const routes = ROUTES.filter((r) => !r.skip);

  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 820 });
    for (const c of routes) {
      if (c.preAuth) continue; // menu is checked at the default width only
      await goto(page, c.route, 350);
      const r = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        return {
          found: !!el,
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
        };
      }, ROOTS[c.route]);

      if (!r.found) findings.push({ route: c.route, width: w, message: `${c.name} @${w}px: root ${ROOTS[c.route]} missing` });
      else if (r.overflowX) {
        findings.push({
          route: c.route,
          width: w,
          message: `${c.name} @${w}px: overflows horizontally (${r.scrollW} > ${r.innerW})`,
        });
      }
    }
  }

  await page.setViewportSize({ width: WIDTHS[0], height: 1024 });
  return {
    check: 'responsive',
    status: findings.length ? FAIL : OK,
    summary: `${routes.length - 1} routes clean at ${WIDTHS.join(', ')}px`,
    findings,
  };
}

/**
 * The declared type stack must be the one the browser actually resolved.
 * A missing @font-face produces no error — the text just silently renders in
 * Arial Narrow, which is how the whole app shipped for half the art pass.
 */
export async function runFonts(page, expected) {
  const loaded = await loadedFontFamilies(page);
  const missing = expected.filter((f) => !loaded.includes(f));
  return {
    check: 'fonts',
    status: missing.length ? FAIL : OK,
    summary: `${expected.length - missing.length}/${expected.length} declared families resolved in-browser`,
    findings: missing.map((f) => ({
      family: f,
      message: `"${f}" never resolved — text using it is silently falling back (loaded: ${loaded.slice(0, 4).join(', ')})`,
    })),
  };
}
