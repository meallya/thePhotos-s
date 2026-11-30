import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  calculateExportDimensions,
  calculateStripLayout,
  DEFAULT_STRIP_CONFIG,
} from "../src/lib/photobooth.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

test("horizontal frame uses balanced larger slot dimensions while preserving photo aspect ratio and export limits", () => {
  const vertical = calculateStripLayout({ ...DEFAULT_STRIP_CONFIG, layout: "vertical", photoCount: 4 });
  const horizontal = calculateStripLayout({ ...DEFAULT_STRIP_CONFIG, layout: "horizontal", photoCount: 4 });

  assert.equal(horizontal.photoWidth, 506);
  assert.equal(horizontal.photoHeight, 350);
  const ratioDiff = Math.abs((horizontal.photoWidth / horizontal.photoHeight) - (vertical.photoWidth / vertical.photoHeight));
  assert.ok(ratioDiff < 0.002, `horizontal and vertical aspect ratio should match: ${ratioDiff}`);
  assert.ok(horizontal.width > 2000);
  assert.ok(horizontal.height < horizontal.shortEdge);
  assert.ok(horizontal.brandY > horizontal.photoSlots[0].y + horizontal.photoSlots[0].height);
  assert.ok(horizontal.captionY > horizontal.brandY);

  const export3x = calculateExportDimensions(horizontal, 3);
  assert.ok(export3x.width <= 8192 && export3x.height <= 8192);
});

test("horizontal slot scaling preserves aspect ratio even under large padding", () => {
  const compact = calculateStripLayout({
    ...DEFAULT_STRIP_CONFIG,
    layout: "horizontal",
    padding: 64,
    photoCount: 4,
  });
  const ratio = compact.photoWidth / compact.photoHeight;
  assert.ok(Math.abs(ratio - (564 / 390)) < 0.02, `aspect ratio distorted: ${ratio}`);
});

test("camera preview area is enlarged across desktop and mobile while keeping 4/3 aspect ratio", () => {
  const retroCss = read("src/styles/retroCamera.css");
  const pageCss = read("src/styles/photobooth.css");

  assert.match(retroCss, /\.retro-camera\s*\{[^}]*width:\s*100%[^}]*max-width:\s*880px/s);
  assert.match(retroCss, /\.retro-camera-screen\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*3/s);
  assert.match(pageCss, /\.camera-popup\s*\{[^}]*width:\s*min\(960px,\s*100%\)/s);
  assert.match(pageCss, /\.camera-popup \.retro-camera\s*\{[^}]*width:\s*min\(100%,\s*880px/s);
  assert.match(pageCss, /\.final-strip-preview \.photo-strip-preview\.is-horizontal\s*\{\s*width:\s*min\(100%,680px\)/);
});
