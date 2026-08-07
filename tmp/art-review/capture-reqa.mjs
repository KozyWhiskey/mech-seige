import { chromium } from 'playwright';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.setDefaultTimeout(20000);
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CERR', m.text());
});

const shot = async (n) => {
  const path = join(outDir, n);
  await page.screenshot({ path, fullPage: true });
  console.log('SHOT', n);
  return path;
};

const callsign = 'RQ' + Date.now().toString(36).slice(-6);

await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
await page.waitForTimeout(400);
await page.getByRole('tab', { name: /Play as guest/i }).click();
await page.locator('input').first().fill(callsign);
await page.getByRole('button', { name: /Drop in now/i }).click();
await page.waitForTimeout(2000);

const cards = page.locator('button.chassis-card');
const nCards = await cards.count();
console.log('cards', nCards);
if (nCards === 0) {
  console.log('body', (await page.locator('body').innerText()).slice(0, 400));
  await shot('rq-fail-auth.png');
  await browser.close();
  process.exit(1);
}

// Skirmisher = Centurion (S,M,M) fits AC + Mortar + LRM
await cards.nth(1).click();
await page.getByRole('button', { name: /Take the/i }).click();
await page.locator('input').last().fill('REQA UNIT');
await page.getByRole('button', { name: /Register unit/i }).click();
await page.getByRole('button', { name: /Skip the tutorial/i }).click();
await page.getByRole('button', { name: /Skip to hangar/i }).click();
await page.waitForTimeout(1200);

// Open hangar bay / loadout
await page.getByRole('button', { name: /hangar bay|Open hangar|Fabrication/i }).first().click();
await page.waitForTimeout(1000);

// Ensure Skirmisher chassis selected
const skirm = page.locator('button').filter({ hasText: /Centurion|Skirmisher/i }).first();
if (await skirm.count()) await skirm.click().catch(() => {});
await page.waitForTimeout(300);

const hardpoints = page.locator('button.hardpoint-row');
const weaponByName = async (name) =>
  page.locator('button.weapon-row').filter({ hasText: name }).first();

async function equipSlot(slotIndex, weaponName) {
  const hp = hardpoints.nth(slotIndex);
  if (await hp.count()) {
    // Clear if filled
    const clear = hp.locator('.linkbtn', { hasText: /Clear/i });
    if (await clear.count()) await clear.click().catch(() => {});
    await hp.click();
  }
  await page.waitForTimeout(150);
  const w = await weaponByName(weaponName);
  if (!(await w.count())) {
    console.log('MISSING WEAPON', weaponName);
    return;
  }
  await w.click();
  await page.waitForTimeout(200);
  console.log('equipped', slotIndex, weaponName);
}

await equipSlot(0, 'AC/5 Autocannon');
await equipSlot(1, 'Thumper Mortar');
await equipSlot(2, 'LRM-8 Swarm');

// Do NOT click Save (opens modal). Cancel if one appears.
await page.getByRole('button', { name: /^Cancel$/i }).click({ timeout: 1500 }).catch(() => {});
await page.keyboard.press('Escape').catch(() => {});
await page.waitForTimeout(300);

// Hangar bay shot with armed silhouette visible
await shot('rq-loadout.png');

await page.getByRole('button', { name: /^Back$/i }).click({ force: true }).catch(() => {});
await page.waitForTimeout(800);
await page.getByRole('button', { name: /^Cancel$/i }).click({ timeout: 1000 }).catch(() => {});
await shot('rq-hangar.png');

// Deploy quick match
await page.locator('button.cmdbar__link').filter({ hasText: /^Play$/ }).click({ force: true });
await page.waitForTimeout(700);

const deploy = page.getByRole('button', { name: /Deploy|Quick match|Launch|Start|Fight/i });
console.log('deploy', await deploy.allTextContents());
if (await deploy.count()) {
  await deploy.last().click();
  await page.waitForTimeout(5500);
}
await shot('rq-match.png');

const canvas = page.locator('canvas').last();
const box = await canvas.boundingBox();
console.log('canvas', box);
if (box && box.width > 200) {
  for (const [fx, fy] of [
    [0.58, 0.42],
    [0.68, 0.36],
    [0.52, 0.5],
  ]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.keyboard.press('Space');
    await page.waitForTimeout(1600);
  }
}
await shot('rq-shots.png');
await browser.close();
console.log('done');
