#!/usr/bin/env node
/**
 * Mech Siege QA — tiers 0 and 1.
 *
 *   pnpm qa            static invariants + route contracts
 *   pnpm qa:static     tier 0 only (no browser, no dev servers, ~100ms)
 *   pnpm qa -- --match include the match route (needs a live match; headless
 *                      software WebGL is fragile under sustained particle VFX)
 *
 * Output is deliberately bounded: one line per check, a short block per
 * finding, and the full detail in tools/qa/out/report.json. The point is that
 * a person or an agent reads the report, never the raw artifacts.
 *
 * Exit code is 1 on any failure, so this drops straight into CI or a hook.
 */
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Report, OK, WARN, FAIL } from './lib/report.mjs';
import { checkTokens, checkFonts, checkAssets, checkAssetAlpha, checkVocabulary } from './checks/static.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const CLIENT_ROOT = join(ROOT, 'packages/client');
const CLIENT_SRC = join(CLIENT_ROOT, 'src');
const OUT = join(HERE, 'out');

const argv = process.argv.slice(2);
const staticOnly = argv.includes('--static');
const includeMatch = argv.includes('--match');

const report = new Report();

// ---------------------------------------------------------------------------
// Tier 0 — static
// ---------------------------------------------------------------------------
const t0 = 'tier0  static invariants';
const run = (name, fn) => {
  try {
    const r = fn();
    report.add(t0, name, r.status, r.summary, r.findings);
  } catch (err) {
    report.add(t0, name, FAIL, `check threw: ${err.message}`, []);
  }
};

run('tokens', () => checkTokens(CLIENT_SRC));
run('fonts', () => checkFonts(CLIENT_SRC));
run('assets', () => checkAssets(CLIENT_ROOT));
run('asset-alpha', () => checkAssetAlpha(CLIENT_ROOT));
run('vocabulary', () => checkVocabulary(CLIENT_SRC));

// ---------------------------------------------------------------------------
// Tier 1 — routes in a browser
// ---------------------------------------------------------------------------
if (!staticOnly) {
  const t1 = 'tier1  route contracts';
  let drive;
  try {
    drive = await import('./lib/drive.mjs');
  } catch {
    report.add(t1, 'browser', WARN, 'playwright not installed — run `pnpm add -w -D playwright` (tier 0 still ran)');
  }

  if (drive) {
    const servers = await drive.checkServers();
    if (!servers.ok) {
      // Naming the real cause matters: with the API down every screen renders
      // black with no console error, which looks exactly like a layout bug.
      report.add(
        t1,
        'servers',
        FAIL,
        `client:5173 ${servers.client || 'DOWN'}, api:8080 ${servers.api || 'DOWN'} — start both before running`,
        [
          {
            message:
              'With the API down, screens return null and render pure black with no error. ' +
              'Every route below would fail for the wrong reason, so the browser pass was skipped.',
          },
        ],
      );
    } else {
      const { browser, page, errors } = await drive.launch();
      try {
        await drive.authenticate(page);
        // Sign-in probes the login endpoint before falling back to sign-up, so
        // a 401 here is the fixture flow working as designed, not an app fault.
        // Cleared so the console check only reports what the screens produce.
        errors.length = 0;

        const { runRoutes, runResponsive, runFonts } = await import('./checks/dom.mjs');

        // Declared families, read back out of tokens.css so the two cannot drift.
        const tokens = readFileSync(join(CLIENT_SRC, 'styles/tokens.css'), 'utf8');
        const families = [...new Set([...tokens.matchAll(/--f-[a-z]+:\s*'([^']+)'/gi)].map((m) => m[1]))];

        const f = await runFonts(page, families);
        report.add(t1, f.check, f.status, f.summary, f.findings);

        for (const s of await runRoutes(page, errors, { includeMatch })) {
          report.add(t1, s.check, s.status, s.summary, s.findings);
        }

        const resp = await runResponsive(page);
        report.add(t1, resp.check, resp.status, resp.summary, resp.findings);

        const unique = [...new Set(errors)];
        report.add(
          t1,
          'console',
          unique.length ? FAIL : OK,
          `${unique.length} unique error${unique.length === 1 ? '' : 's'} across the run`,
          unique.slice(0, 10).map((e) => ({ message: e.slice(0, 200) })),
        );
      } catch (err) {
        report.add(t1, 'driver', FAIL, `could not drive the app: ${err.message}`, []);
      } finally {
        await browser.close();
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report.toJSON(), null, 2));

report.print();

const { ok, warn, fail } = report.counts;
process.stdout.write(
  `\n${report.worst.toUpperCase()} — ${ok} ok, ${warn} warn, ${fail} fail, ` +
    `${report.findingCount} finding${report.findingCount === 1 ? '' : 's'}` +
    `  ·  tools/qa/out/report.json\n`,
);

process.exit(report.worst === FAIL ? 1 : 0);
