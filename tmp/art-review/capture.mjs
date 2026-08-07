import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = dirname(fileURLToPath(import.meta.url));
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on('console', (m) => {
  if (m.type() === 'error') console.log('console.error:', m.text());
});

await page.goto('http://localhost:5173/', { waitUntil: 'networkidle', timeout: 45000 });
await page.waitForTimeout(1000);
await page.screenshot({ path: join(outDir, '00-landing.png'), fullPage: true });

// Guest auth — fill display name and submit
const nameInput = page.locator('input[name="displayName"], input[placeholder*="callsign" i], input').first();
await nameInput.fill('ArtDirector').catch(() => {});
const guestBtn = page.getByRole('button', { name: /guest|deploy|enter|play as/i });
if (await guestBtn.count()) await guestBtn.first().click();
else await page.keyboard.press('Enter');
await page.waitForTimeout(2000);
await page.screenshot({ path: join(outDir, '01-after-auth.png'), fullPage: true });

// Hangar silhouette
await page.screenshot({ path: join(outDir, '02-hangar.png'), fullPage: true });

// Navigate to hangar bay / loadout if available
for (const label of [/hangar bay/i, /open hangar/i, /fabrication/i, /loadout/i]) {
  const el = page.getByRole('button', { name: label });
  if (await el.count()) {
    await el.first().click().catch(() => {});
    await page.waitForTimeout(800);
    break;
  }
}
await page.screenshot({ path: join(outDir, '03-loadout.png'), fullPage: true });

// Play → quick match deploy
const playBtn = page.locator('button,a').filter({ hasText: /^Play$/ });
if (await playBtn.count()) {
  await playBtn.first().click();
  await page.waitForTimeout(800);
}
await page.screenshot({ path: join(outDir, '03b-play.png'), fullPage: true });

const deploy = page.getByRole('button', { name: /deploy|launch|start match|fight|begin/i });
if (await deploy.count()) {
  await deploy.first().click();
  await page.waitForTimeout(3000);
}
await page.screenshot({ path: join(outDir, '04-match.png') });

const canvas = page.locator('canvas').last();
if (await canvas.count()) {
  const box = await canvas.boundingBox();
  if (box) {
    // Aim and fire a few times for crater / powder
    for (const [fx, fy] of [
      [0.62, 0.42],
      [0.7, 0.38],
      [0.55, 0.48],
    ]) {
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
      await page.waitForTimeout(200);
      await page.keyboard.press('Space');
      await page.waitForTimeout(900);
    }
    await page.waitForTimeout(1500);
  }
}
await page.screenshot({ path: join(outDir, '05-after-shots.png') });

console.log('OK screenshots →', outDir);
await browser.close();
