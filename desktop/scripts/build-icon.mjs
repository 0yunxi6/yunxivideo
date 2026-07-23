import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.resolve(root, "..", "frontend", "public", "favicon.svg");
const outputDir = path.join(root, "build");
await mkdir(outputDir, { recursive: true });
await sharp(source).resize(512, 512).png().toFile(path.join(outputDir, "icon.png"));
