/**
 * Boots a browser against the running dev servers and gets the app into a
 * known, signed-in state.
 *
 * Uses a FIXTURE ACCOUNT rather than a fresh guest per run. Creating a guest
 * each time writes a real row to the dev database — which is why the in-game
 * leaderboard filled up with TESTPILOT, QAVIPER and Polish01..06 from previous
 * QA passes. One account, reused forever, keeps the run deterministic and
 * stops the suite polluting the data it is meant to be checking.
 */
import { chromium } from 'playwright';

export const FIXTURE = {
  email: 'qa-fixture@mech.local',
  password: 'qa-fixture-pw-2026',
  callsign: 'QA-FIXTURE',
};

export const CLIENT = 'http://localhost:5173';
export const API = 'http://localhost:8080';

/** Both dev servers must be up. A dead API is indistinguishable from a layout
 *  bug from the outside: screens `return null` when `profile` is null, so the
 *  page renders pure black with no console error. Checked explicitly so the
 *  suite reports the real cause instead of 12 phantom failures. */
export async function checkServers() {
  const probe = async (url) => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      return res.status;
    } catch {
      return 0;
    }
  };
  const [client, api] = await Promise.all([probe(CLIENT), probe(`${API}/api/content`)]);
  return { client, api, ok: client > 0 && api > 0 };
}

export async function launch({ width = 1536, height = 1024 } = {}) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });

  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // Vite's HMR chatter and favicon 404s are not application errors.
    if (/favicon|\[vite\]/i.test(t)) return;
    errors.push(t);
  });

  return { browser, page, errors };
}

const clickTab = async (page, label) => {
  const tab = page.getByRole('tab', { name: new RegExp(label, 'i') }).first();
  if (await tab.count()) {
    await tab.click().catch(() => {});
    await page.waitForTimeout(150);
    return true;
  }
  return false;
};

const routeOf = (page) =>
  page.evaluate(() => window.__mechStore?.getState().route ?? null);

/** Signs in as the fixture account, creating it on first run. */
export async function authenticate(page) {
  await page.goto(CLIENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);

  if (!(await page.evaluate(() => !!window.__mechStore))) {
    throw new Error(
      'window.__mechStore is missing — the dev-only store hook in main.tsx is ' +
        'how this suite navigates. Is the client running a production build?',
    );
  }

  const submit = () => page.locator('form button[type="submit"]').first().click().catch(() => {});

  // Try logging in first; the account exists after the first ever run.
  await clickTab(page, 'log in');
  await page.getByLabel('Email').fill(FIXTURE.email).catch(() => {});
  await page.getByLabel('Password', { exact: true }).fill(FIXTURE.password).catch(() => {});
  await submit();
  await page.waitForTimeout(1800);

  if ((await routeOf(page)) === 'auth') {
    // First run on a fresh database — create the fixture account.
    await clickTab(page, 'sign up');
    await page.getByLabel('Callsign').fill(FIXTURE.callsign).catch(() => {});
    await page.getByLabel('Email').fill(FIXTURE.email).catch(() => {});
    await page.getByLabel('Password', { exact: true }).fill(FIXTURE.password).catch(() => {});
    await page.getByLabel('Confirm password').fill(FIXTURE.password).catch(() => {});
    await submit();
    await page.waitForTimeout(2200);
  }

  // Onboarding sits between first sign-up and the hangar.
  for (let i = 0; i < 8; i++) {
    const next = page
      .getByRole('button', { name: /^(next|continue|begin|start|got it|skip|finish)/i })
      .first();
    if (!(await next.count())) break;
    await next.click().catch(() => {});
    await page.waitForTimeout(300);
  }

  const route = await routeOf(page);
  if (route === 'auth') throw new Error('fixture sign-in failed — still on the auth screen');
  return route;
}

/** Drives the route state machine directly. Clicking a path through every
 *  intermediate screen is slower and fails for reasons unrelated to the screen
 *  under test. */
export async function goto(page, route, settle = 700) {
  await page.evaluate((r) => window.__mechStore.getState().go(r), route);
  await page.waitForTimeout(settle);
  return routeOf(page);
}

/** Families the browser actually resolved, so a silent fallback to Arial
 *  Narrow is detectable without looking at a screenshot. */
export async function loadedFontFamilies(page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    return [...new Set([...document.fonts].map((f) => f.family.replace(/['"]/g, '')))];
  });
}
