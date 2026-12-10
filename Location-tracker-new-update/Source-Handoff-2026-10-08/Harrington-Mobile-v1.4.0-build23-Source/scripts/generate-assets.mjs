import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import sharp from "sharp";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, "..");
const assetDirectory = path.join(projectDirectory, "assets");
const markPath = path.join(assetDirectory, "harrington-mark.png");
const wordmarkPath = path.join(assetDirectory, "harrington-wordmark.png");
const background = { r: 244, g: 247, b: 245, alpha: 1 };

await mkdir(assetDirectory, { recursive: true });

// Use the supplied official artwork directly. No cropping, redraw, or
// generative step is applied to either the mark or the wordmark.
const iconMark = await sharp(markPath)
  .resize({ width: 520, height: 575, fit: "inside", withoutEnlargement: false })
  .png()
  .toBuffer();

await sharp({
  create: { width: 1024, height: 1024, channels: 4, background },
})
  .composite([{ input: iconMark, gravity: "center" }])
  .png()
  .toFile(path.join(assetDirectory, "icon.png"));

const adaptiveMark = await sharp(markPath)
  .resize({ width: 430, height: 475, fit: "inside", withoutEnlargement: false })
  .png()
  .toBuffer();

await sharp({
  create: {
    width: 1024,
    height: 1024,
    channels: 4,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  },
})
  .composite([{ input: adaptiveMark, gravity: "center" }])
  .png()
  .toFile(path.join(assetDirectory, "adaptive-icon.png"));

const wordmark = await sharp(wordmarkPath)
  .resize({ width: 1080, height: 250, fit: "inside", withoutEnlargement: false })
  .png()
  .toBuffer();

await sharp({
  create: { width: 1600, height: 900, channels: 4, background },
})
  .composite([{ input: wordmark, gravity: "center" }])
  .png()
  .toFile(path.join(assetDirectory, "splash.png"));

console.log(`Generated native artwork in ${assetDirectory}`);
