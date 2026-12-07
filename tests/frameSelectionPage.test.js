import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

test("FrameSelectionPage component exists and exports default", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /export default function FrameSelectionPage/);
  assert.match(component, /frame-selection-page/);
  assert.match(component, /Choose Your Frame/);
  assert.match(component, /CONTINUE TO PHOTOBOOTH/);
});

test("FrameSelectionPage renders frame categories and selection grid", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /frame-selection-categories/);
  assert.match(component, /CLASSIC FRAMES/);
  assert.match(component, /MY FRAMES/);
  assert.match(component, /frame-selection-grid/);
  assert.match(component, /FramePreview/);
});

test("FramePreview renders frame preview with photostrip preview", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /frame-preview-wrapper/);
  assert.match(component, /PhotoStripPreview/);
  assert.match(component, /frame-info/);
  assert.match(component, /frame-name/);
  assert.match(component, /frame-selected-indicator/);
});

test("FrameSelectionPage uses resolveFrameSlots for preview geometry", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /resolveFrameSlots/);
  assert.match(component, /DEFAULT_STRIP_CONFIG/);
  assert.match(component, /calculateExportDimensions/);
});

test("FrameSelectionPage supports vertical and horizontal layout previews", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /layout.*=.*"vertical"/);
  assert.match(component, /orientation.*=.*layout/);
});

test("FrameSelectionPage renders custom frames with MY FRAMES badge", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /frame-category-badge/);
  assert.match(component, /MY FRAMES/);
  assert.match(component, /frame\.isCustom/);
});

test("FrameSelectionPage disables Continue button until frame selected", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /disabled=\{!selectedFrame \|\| !!frameError\}/);
});

test("FrameSelectionPage does not initialize camera", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.doesNotMatch(component, /useCamera|startCamera|cameraOn/);
  assert.doesNotMatch(component, /RetroCamera/);
});

test("FrameSelectionPage CSS styles exist", () => {
  const styles = read("src/styles/photobooth.css");
  assert.match(styles, /\.frame-selection-page\s*\{/);
  assert.match(styles, /\.frame-selection-header\s*\{/);
  assert.match(styles, /\.frame-selection-continue\s*\{/);
  assert.match(styles, /\.frame-selection-categories\s*\{/);
  assert.match(styles, /\.frame-selection-grid\s*\{/);
  assert.match(styles, /\.frame-selection-card\s*\{/);
  assert.match(styles, /\.frame-preview-wrapper\s*\{/);
  assert.match(styles, /\.frame-info\s*\{/);
  assert.match(styles, /\.frame-selected-indicator\s*\{/);
  assert.match(styles, /\.my-frames-empty-state\s*\{/);
  assert.match(styles, /\.frame-selection-card\.selected\s*\{/);
});

test("FrameSelectionPage CSS responsive styles exist", () => {
  const styles = read("src/styles/photobooth.css");
  assert.match(styles, /@media\(max-width:850px\)\s*\{[\s\S]*?\.frame-selection-header\s*\{[\s\S]*?flex-direction:\s*column/);
  assert.match(styles, /@media\(max-width:650px\)\s*\{[\s\S]*?\.frame-selection-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,minmax\(0,1fr\)\)/);
});

test("FramePreview attaches canvasRef to an actual canvas element", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /<canvas ref=\{canvasRef\}/);
});

test("FramePreview imports loadCustomFrame for transparency processing", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /loadCustomFrame/);
});

test("FramePreview imports drawFrameOverlay for cover scaling", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /drawFrameOverlay/);
});

test("FramePreview uses drawFrameOverlay with cover scale mode for custom frames", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /drawFrameOverlay\(ctx, processedImg/);
  assert.match(component, /"cover"/);
});

test("FramePreview does not stretch custom frames with raw Image drawImage", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.doesNotMatch(component, /ctx\.drawImage\(img, 0, 0, layoutCalc\.width, layoutCalc\.height\)/);
});

test("FramePreview awaits loadCustomFrame before drawing", () => {
  const component = read("src/components/FrameSelectionPage.jsx");
  assert.match(component, /const processedImg = await loadCustomFrame/);
});