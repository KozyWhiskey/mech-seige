import { chromium } from 'playwright';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const shot = async (n) => {
  await page.screenshot({ path: join(outDir, n) });
  console.log(n);
};

await page.goto('http://localhost:5173/', { waitUntil: 'networkidle', timeout: 45000 });
await page.waitForTimeout(800);

// Guest login
const inputs = page.locator('input');
if (await inputs.count()) await inputs.first().fill('ArtDirector');
await page.getByRole('button', { name: /guest|enter|deploy/i }).first().click().catch(() => {});
await page.waitForTimeout(1200);
await shot('20-auth.png');

// Select Centurion card
const card = page.locator('button.chassis-card').filter({ hasText: /Centurion/i });
if (await card.count()) {
  await card.first().click();
  await page.waitForTimeout(300);
} else {
  await page.locator('button.chassis-card').first().click();
}
await shot('21-selected.png');

await page.getByRole('button', { name: /Take the/i }).click();
await page.waitForTimeout(500);

// Name unit
await page.getByLabel(/unit name/i).fill('DUST DEVIL').catch(async () => {
  await page.locator('input').last().fill('DUST DEVIL');
});
await page.getByRole('button', { name: /Register unit/i }).click();
await page.waitForTimeout(500);
await shot('22-tutorial-offer.png');

// Skip tutorial → hangar
await page.getByRole('button', { name: /Skip the tutorial/i }).click();
await page.waitForTimeout(300);
await page.getByRole('button', { name: /Skip to hangar/i }).click();
await page.waitForTimeout(1200);
await shot('23-hangar.png');

// Open hangar bay for armed silhouette
await page.getByRole('button', { name: /hangar bay|open hangar|fabrication/i }).first().click().catch(() => {});
await page.waitForTimeout(800);
await shot('24-loadout.png');

// Nav to Play
await page.getByRole('button', { name: /^Back$/i }).click().catch(() => {});
await page.waitForTimeout(400);
await page.getByRole('button', { name: /^Play$/i }).click().catch(async () => {
  await page.locator('a,button').filter({ hasText: /^Play$/ }).first().click();
});
await page.waitForTimeout(800);
await shot('25-play.png');

// Deploy quick match
const deployBtns = page.getByRole('button', { name: /Deploy|Launch|Start|Fight/i });
console.log('deploy count', await deployBtns.count());
if (await deployBtns.count()) {
  await deployBtns.last().click();
  await page.waitForTimeout(4000);
}
await shot('26-match.png');

const canvas = page.locator('canvas').last();
if (await canvas.count()) {
  const box = await canvas.boundingBox();
  console.log('canvas', box);
  if (box) {
    for (const [fx, fy] of [
      [0.58, 0.42],
      [0.68, 0.36],
      [0.48, 0.5],
    ]) {
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
      await page.waitForTimeout(100);
      await page.keyboard.press('Space');
      await page.waitForTimeout(1200);
    }
  }
}
await shot('27-after-shots.png');

const t = await page.locator('body').innerText();
console.log('SNIP', t.slice(0, 400).replace(/\s+/g, ' '));
await browser.close();
