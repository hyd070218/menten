import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import pngToIco from "png-to-ico";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "assets", "icons");
fs.mkdirSync(output, { recursive: true });
const files = [];

for (const size of [16, 24, 32, 48, 64, 128, 256]) {
  const png = new PNG({ width: size, height: size });
  const radius = size * .17;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const edgeX = x < radius ? radius - x : x > size - radius ? x - (size - radius) : 0;
      const edgeY = y < radius ? radius - y : y > size - radius ? y - (size - radius) : 0;
      const outside = edgeX && edgeY && Math.hypot(edgeX, edgeY) > radius;
      const index = (y * size + x) * 4;
      if (outside) { png.data[index + 3] = 0; continue; }
      const blend = (x + y) / (size * 2);
      png.data[index] = Math.round(5 + blend * 10);
      png.data[index + 1] = Math.round(74 + blend * 55);
      png.data[index + 2] = Math.round(142 + blend * 70);
      png.data[index + 3] = 255;
    }
  }
  const bars = [
    [.17, .42, .075, .16], [.28, .32, .075, .36], [.39, .19, .075, .62],
    [.50, .27, .075, .46], [.61, .37, .075, .26], [.72, .29, .075, .42], [.83, .43, .055, .14],
  ];
  for (const [rx, ry, rw, rh] of bars) fillRounded(png, rx * size, ry * size, rw * size, rh * size, Math.max(1, size * .018), [255, 255, 255, 245]);
  fillCircle(png, size * .82, size * .79, size * .075, [255, 185, 0, 255]);
  const file = path.join(output, `icon-${size}.png`); fs.writeFileSync(file, PNG.sync.write(png)); files.push(file);
}

const ico = await pngToIco(files);
fs.writeFileSync(path.join(output, "app.ico"), ico);
console.log(`Icon set ready: ${output}`);

function fillRounded(png, x, y, width, height, radius, rgba) {
  const left = Math.max(0, Math.floor(x)); const right = Math.min(png.width, Math.ceil(x + width));
  const top = Math.max(0, Math.floor(y)); const bottom = Math.min(png.height, Math.ceil(y + height));
  for (let py = top; py < bottom; py += 1) for (let px = left; px < right; px += 1) {
    const cx = Math.max(x + radius, Math.min(px + .5, x + width - radius));
    const cy = Math.max(y + radius, Math.min(py + .5, y + height - radius));
    if (Math.hypot(px + .5 - cx, py + .5 - cy) <= radius) setPixel(png, px, py, rgba);
  }
}

function fillCircle(png, cx, cy, radius, rgba) {
  for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(png.height, Math.ceil(cy + radius)); y += 1) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(png.width, Math.ceil(cx + radius)); x += 1) {
      if (Math.hypot(x + .5 - cx, y + .5 - cy) <= radius) setPixel(png, x, y, rgba);
    }
  }
}

function setPixel(png, x, y, rgba) {
  const index = (y * png.width + x) * 4;
  png.data[index] = rgba[0]; png.data[index + 1] = rgba[1]; png.data[index + 2] = rgba[2]; png.data[index + 3] = rgba[3];
}

