import { chromium } from 'playwright';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.setDefaultTimeout(15000);
page.on('console', (m) => console.log('C', m.type(), m.text()));
page.on('response', (r) => {
  if (r.url().includes('/api/')) console.log('API', r.status(), r.url().replace(/.*\/api/, '/api'));
});
const shot = async (n) => {
  await page.screenshot({ path: join(outDir, n), fullPage: true });
  console.log('SHOT', n);
};

const callsign = 'AD' + Date.now().toString(36).slice(-6);

await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
await page.waitForTimeout(500);
await page.getByRole('tab', { name: /Play as guest/i }).click();
await page.locator('input').first().click();
await page.locator('input').first().fill(callsign);
console.log('filled', callsign, 'value', await page.locator('input').first().inputValue());
await page.getByRole('button', { name: /Drop in now/i }).click();
await page.waitForTimeout(2500);
await shot('40-dropin.png');

const cards = page.locator('button.chassis-card');
console.log('cards', await cards.count());
if ((await cards.count()) === 0) {
  console.log('body', (await page.locator('body').innerText()).slice(0, 300));
  await browser.close();
  process.exit(1);
}
await cards.nth(1).click();
await page.getByRole('button', { name: /Take the/i }).click();
await page.locator('input').last().fill('DUST DEVIL');
await page.getByRole('button', { name: /Register unit/i }).click();
await page.getByRole('button', { name: /Skip the tutorial/i }).click();
await page.getByRole('button', { name: /Skip to hangar/i }).click();
await page.waitForTimeout(1500);
await shot('41-hangar.png');

// Click Play in nav
await page.locator('nav,header,.app').locator('button,a').filter({ hasText: /^Play$/ }).first().click().catch(async () => {
  await page.getByText(/^Play$/).first().click();
});
await page.waitForTimeout(800);
await shot('42-play.png');

const deploy = page.getByRole('button', { name: /Deploy|Launch|Start|Fight|Quick/i });
console.log('deploy texts', await deploy.allTextContents());
if (await deploy.count()) {
  await deploy.last().click();
  await page.waitForTimeout(5000);
}
await shot('43-match.png');

const canvas = page.locator('canvas').last();
const box = await canvas.boundingBox();
console.log('canvas', box);
if (box && box.width > 200) {
  for (const [fx, fy] of [
    [0.62, 0.4],
    [0.72, 0.34],
    [0.5, 0.5],
  ]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.keyboard.press('Space');
    await page.waitForTimeout(1500);
  }
}
await shot('44-shots.png');
await browser.close();
