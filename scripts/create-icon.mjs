import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pngToIco from "png-to-ico";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.join(root, "build", "icon-source.png");
const pngPath = path.join(root, "build", "icon.png");
const icoPath = path.join(root, "build", "icon.ico");
const iconSize = 512;
const iconSizes = [16, 32, 48, 64, 128, 256];

function createSquircleMask(size) {
  const inset = 2;
  const radius = size / 2 - inset;
  const center = size / 2;
  const exponent = 0.5;
  const points = Array.from({ length: 512 }, (_, index) => {
    const angle = (index / 512) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const x = center + Math.sign(cos) * radius * Math.abs(cos) ** exponent;
    const y = center + Math.sign(sin) * radius * Math.abs(sin) ** exponent;
    return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(" ");

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><path d="${points}Z" fill="#fff"/></svg>`,
  );
}

const source = await readFile(sourcePath);
const mask = createSquircleMask(iconSize);
const maskedIcon = await sharp(source)
  .resize(iconSize, iconSize, { fit: "cover", position: "centre" })
  .ensureAlpha()
  .composite([{ input: mask, blend: "dest-in" }])
  .png()
  .toBuffer();

await writeFile(pngPath, maskedIcon);
const iconFrames = await Promise.all(
  iconSizes.map((size) =>
    sharp(maskedIcon)
      .resize(size, size, { kernel: sharp.kernel.lanczos3 })
      .png()
      .toBuffer(),
  ),
);
await writeFile(icoPath, await pngToIco(iconFrames));
console.log(`Created ${path.relative(root, pngPath)} and ${path.relative(root, icoPath)}.`);
