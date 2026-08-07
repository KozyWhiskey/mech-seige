import { chromium } from 'playwright';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const outDir = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.setDefaultTimeout(15000);
const callsign = 'RS' + Date.now().toString(36).slice(-6);
await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
await page.getByRole('tab', { name: /Play as guest/i }).click();
await page.locator('input').first().fill(callsign);
await page.getByRole('button', { name: /Drop in now/i }).click();
await page.waitForTimeout(1800);
const cards = page.locator('button.chassis-card');
await cards.nth(1).click();
await page.getByRole('button', { name: /Take the/i }).click();
await page.locator('input').last().fill('SHOT UNIT');
await page.getByRole('button', { name: /Register unit/i }).click();
await page.getByRole('button', { name: /Skip the tutorial/i }).click();
await page.getByRole('button', { name: /Skip to hangar/i }).click();
await page.waitForTimeout(800);
await page.locator('button.cmdbar__link').filter({ hasText: /^Play$/ }).click({ force: true });
await page.waitForTimeout(500);
await page.getByRole('button', { name: /Deploy/i }).last().click();
await page.waitForTimeout(4500);
await page.screenshot({ path: join(outDir, 'rq-match2.png') });
const box = await page.locator('canvas').last().boundingBox();
if (box) {
  for (const [fx, fy] of [[0.6,0.4],[0.7,0.35],[0.55,0.48]]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.keyboard.press('Space');
    await page.waitForTimeout(1200);
  }
}
await page.screenshot({ path: join(outDir, 'rq-shots.png') });
console.log('done shots');
await browser.close();
