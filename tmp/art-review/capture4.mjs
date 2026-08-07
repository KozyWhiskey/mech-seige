import { chromium } from 'playwright';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.setDefaultTimeout(12000);
const shot = async (n) => {
  await page.screenshot({ path: join(outDir, n), fullPage: true });
  console.log(n, (await page.locator('h1,h2').allTextContents()).join(' | ').slice(0, 80));
};

await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.waitForTimeout(1000);

// Ensure guest tab
await page.getByRole('tab', { name: /Play as guest/i }).click().catch(() => {});
await page.getByLabel(/Callsign/i).fill('ArtDirector');
await page.getByRole('button', { name: /Drop in now/i }).click();
await page.waitForTimeout(2000);
await shot('30-after-dropin.png');

// Onboarding: pick chassis
const cards = page.locator('button.chassis-card');
console.log('cards', await cards.count());
if (await cards.count()) {
  await cards.nth(1).click().catch(async () => cards.first().click());
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: /Take the/i }).click();
  await page.waitForTimeout(400);
  await page.getByLabel(/Unit name/i).fill('DUST DEVIL');
  await page.getByRole('button', { name: /Register unit/i }).click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /Skip the tutorial/i }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Skip to hangar/i }).click();
  await page.waitForTimeout(1500);
}
await shot('31-hangar.png');

// Hangar bay
const bay = page.getByRole('button', { name: /hangar bay|Open hangar|Fabrication/i });
console.log('bay', await bay.count());
if (await bay.count()) {
  await bay.first().click();
  await page.waitForTimeout(1000);
}
await shot('32-loadout.png');

// Play
await page.getByRole('button', { name: /^Back$/i }).click().catch(() => {});
await page.waitForTimeout(300);
const play = page.locator('button,a').filter({ hasText: /^Play$/ });
console.log('play', await play.count());
if (await play.count()) await play.first().click();
await page.waitForTimeout(800);
await shot('33-play.png');

const deploy = page.getByRole('button', { name: /Deploy|Launch|Start match|Fight/i });
console.log('deploy', await deploy.count(), await deploy.allTextContents());
if (await deploy.count()) {
  await deploy.last().click();
  await page.waitForTimeout(4500);
}
await shot('34-match.png');

const canvases = page.locator('canvas');
console.log('canvases', await canvases.count());
const canvas = canvases.last();
if (await canvas.count()) {
  const box = await canvas.boundingBox();
  console.log('box', box);
  if (box && box.width > 100) {
    for (const [fx, fy] of [
      [0.6, 0.4],
      [0.7, 0.35],
      [0.55, 0.48],
    ]) {
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
      await page.keyboard.press('Space');
      await page.waitForTimeout(1400);
    }
  }
}
await shot('35-shots.png');
await browser.close();
console.log('done');
