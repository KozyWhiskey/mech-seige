/**
 * Builds the full 13-weapon icon set for Mech Siege from the Neo Foundry refs.
 *
 * The refs painted their weapons onto card / panel backgrounds, at three
 * different scales across two files. Cropping alone gives icons that sit on
 * mismatched rectangles at mismatched sizes, so each one goes through:
 *
 *   crop  -> flood-fill the background out from the border
 *         -> dilate 1px (restores the ink outline the fill nibbles)
 *         -> trim to the alpha bounding box
 *         -> scale to fit a single normalised canvas, centred
 *
 * The result is 13 transparent icons that are all the same size and all read
 * at the same visual weight, so they drop onto any card tint or panel row.
 *
 * These are PLACEHOLDER assets — see docs/ART-DIRECTION.md §7. Final art
 * should land at the same paths and the same canvas size, at which point this
 * script stops being needed.
 *
 * Playwright is deliberately NOT a repo dependency — regenerating placeholder
 * art is a once-in-a-while chore, not part of build or test, and it isn't
 * worth putting a browser download in everyone's install.
 *
 * Usage (from the repo root):
 *   npm i --no-save playwright && npx playwright install chromium
 *   node tools/art/build-weapon-icons.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error(
    'This tool needs Playwright, which is not a repo dependency by design.\n' +
      '  npm i --no-save playwright && npx playwright install chromium',
  );
  process.exit(1);
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const REFS = join(ROOT, 'packages/client/public/art/refs');
const OUT = join(ROOT, 'packages/client/public/art/neo');
mkdirSync(OUT, { recursive: true });

const CANVAS = { w: 224, h: 84, pad: 5 };

/**
 * name -> [srcFile, x, y, w, h]
 * Rects measured off ruler-annotated probes of each ref. They must stay
 * clear of the refs' own lettering, card borders and family glyphs — the
 * flood fill removes a background, it can't remove text.
 */
const SRC = {
  // --- loadout ref: the 3x3 weapon card grid -------------------------------
  'wpn-ac20': ['neo-foundry-loadout.png', 710, 225, 200, 75],
  'wpn-ac10': ['neo-foundry-loadout.png', 946, 225, 200, 75],
  'wpn-lbx10': ['neo-foundry-loadout.png', 1182, 225, 200, 75],
  'wpn-erlarge': ['neo-foundry-loadout.png', 710, 515, 200, 70],
  'wpn-ermed': ['neo-foundry-loadout.png', 946, 515, 200, 70],
  'wpn-ersml': ['neo-foundry-loadout.png', 1182, 515, 200, 70],
  'wpn-mpr12': ['neo-foundry-loadout.png', 710, 762, 200, 56],
  'wpn-srm6': ['neo-foundry-loadout.png', 946, 762, 200, 56],
  'wpn-lrm10': ['neo-foundry-loadout.png', 1182, 762, 200, 56],

  // --- hangar ref: the right-hand LOADOUT panel thumbnails -----------------
  // Four more painted modules, which is exactly what the utility family
  // needed. Rects dodge the small family glyph at each row's top-right.
  'wpn-lrm20': ['neo-foundry-hangar.png', 1364, 445, 118, 95],
  'wpn-snp9': ['neo-foundry-hangar.png', 1332, 580, 172, 52],
  'wpn-ecm1': ['neo-foundry-hangar.png', 1364, 660, 92, 66],
  'wpn-jumpjet': ['neo-foundry-hangar.png', 1366, 762, 86, 70],
};

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('about:blank');

