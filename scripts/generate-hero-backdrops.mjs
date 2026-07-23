import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, "..");
const heroDir = path.join(rootDir, "frontend", "public", "hero");
const outputDir = path.join(heroDir, "wide");
const width = 2560;
const height = 1024;

const assets = [
  {
    output: "diwu-limian.webp",
    source: "https://pic.ry-pic.com/upload/vod/20260718-1/c25fd845a4344e94edd2b90e640813e1.webp",
  },
  {
    output: "erlonghu-cunnuan-huakai-3.webp",
    source: "https://pic.ry-pic.com/upload/vod/20260717-1/b75b44485a3c994c072557df6abf7162.webp",
  },
  {
    output: "yegou-gutou.webp",
    source: "https://pic.ry-pic.com/upload/vod/20260705-1/4cf40402f592a64351fbd454cb8ef718.webp",
  },
  { output: "biandou-ai-men-mian.webp", source: path.join(heroDir, "biandou-ai-men-mian.webp") },
  { output: "zhongmoyuan.webp", source: path.join(heroDir, "zhongmoyuan.webp") },
  {
    output: "xiaofang.webp",
    source: "https://pic.ry-pic.com/upload/vod/20260713-1/cc7d191f14144d075a545ed5856d0ba3.webp",
  },
  { output: "baihua-sha.webp", source: path.join(heroDir, "baihua-sha.webp") },
  { output: "jiuge-dankong.webp", source: path.join(heroDir, "jiuge-dankong.webp") },
  { output: "canru-fanxing.webp", source: path.join(heroDir, "canru-fanxing.webp") },
  { output: "quegu.webp", source: path.join(heroDir, "quegu.webp") },
];

async function readSource(source) {
  if (!source.startsWith("http")) return fs.readFile(source);
  const response = await fetch(source, {
    headers: {
      accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      referer: new URL(source).origin,
      "user-agent": "Mozilla/5.0 Chrome/126 Safari/537.36",
    },
  });
  if (!response.ok) throw new Error(`${source} returned ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function featherMask(maskWidth, maskHeight) {
  return Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${maskWidth}" height="${maskHeight}">
      <defs>
        <linearGradient id="fade" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="white" stop-opacity="0"/>
          <stop offset="0.18" stop-color="white" stop-opacity="1"/>
          <stop offset="0.92" stop-color="white" stop-opacity="1"/>
          <stop offset="1" stop-color="white" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#fade)"/>
    </svg>
  `);
}

async function makeWideBackdrop(input) {
  const metadata = await sharp(input).metadata();
  const ratio = (metadata.width ?? 1) / (metadata.height ?? 1);

  if (ratio >= 1.42 && (metadata.width ?? 0) >= 1600) {
    return sharp(input)
      .resize(width, height, { fit: "cover", position: sharp.strategy.attention })
      .sharpen({ sigma: 0.55 })
      .modulate({ brightness: 0.96, saturation: 1.04 })
      .webp({ quality: 86, smartSubsample: true })
      .toBuffer();
  }

  const background = await sharp(input)
    .resize(width, height, { fit: "cover", position: sharp.strategy.attention })
    .blur(34)
    .modulate({ brightness: 0.67, saturation: 1.16 })
    .toBuffer();

  const foregroundBox = ratio > 1 ? { width: 1720, height: 984 } : { width: 940, height: 984 };
  const foreground = await sharp(input)
    .resize(foregroundBox.width, foregroundBox.height, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
      kernel: sharp.kernel.lanczos3,
    })
    .sharpen({ sigma: 0.9, m1: 0.7, m2: 1.5, x1: 2, y2: 10, y3: 20 })
    .ensureAlpha()
    .composite([{ input: featherMask(foregroundBox.width, foregroundBox.height), blend: "dest-in" }])
    .png()
    .toBuffer();

  return sharp(background)
    .composite([
      {
        input: foreground,
        left: width - foregroundBox.width - 80,
        top: Math.round((height - foregroundBox.height) / 2),
      },
    ])
    .webp({ quality: 86, smartSubsample: true })
    .toBuffer();
}

await fs.mkdir(outputDir, { recursive: true });

for (const asset of assets) {
  const source = await readSource(asset.source);
  const output = await makeWideBackdrop(source);
  const destination = path.join(outputDir, asset.output);
  await fs.writeFile(destination, output);
  const metadata = await sharp(output).metadata();
  console.log(`${asset.output}: ${metadata.width}x${metadata.height}, ${output.length} bytes`);
}
