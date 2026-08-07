import { chromium } from 'playwright';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on('console', (m) => {
  if (m.type() === 'error') console.log('ERR', m.text());
});

await page.goto('http://localhost:5173/', { waitUntil: 'networkidle', timeout: 45000 });
await page.waitForTimeout(600);

async function shot(name) {
  await page.screenshot({ path: join(outDir, name), fullPage: true });
  console.log('shot', name, 'url-ish title=', await page.title());
}

async function clickText(re) {
  const el = page.getByRole('button', { name: re });
  if (await el.count()) {
    await el.first().click();
    await page.waitForTimeout(700);
    return true;
  }
  const any = page.locator('button,a,[role="button"]').filter({ hasText: re });
  if (await any.count()) {
    await any.first().click();
    await page.waitForTimeout(700);
    return true;
  }
  return false;
}

// Guest
await page.locator('input').first().fill('ArtDirector').catch(() => {});
await clickText(/guest|deploy callsign|enter hangar|play as guest/i);
await page.waitForTimeout(1000);
await shot('10-auth.png');

// Blast through induction
for (let i = 0; i < 8; i++) {
  const skipped = await clickText(/skip setup|skip/i);
  const took = await clickText(/take the|continue|confirm|next|finish|done|registry|checkout/i);
  if (!skipped && !took) break;
  await shot(`11-onboard-${i}.png`);
}

await shot('12-post-onboard.png');

// Hangar bay / loadout for weapons
await clickText(/hangar bay|open hangar|fabrication|loadout/i);
await page.waitForTimeout(500);
await shot('13-hangar-bay.png');

// Back / Play
await clickText(/^back$/i);
await clickText(/^play$/i);
await page.waitForTimeout(500);
await shot('14-play.png');

// Quick match deploy
await clickText(/quick match|deploy|launch|start/i);
await page.waitForTimeout(500);
const deploy = page.getByRole('button', { name: /deploy|launch|start|fight|begin/i });
if (await deploy.count()) {
  await deploy.last().click();
  await page.waitForTimeout(3500);
}
await shot('15-match.png');

// Try fire
const canvas = page.locator('canvas').last();
if (await canvas.count()) {
  const box = await canvas.boundingBox();
  if (box) {
    console.log('canvas', box);
    for (const [fx, fy] of [
      [0.6, 0.4],
      [0.72, 0.35],
      [0.5, 0.5],
    ]) {
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
      await page.waitForTimeout(150);
      await page.keyboard.press('Space');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1000);
    }
  }
}
await shot('16-after-shots.png');

// Dump visible text for debug
const bodyText = await page.locator('body').innerText().catch(() => '');
console.log('BODY SNIP:', bodyText.slice(0, 500).replace(/\n/g, ' | '));

await browser.close();
