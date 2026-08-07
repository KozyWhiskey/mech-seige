/**
 * Temporary E2E flow script for Mech Siege QA (not a project test).
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://localhost:5173';
const OUT = path.resolve('qa-screenshots');
fs.mkdirSync(OUT, { recursive: true });

const ts = Date.now();
const email = `test+mechseige-${ts}@example.com`;
const password = 'TestPass123!';
const callsign = `QA${String(ts).slice(-6)}`;
const results = {
  email,
  password,
  callsign,
  steps: {},
  consoleErrors: [],
  pageErrors: [],
  notes: [],
};

async function shot(page, name) {
  const p = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: p, fullPage: false });
  return p;
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

page.on('console', (msg) => {
  if (msg.type() === 'error') results.consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => {
  results.pageErrors.push(String(err));
});

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'Sign up' }).waitFor({ timeout: 25000 });
  await shot(page, '01-auth');
  results.steps.authScreen = 'pass';

  // ---- Create account ----
  await page.getByRole('tab', { name: 'Sign up' }).click();
  await page.getByLabel('Callsign').fill(callsign);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await shot(page, '02-signup-filled');
  await page.getByRole('button', { name: 'Create account' }).click();

  await page.getByText('Requisition your first mech').waitFor({ timeout: 20000 });
  results.steps.createAccount = 'pass';
  await shot(page, '03-onboarding');

  await page.locator('.chassis-card').first().click();
  await page.getByRole('button', { name: /Take the/i }).click();
  await page.getByLabel('Unit name').fill('QA-IRON');
  await page.getByRole('button', { name: 'Register unit' }).click();
  await page.getByRole('button', { name: 'Skip the tutorial' }).click();
  await page.getByRole('button', { name: 'Skip to hangar' }).click();
  await page.getByText('Pilot dossier').waitFor({ timeout: 15000 });
  await shot(page, '04-hangar');
  results.steps.hangar = 'pass';

  // ---- Logout / Login ----
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Log out' }).waitFor({ timeout: 10000 });
  await shot(page, '05-settings');
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.getByRole('tab', { name: 'Log in' }).waitFor({ timeout: 15000 });
  results.steps.logout = 'pass';
  await shot(page, '06-logged-out');

  await page.getByRole('tab', { name: 'Log in' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByText('Pilot dossier').waitFor({ timeout: 15000 });
  results.steps.login = 'pass';
  await shot(page, '07-login-hangar');

  // Dismiss toast if present (it steals "Loadout" name matches)
  await page.locator('.toast').click({ timeout: 2000 }).catch(() => {});

  // ---- Fit weapons (onboarding leaves hardpoints empty) ----
  await page.locator('nav.cmdbar__nav button.cmdbar__link', { hasText: 'Loadout' }).click();
  await page.getByRole('heading', { name: 'Hangar bay' }).waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
  await shot(page, '08-loadout');

  // Equip starter weapons via inventory rows
  const rows = page.locator('button.weapon-row:not([data-locked="true"])');
  const wcount = await rows.count();
  results.notes.push(`unlockedWeaponRows=${wcount}`);
  for (let i = 0; i < Math.min(wcount, 3); i++) {
    await rows.nth(i).click();
    await page.waitForTimeout(150);
  }
  await shot(page, '09-loadout-equipped');

  const saveBtn = page.getByRole('button', { name: /Save changes|Save as new preset/i });
  if (await saveBtn.isVisible().catch(() => false)) {
    await saveBtn.click();
    const nameField = page.getByLabel('Preset name');
    if (await nameField.isVisible().catch(() => false)) {
      await nameField.fill('QA Build');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
    }
  }
  await page.locator('.toast').click({ timeout: 2000 }).catch(() => {});

  // ---- Play / Deploy ----
  await page.locator('nav.cmdbar__nav button.cmdbar__link', { hasText: 'Play' }).click();
  await page.waitForTimeout(800);
  if (!(await page.getByRole('tab', { name: 'Quick Match vs AI' }).isVisible().catch(() => false))) {
    await page.locator('nav.cmdbar__nav button.cmdbar__link', { hasText: 'Hangar' }).click();
    await page.locator('.routecard').filter({ hasText: 'Deploy' }).click();
  }
  await page.getByRole('tab', { name: 'Quick Match vs AI' }).waitFor({ timeout: 15000 });
  await shot(page, '10-play-screen');
  results.steps.playScreen = 'pass';

  const slider = page.locator('input[type="range"].slider');
  if (await slider.isVisible()) await slider.fill('1');

  const deploy = page.locator('.plate').filter({ hasText: 'Quick match vs AI' }).getByRole('button', { name: 'Deploy' });
  const disabled = await deploy.isDisabled();
  results.notes.push(`deployDisabled=${disabled}`);
  if (disabled) {
    results.steps.startMatch = 'fail — Deploy disabled (likely no draft)';
    await shot(page, '11-deploy-disabled');
  } else {
    await deploy.click();
    await page.waitForTimeout(2500);
    const matchHud = page.locator('.matchhud');
    const empty = page.getByText('No active match');
    if (await empty.isVisible().catch(() => false)) {
      results.steps.startMatch = 'fail — No active match placeholder';
      await shot(page, '11-match-empty');
    } else {
      await matchHud.waitFor({ timeout: 20000 });
      results.steps.startMatch = 'pass';
      await shot(page, '11-match-start');

      // Focus canvas so aim binds work
      const canvas = page.locator('canvas[aria-label*="battlefield"]');
      if (await canvas.isVisible()) await canvas.click({ position: { x: 200, y: 200 } }).catch(() => {});

      // Raise power, adjust angle, fire
      for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowUp');
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
      await shot(page, '12-aimed');

      const fireBtn = page.getByRole('button', { name: 'Fire' });
      if (await fireBtn.isEnabled().catch(() => false)) {
        await fireBtn.click();
      } else {
        await page.keyboard.press('Space');
      }
      await page.waitForTimeout(1500);
      await shot(page, '13-projectile');
      await page.waitForTimeout(3000);
      await shot(page, '14-after-impact');

      const hudText = await page.locator('.matchhud').innerText().catch(() => '');
      results.notes.push(`hudSnippet=${hudText.replace(/\s+/g, ' ').slice(0, 700)}`);

      const gravity = await page.evaluate(() => {
        const labels = [...document.querySelectorAll('*')].filter((el) => el.childNodes.length === 1 && el.textContent === 'Gravity');
        const lab = labels[0];
        return lab?.parentElement?.innerText ?? null;
      });
      results.notes.push(`gravityReadout=${gravity}`);

      // Check canvas pixels aren't blank
      const canvasInfo = await page.evaluate(() => {
        const c = document.querySelector('canvas');
        if (!c) return null;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        // Pixi may use WebGL — sample via toDataURL
        try {
          const url = c.toDataURL('image/png');
          return { w: c.width, h: c.height, dataUrlLen: url.length, sample: url.slice(0, 40) };
        } catch (e) {
          return { w: c.width, h: c.height, err: String(e) };
        }
      });
      results.notes.push(`canvas=${JSON.stringify(canvasInfo)}`);
    }
  }
} catch (err) {
  results.fatal = String(err);
  await shot(page, '99-error').catch(() => {});
  // Dump visible text for debugging
  results.visibleText = (await page.locator('body').innerText().catch(() => '')).slice(0, 1500);
} finally {
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  await browser.close();
  console.log(JSON.stringify(results, null, 2));
}