const cache = {};
for (const [name, [file, x, y, w, h]] of Object.entries(SRC)) {
  cache[file] ??= readFileSync(join(REFS, file)).toString('base64');
  const out = await page.evaluate(
    async ({ b64, x, y, w, h, CANVAS }) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + b64;
      await img.decode();

      const src = document.createElement('canvas');
      src.width = w;
      src.height = h;
      const sx = src.getContext('2d', { willReadFrequently: true });
      sx.drawImage(img, x, y, w, h, 0, 0, w, h);
      const d = sx.getImageData(0, 0, w, h);
      const p = d.data;
      const at = (px, py) => (py * w + px) * 4;

      // --- 1. Flood fill the background in from every border pixel ---------
      // Connectivity is what makes this safe: even where the card body and
      // the weapon's ink outline are a similar dark value, the fill can only
      // reach the outline from outside and stops against the lit body behind
      // it. A luminance threshold alone would punch holes straight through
      // the weapon's own shadows.
      const seeds = [];
      for (let px = 0; px < w; px++) {
        seeds.push([px, 0], [px, h - 1]);
      }
      for (let py = 0; py < h; py++) {
        seeds.push([0, py], [w - 1, py]);
      }
      // Background reference = the three most common colours around the
      // border ring, NOT an average of the four corners. On the tighter
      // crops the weapon runs right to the edge, so a corner can land on the
      // gun; averaging then yields a colour matching nothing and the fill
      // silently removes zero pixels. Taking modes also copes with the
      // vignette the refs paint across each card.
      const ring = new Map();
      for (const [px, py] of seeds) {
        const i = at(px, py);
        const k = ((p[i] >> 3) << 10) | ((p[i + 1] >> 3) << 5) | (p[i + 2] >> 3);
        const e = ring.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
        e.n++; e.r += p[i]; e.g += p[i + 1]; e.b += p[i + 2];
        ring.set(k, e);
      }
      const bgs = [...ring.values()]
        .sort((a, z) => z.n - a.n)
        .slice(0, 3)
        .map((e) => [e.r / e.n, e.g / e.n, e.b / e.n]);

      const TOL = 30;
      const near = (i) => {
        for (const bg of bgs) {
          const dr = p[i] - bg[0];
          const dg = p[i + 1] - bg[1];
          const db = p[i + 2] - bg[2];
          if (dr * dr + dg * dg + db * db <= TOL * TOL) return true;
        }
        return false;
      };

      const removed = new Uint8Array(w * h);
      const stack = [];

      // Force the outer 2px ring to background before seeding. A card border
      // clipped by a pixel or two survives as a tall thin sliver that the
      // speck filter can't catch (it's big enough) and that then dominates
      // the trim bounding box, shrinking the weapon inside the canvas. The
      // dilate step gives back the pixel this costs a weapon that runs to
      // the edge.
      const RING = 2;
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          if (px < RING || py < RING || px >= w - RING || py >= h - RING) {
            removed[py * w + px] = 1;
            stack.push(px, py);
          }
        }
      }

      for (const [px, py] of seeds) {
        const i = at(px, py);
        if (!removed[py * w + px] && near(i)) {
          removed[py * w + px] = 1;
          stack.push(px, py);
        }
      }
      while (stack.length) {
        const py = stack.pop();
        const px = stack.pop();
        for (const [nx, ny] of [
          [px + 1, py],
          [px - 1, py],
          [px, py + 1],
          [px, py - 1],
        ]) {
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const k = ny * w + nx;
          if (removed[k]) continue;
          if (!near(at(nx, ny))) continue;
          removed[k] = 1;
          stack.push(nx, ny);
        }
      }

      // --- 2. Dilate the kept region by 1px --------------------------------
      // The fill always nibbles the outermost ring of the ink outline, and
      // that outline is most of what makes these read as graphic-novel art
      // rather than mush. Growing the kept mask back by one pixel restores it.
      const keep = new Uint8Array(w * h);
      for (let k = 0; k < w * h; k++) keep[k] = removed[k] ? 0 : 1;
      const grown = keep.slice();
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          if (keep[py * w + px]) continue;
          for (const [nx, ny] of [
            [px + 1, py],
            [px - 1, py],
            [px, py + 1],
            [px, py - 1],
          ]) {
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            if (keep[ny * w + nx]) {
              grown[py * w + px] = 1;
              break;
            }
          }
        }
      }
      // --- 2b. Drop specks -------------------------------------------------
      // Card texture and the refs' painted noise leave a few isolated islands
      // the fill can't reach. Anything much smaller than the weapon itself is
      // dirt, and it wrecks the trim step by inflating the bounding box.
      const label = new Int32Array(w * h).fill(-1);
      const sizes = [];
      for (let start = 0; start < w * h; start++) {
        if (!grown[start] || label[start] >= 0) continue;
        const id = sizes.length;
        let n = 0;
        const q = [start];
        label[start] = id;
        while (q.length) {
          const cur = q.pop();
          n++;
          const cx2 = cur % w;
          const cy2 = (cur - cx2) / w;
          for (const [nx, ny] of [
            [cx2 + 1, cy2],
            [cx2 - 1, cy2],
            [cx2, cy2 + 1],
            [cx2, cy2 - 1],
          ]) {
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const k2 = ny * w + nx;
            if (!grown[k2] || label[k2] >= 0) continue;
            label[k2] = id;
            q.push(k2);
          }
        }
        sizes.push(n);
      }
      const biggest = sizes.length ? Math.max(...sizes) : 0;
      const minKeep = Math.max(24, biggest * 0.02);
      for (let k = 0; k < w * h; k++) {
        if (grown[k] && sizes[label[k]] < minKeep) grown[k] = 0;
      }

      for (let k = 0; k < w * h; k++) if (!grown[k]) p[k * 4 + 3] = 0;
      sx.putImageData(d, 0, 0);

      // --- 3. Trim to the alpha bounding box -------------------------------
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          if (p[at(px, py) + 3] > 12) {
            if (px < x0) x0 = px;
            if (px > x1) x1 = px;
            if (py < y0) y0 = py;
            if (py > y1) y1 = py;
          }
        }
      }
      if (x1 < 0) return { url: src.toDataURL('image/png'), kept: 0 };
      const cw = x1 - x0 + 1;
      const ch = y1 - y0 + 1;

      // --- 4. Fit onto the shared canvas -----------------------------------
      const dst = document.createElement('canvas');
      dst.width = CANVAS.w;
      dst.height = CANVAS.h;
      const dx = dst.getContext('2d');
      dx.imageSmoothingEnabled = true;
      dx.imageSmoothingQuality = 'high';
      const avail = { w: CANVAS.w - CANVAS.pad * 2, h: CANVAS.h - CANVAS.pad * 2 };
      const s = Math.min(avail.w / cw, avail.h / ch);
      const rw = cw * s;
      const rh = ch * s;
      dx.drawImage(src, x0, y0, cw, ch, (CANVAS.w - rw) / 2, (CANVAS.h - rh) / 2, rw, rh);

      const total = w * h;
      let kept = 0;
      for (let k = 0; k < total; k++) if (grown[k]) kept++;
      return { url: dst.toDataURL('image/png'), kept: Math.round((kept / total) * 100), cw, ch };
    },
    { b64: cache[file], x, y, w, h, CANVAS },
  );

  const buf = Buffer.from(out.url.split(',')[1], 'base64');
  writeFileSync(join(OUT, `${name}.png`), buf);
  console.log(
    `  ${name.padEnd(14)} content ${String(out.cw).padStart(3)}x${String(out.ch).padStart(2)}` +
      `  kept ${String(out.kept).padStart(2)}%  ${(buf.length / 1024).toFixed(0)}kb`,
  );
}

await browser.close();
console.log('\nwrote', Object.keys(SRC).length, 'icons to', OUT);
