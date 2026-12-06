// Draws the app icon: the in-app brand mark (four orange bars) on the soft peach tile used by
// 关于与帮助, as anti-aliased PNGs from 16 to 256 px, then packs them into assets/icons/app.ico.
// That one .ico becomes the EXE, window, taskbar, installer and shortcut icon.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import pngToIco from "png-to-ico";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "assets", "icons");
fs.mkdirSync(output, { recursive: true });

// The app's light-theme colours (app.css: --accent, --accent-soft).
const ACCENT = [0xc9, 0x64, 0x42];
const TILE_TOP = [0xf9, 0xee, 0xe7];
const TILE_BOTTOM = [0xf2, 0xdf, 0xd4];
const EDGE = [0xc9, 0x64, 0x42, 0.16]; // a faint rim so the tile reads on white backgrounds
// Bar heights as in the sidebar mark (8, 18, 12, 6 of 20 px), scaled to the tile.
const BAR_HEIGHTS = [0.27, 0.58, 0.39, 0.2];

const files = [];
for (const size of [16, 24, 32, 48, 64, 128, 256]) {
  const file = path.join(output, `icon-${size}.png`);
  fs.writeFileSync(file, PNG.sync.write(drawIcon(size)));
  files.push(file);
}
fs.writeFileSync(path.join(output, "app.ico"), await pngToIco(files));
console.log(`Icon set ready: ${output}`);

function drawIcon(size) {
  const inset = size >= 48 ? Math.round(size * 0.04) : size >= 32 ? 1 : 0;
  const tile = { x: inset, y: inset, w: size - inset * 2, h: size - inset * 2, r: (size - inset * 2) * 0.24 };
  const rim = Math.max(1, size / 64);
  // Whole-pixel bar widths and gaps keep small sizes crisp.
  const barWidth = Math.max(2, Math.round(size * 0.095));
  const gap = Math.max(1, Math.round(size * 0.07));
  const total = barWidth * 4 + gap * 3;
  const left = Math.round((size - total) / 2);
  const bars = BAR_HEIGHTS.map((ratio, index) => {
    const h = Math.max(2, Math.round(size * ratio));
    return { x: left + index * (barWidth + gap), y: Math.floor((size - h) / 2), w: barWidth, h, r: barWidth / 2 };
  });

  const png = new PNG({ width: size, height: size });
  const samples = size <= 64 ? 8 : 4;
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0; // premultiplied sums
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = px + (sx + 0.5) / samples; const y = py + (sy + 0.5) / samples;
          let colour = null; let alpha = 1;
          if (bars.some((bar) => inRoundRect(x, y, bar))) colour = ACCENT;
          else if (inRoundRect(x, y, tile)) {
            const t = (y - tile.y) / tile.h;
            colour = mix(TILE_TOP, TILE_BOTTOM, t);
            if (!inRoundRect(x, y, shrink(tile, rim))) colour = mix(colour, EDGE, EDGE[3]);
          } else alpha = 0;
          if (!alpha) continue;
          r += colour[0]; g += colour[1]; b += colour[2]; a += 1;
        }
      }
      const index = (py * size + px) * 4;
      const n = samples * samples;
      if (!a) { png.data[index + 3] = 0; continue; }
      png.data[index] = Math.round(r / a); png.data[index + 1] = Math.round(g / a); png.data[index + 2] = Math.round(b / a);
      png.data[index + 3] = Math.round((a / n) * 255);
    }
  }
  return png;
}

function inRoundRect(x, y, { x: left, y: top, w, h, r }) {
  if (x < left || y < top || x > left + w || y > top + h) return false;
  const cx = Math.max(left + r, Math.min(x, left + w - r));
  const cy = Math.max(top + r, Math.min(y, top + h - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function shrink(rect, by) {
  return { x: rect.x + by, y: rect.y + by, w: rect.w - by * 2, h: rect.h - by * 2, r: Math.max(0, rect.r - by) };
}

function mix(from, to, t) {
  return [0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * t);
}
