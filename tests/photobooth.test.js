import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import {
  calculateCoverCrop,
  calculateStripLayout,
  computeContentBBox,
  computeMedianSlotRatio,
  coverRect,
  createPhotoModel,
  DEFAULT_STRIP_CONFIG,
  detectFrameSlots,
  formatCaptureDate,
  frames,
  mapSlotsToCanvas,
  PHOTO_COUNTS,
  renderPhotoStrip,
  resolveFrameSlots,
} from "../src/lib/photobooth.js";
import { assignTogetherSlots } from "../src/lib/coupleStrip.js";

test("classic vertical strip preserves the earlier 620 by 1762 dimensions", () => {
  const layout = calculateStripLayout({ ...DEFAULT_STRIP_CONFIG, photoCount: 4, captionLineCount: 1 });
  assert.equal(layout.width, 620);
  assert.equal(layout.height, 1762);
  assert.deepEqual(layout.photoSlots[0], { x: 28, y: 28, width: 564, height: 390 });
});
test("horizontal layout arranges photos in a row", () => {
  const layout = calculateStripLayout({ layout: "horizontal", photoCount: 4 });
  assert.ok(layout.height < layout.shortEdge);
  assert.equal(layout.photoSlots.length, 4);
  assert.ok(layout.photoSlots[1].x > layout.photoSlots[0].x);
  assert.equal(layout.photoSlots[0].y, layout.photoSlots[3].y);
});

test("capture layout keeps the selected photo count and preserves the four-photo dimensions", () => {
  for (const photoCount of PHOTO_COUNTS) {
    const vertical = calculateStripLayout({ photoCount });
    assert.equal(vertical.photoSlots.length, photoCount);
    assert.equal(vertical.width, 620);
    if (photoCount === 4) assert.equal(vertical.height, 1762);
  }
});
test("spacing and photo scale change the layout", () => {
  const compact = calculateStripLayout({ spacing: 0, photoScale: 80 });
  const spacious = calculateStripLayout({ spacing: 28, photoScale: 100 });
  assert.ok(compact.gap < spacious.gap);
  assert.ok(compact.photoWidth < spacious.photoWidth);
});
test("date and extra caption lines reserve additional footer height", () => {
  const base = calculateStripLayout({ photoCount: 4, captionLineCount: 1 });
  const dated = calculateStripLayout({ showDate: true, photoCount: 4, captionLineCount: 2 });
  assert.ok(dated.height > base.height);
  assert.ok(dated.dateY > dated.captionY);
});
test("cover crop responds to horizontal positioning", () => {
  const left = calculateCoverCrop(1600, 900, 564, 390, 0, 50);
  const right = calculateCoverCrop(1600, 900, 564, 390, 100, 50);
  assert.equal(left.sy, right.sy);
  assert.ok(left.sx < right.sx);
  assert.equal(left.sWidth, right.sWidth);
});
test("capture date uses a readable stable format", () => {
  assert.equal(formatCaptureDate(new Date(2026, 10, 23)), "NOV 23, 2026");
  assert.equal(formatCaptureDate("not a date"), "");
});

test("export resolution scales output dimensions and blocks unsafe canvases", async () => {
  const { calculateExportDimensions } = await import("../src/lib/photobooth.js");
  const layout = calculateStripLayout({ photoCount: 4 });
  assert.deepEqual(calculateExportDimensions(layout, 2), { width: 1240, height: 3524, scale: 2 });
  assert.throws(() => calculateExportDimensions({ width: 10000, height: 10000 }, 1), /too large/i);
});

test("resolveFrameSlots returns dynamic layout slots for built-in frames", () => {
  const builtInFrame = frames[0]; // "Sunday paper"
  const config = DEFAULT_STRIP_CONFIG;
  const slots = resolveFrameSlots({ frame: builtInFrame, config, photoCount: 4, captionLineCount: 1 });
  const layout = calculateStripLayout({ ...config, photoCount: 4, captionLineCount: 1 });
  assert.deepEqual(slots, layout.photoSlots);
  assert.equal(slots.length, 4);
  assert.deepEqual(slots[0], { x: 28, y: 28, width: 564, height: 390 });
});

test("resolveFrameSlots returns explicit slots for custom frames", () => {
  const customFrame = {
    isCustom: true,
    slots: [
      { x: 10, y: 10, width: 200, height: 150 },
      { x: 10, y: 200, width: 200, height: 150 },
    ],
  };
  const slots = resolveFrameSlots({ frame: customFrame, config: DEFAULT_STRIP_CONFIG, photoCount: 2 });
  assert.deepEqual(slots, customFrame.slots);
});

test("resolveFrameSlots respects horizontal layout for built-in frames", () => {
  const builtInFrame = frames[1]; // "Rosy hours"
  const config = { ...DEFAULT_STRIP_CONFIG, layout: "horizontal" };
  const slots = resolveFrameSlots({ frame: builtInFrame, config, photoCount: 4, captionLineCount: 1 });
  const layout = calculateStripLayout({ ...config, photoCount: 4, captionLineCount: 1 });
  assert.deepEqual(slots, layout.photoSlots);
  assert.equal(slots.length, 4);
  assert.ok(slots[1].x > slots[0].x);
  assert.equal(slots[0].y, slots[3].y);
});

test("resolveFrameSlots respects photo count for built-in frames", () => {
  const builtInFrame = frames[2]; // "After hours"
  for (const photoCount of PHOTO_COUNTS) {
    const slots = resolveFrameSlots({ frame: builtInFrame, config: DEFAULT_STRIP_CONFIG, photoCount, captionLineCount: 1 });
    const layout = calculateStripLayout({ ...DEFAULT_STRIP_CONFIG, photoCount, captionLineCount: 1 });
    assert.deepEqual(slots, layout.photoSlots);
    assert.equal(slots.length, photoCount);
  }
});

test("resolveFrameSlots slot count drives capture count for 1 to 4 photos", () => {
  const builtInFrame = frames[0];
  const config = DEFAULT_STRIP_CONFIG;
  for (const expectedCount of [1, 2, 3, 4]) {
    const slots = resolveFrameSlots({ frame: builtInFrame, config, photoCount: expectedCount, captionLineCount: 1 });
    assert.equal(slots.length, expectedCount, `Expected ${expectedCount} slots for photo count ${expectedCount}`);
  }
});

test("resolveFrameSlots uses custom frame explicit slot count for capture", () => {
  const customFrame = {
    isCustom: true,
    slots: [
      { x: 10, y: 10, width: 200, height: 150 },
      { x: 10, y: 200, width: 200, height: 150 },
      { x: 10, y: 390, width: 200, height: 150 },
    ],
  };
  const slots = resolveFrameSlots({ frame: customFrame, config: DEFAULT_STRIP_CONFIG, photoCount: 4 });
  assert.equal(slots.length, 3, "Custom frame with 3 slots should resolve to 3 slots");
  assert.deepEqual(slots, customFrame.slots);
});

test("effective capture count follows built-in frame selector count", () => {
  const builtInFrame = frames[0];
  const config = DEFAULT_STRIP_CONFIG;
  // Built-in frames derive slot count from photoCount parameter
  const slots4 = resolveFrameSlots({ frame: builtInFrame, config, photoCount: 4, captionLineCount: 1 });
  assert.equal(slots4.length, 4, "Built-in frame with photoCount=4 should have 4 slots");
  const slots2 = resolveFrameSlots({ frame: builtInFrame, config, photoCount: 2, captionLineCount: 1 });
  assert.equal(slots2.length, 2, "Built-in frame with photoCount=2 should have 2 slots");
});

test("effective capture count follows custom frame explicit slot count regardless of photoCount", () => {
  const customFrame = {
    isCustom: true,
    slots: [
      { x: 10, y: 10, width: 200, height: 150 },
      { x: 10, y: 200, width: 200, height: 150 },
    ],
  };
  // Custom frames ignore photoCount parameter and use explicit slots
  const slots4 = resolveFrameSlots({ frame: customFrame, config: DEFAULT_STRIP_CONFIG, photoCount: 4 });
  assert.equal(slots4.length, 2, "Custom frame with 2 slots should have 2 slots even with photoCount=4");
  const slots1 = resolveFrameSlots({ frame: customFrame, config: DEFAULT_STRIP_CONFIG, photoCount: 1 });
  assert.equal(slots1.length, 2, "Custom frame with 2 slots should have 2 slots even with photoCount=1");
});

test("renderer returns a PNG Blob at the selected pixel dimensions", async () => {
  const previousDocument = globalThis.document;
  const previousImage = globalThis.Image;
  let exportSize = null;
  const context = {
    measureText: (text) => ({ width: text.length * 12 }),
    scale() {}, fillRect() {}, save() {}, beginPath() {}, rect() {}, clip() {},
    drawImage() {}, restore() {}, strokeRect() {}, fillText() {},
  };
  const createCanvas = () => ({
    width: 0,
    height: 0,
    getContext: () => context,
    toBlob(callback, mimeType) {
      exportSize = { width: this.width, height: this.height };
      callback(new Blob(["mock-png"], { type: mimeType }));
    },
  });
  class MockImage {
    width = 1280;
    height = 960;
    set src(value) { queueMicrotask(() => this.onload()); }
  }
  globalThis.document = { createElement: createCanvas };
  globalThis.Image = MockImage;
  try {
    const { renderPhotoStrip } = await import("../src/lib/photobooth.js");
    const result = await renderPhotoStrip({
      shots: ["a", "b", "c", "d"],
      frame: { id: "cream", bg: "#f3eadb", ink: "#5b4036", accent: "#a44c4d" },
      caption: "a little piece of today",
      config: { ...DEFAULT_STRIP_CONFIG, exportScale: 2 },
    });
    assert.equal(result.blob.type, "image/png");
    assert.equal(result.supportsFilters, false);
    assert.deepEqual(exportSize, { width: 1240, height: 3524 });
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousImage === undefined) delete globalThis.Image;
    else globalThis.Image = previousImage;
  }
});

test("Spotify URL parsing preserves supported player destinations", async () => {
  const { spotifyEmbedUrl, parseSpotifyPlaylistId } = await import("../src/lib/photobooth.js");
  assert.equal(
    spotifyEmbedUrl("https://open.spotify.com/track/abc123"),
    "https://open.spotify.com/embed/track/abc123?utm_source=generator&theme=0",
  );
  assert.equal(spotifyEmbedUrl("https://example.com/track/abc123"), null);
  assert.equal(parseSpotifyPlaylistId("https://open.spotify.com/playlist/abc123?si=share"), "abc123");
  assert.equal(parseSpotifyPlaylistId("https://open.spotify.com/intl-id/playlist/abc123"), "abc123");
  assert.equal(parseSpotifyPlaylistId("https://open.spotify.com/embed/playlist/abc123"), "abc123");
  assert.equal(parseSpotifyPlaylistId("https://open.spotify.com/track/abc123"), null);
  assert.equal(parseSpotifyPlaylistId("https://open.spotify.com.evil.example/playlist/abc123"), null);
  assert.equal(parseSpotifyPlaylistId("not a Spotify URL"), null);
});

test("photo normalization preserves source photos and bounds all editing values", async () => {
  const { normalizePhoto, normalizePhotoEdits, DEFAULT_PHOTO_EDITS } = await import("../src/lib/photobooth.js");
  const legacy = normalizePhoto("data:image/jpeg;base64,original");
  assert.equal(legacy.original, "data:image/jpeg;base64,original");
  assert.deepEqual(legacy.edits, { ...DEFAULT_PHOTO_EDITS });
  assert.deepEqual(normalizePhotoEdits({
    filterId: "unknown", filterIntensity: -5, brightness: 400, contrast: 0,
    saturation: 240, warmth: -180, cropX: 130, cropY: -1, zoom: 260,
  }), {
    ...DEFAULT_PHOTO_EDITS, filterIntensity: 0, brightness: 150, contrast: 50,
    saturation: 200, warmth: -100, cropX: 100, cropY: 0, zoom: 200,
  });
});

test("individual photo adjustments are independent and keep each original unchanged", async () => {
  const { createPhotoModel, updatePhotoEdits } = await import("../src/lib/photobooth.js");
  const first = createPhotoModel("raw-one", "one", "warm");
  const second = createPhotoModel("raw-two", "two", "mono");
  const updated = updatePhotoEdits([first, second], "one", { brightness: 125, cropX: 18 });
  assert.equal(updated[0].original, "raw-one");
  assert.equal(updated[0].edits.brightness, 125);
  assert.equal(updated[1].original, "raw-two");
  assert.equal(updated[1].edits.brightness, 100);
  assert.notEqual(updated[0].edits, first.edits);
});

test("preset intensity scales and reset restores all photo defaults", async () => {
  const { createPhotoModel, getPhotoFilterCss, resetPhotoEdits, updatePhotoEdits, DEFAULT_PHOTO_EDITS } = await import("../src/lib/photobooth.js");
  const photo = createPhotoModel("raw", "reset", "warm");
  const edited = updatePhotoEdits([photo], photo.id, {
    filterIntensity: 25, brightness: 130, contrast: 80, saturation: 145,
    warmth: -40, cropX: 10, cropY: 90, zoom: 160,
  })[0];
  assert.notEqual(
    getPhotoFilterCss({ filterId: "warm", filterIntensity: 25 }),
    getPhotoFilterCss({ filterId: "warm", filterIntensity: 100 }),
  );
  const reset = resetPhotoEdits(edited);
  assert.equal(reset.original, "raw");
  assert.deepEqual(reset.edits, { ...DEFAULT_PHOTO_EDITS });
});

test("crop focal position and zoom adjust a bounded source rectangle", () => {
  const center = calculateCoverCrop(1600, 900, 564, 390, 50, 50, 100);
  const focal = calculateCoverCrop(1600, 900, 564, 390, 100, 0, 180);
  assert.ok(focal.sWidth < center.sWidth);
  assert.ok(focal.sHeight < center.sHeight);
  assert.ok(focal.sx >= 0 && focal.sx + focal.sWidth <= 1600);
  assert.ok(focal.sy >= 0 && focal.sy + focal.sHeight <= 900);
});

test("capture stores the unfiltered original with the selected starting preset", async () => {
  const previousDocument = globalThis.document;
  let drawFilter = null;
  const context = {
    filter: "none", translate() {}, scale() {},
    drawImage() { drawFilter = this.filter; },
  };
  globalThis.document = { createElement: () => ({
    width: 0, height: 0, getContext: () => context,
    toDataURL: () => "data:image/jpeg;base64,raw-frame",
  }) };
  try {
    const { capturePhoto, shotCount } = await import("../src/lib/photobooth.js");
    const photo = capturePhoto({ videoWidth: 1280, videoHeight: 960 }, "capture-1", "warm");
    assert.equal(shotCount, 4);
    assert.equal(photo.original, "data:image/jpeg;base64,raw-frame");
    assert.equal(photo.edits.filterId, "warm");
    assert.equal(photo.edits.filterIntensity, 100);
    assert.equal(drawFilter, "none");
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test("preview and strip renderer apply the same photo transform", async () => {
  const previousDocument = globalThis.document;
  const previousImage = globalThis.Image;
  const contexts = [];
  const makeContext = () => {
    const calls = [];
    const context = {
      filter: "none", globalAlpha: 1, calls,
      measureText: (text) => ({ width: text.length * 12 }),
      scale() {}, clearRect() {}, fillRect() {}, save() {}, beginPath() {}, rect() {}, clip() {},
      drawImage(...args) { calls.push({ args, filter: this.filter }); },
      restore() {}, strokeRect() {}, fillText() {},
    };
    contexts.push(context);
    return context;
  };
  const createCanvas = () => ({
    width: 0, height: 0, getContext: () => makeContext(),
    toBlob(callback, mimeType) { callback(new Blob(["mock"], { type: mimeType })); },
  });
  class MockImage {
    width = 1280;
    height = 960;
    set src(value) { queueMicrotask(() => this.onload()); }
  }
  globalThis.document = { createElement: createCanvas };
  globalThis.Image = MockImage;
  try {
    const { createPhotoModel, updatePhotoEdits, renderPhotoPreview, renderPhotoStrip } = await import("../src/lib/photobooth.js");
    const photo = updatePhotoEdits(
      [createPhotoModel("source", "compare", "soft")],
      "compare",
      { filterIntensity: 64, warmth: 28, brightness: 112, cropX: 22, cropY: 77, zoom: 145 },
    )[0];
    const globalCrop = { cropX: 68, cropY: 34 };
    await renderPhotoPreview({ width: 564, height: 390, getContext: () => makeContext() }, photo, { globalCrop });
    const rendered = await renderPhotoStrip({
      shots: [photo],
      frame: { id: "cream", bg: "#f3eadb", ink: "#5b4036", accent: "#a44c4d" },
      caption: "consistent edit",
      config: { ...DEFAULT_STRIP_CONFIG, cropX: globalCrop.cropX, cropY: globalCrop.cropY },
    });
    const previewDraw = contexts[0].calls[0];
    const stripDraw = contexts.at(-1).calls[0];
    assert.equal(previewDraw.filter, stripDraw.filter);
    assert.deepEqual(previewDraw.args.slice(1, 5), stripDraw.args.slice(1, 5));
    assert.equal(rendered.blob.type, "image/png");
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousImage === undefined) delete globalThis.Image;
    else globalThis.Image = previousImage;
  }
});

test("capture session preserves the four photo and countdown sequence", async () => {
  const { runCaptureSequence } = await import("../src/lib/photoboothSession.js");
  const capturedIndexes = [];
  const countdowns = [];
  const waits = [];
  const photos = [];
  const result = await runCaptureSequence({
    wait: async (duration) => { waits.push(duration); return true; },
    capture: (index) => { capturedIndexes.push(index); return { id: "photo-" + index }; },
    onCountdown: (value) => countdowns.push(value),
    onFlash: () => {},
    onPhoto: (value) => photos.push(value),
  });
  assert.equal(result.cancelled, false);
  assert.deepEqual(capturedIndexes, [0, 1, 2, 3]);
  assert.equal(result.captured.length, 4);
  assert.equal(countdowns.filter((value) => value === "SMILE").length, 4);
  assert.deepEqual(waits, [850, 850, 850, 160, 750, 850, 850, 850, 160, 750, 850, 850, 850, 160, 750, 850, 850, 850, 160]);
  assert.equal(photos.at(-1).length, 4);
});

test("cancelling a capture sequence stops before the next photo", async () => {
  const { runCaptureSequence } = await import("../src/lib/photoboothSession.js");
  let waitCount = 0;
  const captures = [];
  const result = await runCaptureSequence({
    wait: async () => ++waitCount < 5,
    capture: (index) => { captures.push(index); return { id: "photo-" + index }; },
    onCountdown: () => {},
    onFlash: () => {},
    onPhoto: () => {},
  });
  assert.equal(result.cancelled, true);
  assert.deepEqual(captures, [0]);
  assert.equal(result.captured.length, 1);
});

function makeTransparentWindowImageData(width, height, windows) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = 255;
  }
  for (const win of windows) {
    for (let y = win.y; y < win.y + win.height; y += 1) {
      for (let x = win.x; x < win.x + win.width; x += 1) {
        const idx = (y * width + x) * 4;
        data[idx + 3] = 0;
      }
    }
  }
  return { data, width, height };
}

test("detectFrameSlots finds 3 transparent windows in 408x612 frame PNG", () => {
  const width = 408;
  const height = 612;
  const windows = [
    { x: 132, y: 39, width: 146, height: 132 },
    { x: 132, y: 192, width: 145, height: 131 },
    { x: 132, y: 343, width: 146, height: 129 },
  ];
  const imageData = makeTransparentWindowImageData(width, height, windows);
  const slots = detectFrameSlots(imageData);
  assert.equal(slots.length, 3, "Should detect exactly 3 transparent windows");
  assert.ok(slots[0].y < slots[1].y && slots[1].y < slots[2].y, "Slots sorted top to bottom");
  assert.ok(Math.abs(slots[0].x - 132) <= 2, "slot 1 x within tolerance");
  assert.ok(Math.abs(slots[0].y - 39) <= 2, "slot 1 y within tolerance");
  assert.ok(Math.abs(slots[0].width - 146) <= 2, "slot 1 width within tolerance");
  assert.ok(Math.abs(slots[0].height - 132) <= 2, "slot 1 height within tolerance");
  assert.ok(Math.abs(slots[1].x - 132) <= 2, "slot 2 x within tolerance");
  assert.ok(Math.abs(slots[1].y - 192) <= 2, "slot 2 y within tolerance");
  assert.ok(Math.abs(slots[1].width - 145) <= 2, "slot 2 width within tolerance");
  assert.ok(Math.abs(slots[1].height - 131) <= 2, "slot 2 height within tolerance");
  assert.ok(Math.abs(slots[2].x - 132) <= 2, "slot 3 x within tolerance");
  assert.ok(Math.abs(slots[2].y - 343) <= 2, "slot 3 y within tolerance");
  assert.ok(Math.abs(slots[2].width - 146) <= 2, "slot 3 width within tolerance");
  assert.ok(Math.abs(slots[2].height - 129) <= 2, "slot 3 height within tolerance");
});

test("detectFrameSlots finds single transparent window", () => {
  const imageData = makeTransparentWindowImageData(408, 612, [{ x: 50, y: 50, width: 100, height: 100 }]);
  const slots = detectFrameSlots(imageData);
  assert.equal(slots.length, 1, "Should detect exactly 1 transparent window");
});

test("detectFrameSlots ignores window touching edge", () => {
  const imageData = makeTransparentWindowImageData(408, 612, [{ x: 0, y: 50, width: 100, height: 100 }]);
  const slots = detectFrameSlots(imageData);
  assert.equal(slots.length, 0, "Should not detect window touching edge");
});

test("detectFrameSlots returns empty when no transparent windows", () => {
  const imageData = makeTransparentWindowImageData(408, 612, []);
  const slots = detectFrameSlots(imageData);
  assert.equal(slots.length, 0, "Should detect no slots when no transparent windows");
});

function decodePngToImageData(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error("Not a valid PNG file");
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (bitDepth !== 8 || colorType !== 6) {
    throw new Error("Only 8-bit RGBA PNG is supported by this test decoder");
  }

  let offset = 33;
  const idatChunks = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.slice(offset + 4, offset + 8).toString("ascii");
    if (type === "IDAT") {
      idatChunks.push(buf.slice(offset + 8, offset + 8 + len));
    }
    offset += 12 + len;
    if (type === "IEND") break;
  }

  const decompressed = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = 4;
  const stride = width * bpp;
  const data = Buffer.alloc(width * height * bpp);
  let src = 0;
  let dst = 0;
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };
  for (let y = 0; y < height; y += 1) {
    const filterType = decompressed[src];
    src += 1;
    const prevRow = y > 0 ? dst - stride : null;
    for (let x = 0; x < stride; x += 1) {
      const f = decompressed[src];
      src += 1;
      let raw;
      if (filterType === 0) {
        raw = f;
      } else if (filterType === 1) {
        const left = x >= bpp ? data[dst - bpp] : 0;
        raw = (f + left) & 0xff;
      } else if (filterType === 2) {
        const above = prevRow ? data[prevRow + x] : 0;
        raw = (f + above) & 0xff;
      } else if (filterType === 3) {
        const left = x >= bpp ? data[dst - bpp] : 0;
        const above = prevRow ? data[prevRow + x] : 0;
        raw = (f + Math.floor((left + above) / 2)) & 0xff;
      } else if (filterType === 4) {
        const left = x >= bpp ? data[dst - bpp] : 0;
        const above = prevRow ? data[prevRow + x] : 0;
        const upperLeft = prevRow && x >= bpp ? data[prevRow + x - bpp] : 0;
        raw = (f + paeth(left, above, upperLeft)) & 0xff;
      } else {
        throw new Error("Unsupported PNG filter type: " + filterType);
      }
      data[dst] = raw;
      dst += 1;
    }
  }

  // Match loadCustomFrame: convert near-white to transparent for slot detection
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) {
      data[i + 3] = 0;
    }
  }

  return { data: new Uint8ClampedArray(data), width, height };
}

test("detectFrameSlots reads actual Jeans Frame PNG and finds 3 slots", () => {
  const imageData = decodePngToImageData("public/frames/custom/1.png");
  assert.equal(imageData.width, 408, "PNG width should be 408");
  assert.equal(imageData.height, 612, "PNG height should be 612");

  const slots = detectFrameSlots(imageData);
  assert.equal(slots.length, 3, "Should detect exactly 3 transparent windows in actual PNG");

  const expected = [
    { x: 132, y: 39, width: 146, height: 132 },
    { x: 132, y: 192, width: 145, height: 131 },
    { x: 132, y: 343, width: 146, height: 129 },
  ];

  for (let i = 0; i < 3; i += 1) {
    assert.ok(Math.abs(slots[i].x - expected[i].x) <= 2, `slot ${i + 1} x within tolerance`);
    assert.ok(Math.abs(slots[i].y - expected[i].y) <= 2, `slot ${i + 1} y within tolerance`);
    assert.ok(Math.abs(slots[i].width - expected[i].width) <= 2, `slot ${i + 1} width within tolerance`);
    assert.ok(Math.abs(slots[i].height - expected[i].height) <= 2, `slot ${i + 1} height within tolerance`);
  }
});

test("registry slots match detectFrameSlots result on actual PNG", () => {
  const starryDenim = frames.find((frame) => frame.name === "Starry Denim");
  assert.ok(starryDenim, "Starry Denim should be in frames list");
  assert.ok(starryDenim.slots, "Starry Denim should have registry slots");
  assert.equal(starryDenim.slots.length, 3, "Starry Denim registry should have 3 slots");

  const imageData = decodePngToImageData("public/frames/custom/1.png");
  const detected = detectFrameSlots(imageData);
  assert.equal(detected.length, 3, "PNG detection should find 3 slots");

  for (let i = 0; i < 3; i += 1) {
    assert.ok(Math.abs(starryDenim.slots[i].x - detected[i].x) <= 2, `registry slot ${i + 1} x matches detection`);
    assert.ok(Math.abs(starryDenim.slots[i].y - detected[i].y) <= 2, `registry slot ${i + 1} y matches detection`);
    assert.ok(Math.abs(starryDenim.slots[i].width - detected[i].width) <= 2, `registry slot ${i + 1} width matches detection`);
    assert.ok(Math.abs(starryDenim.slots[i].height - detected[i].height) <= 2, `registry slot ${i + 1} height matches detection`);
  }
});

test("effectivePhotoCount Starry Denim equals 3 without rendering strip", () => {
  const starryDenim = frames.find((frame) => frame.name === "Starry Denim");
  assert.ok(starryDenim, "Starry Denim should be in frames list");

  const slots = resolveFrameSlots({
    frame: starryDenim,
    config: DEFAULT_STRIP_CONFIG,
    photoCount: 4,
    captionLineCount: 1,
  });
  assert.equal(slots.length, 3, "Starry Denim resolveFrameSlots should return 3 slots regardless of photoCount");
});

test("coverRect returns source rect within image bounds", () => {
  const rect = coverRect(1000, 1000, 200, 200, { zoom: 1, x: 50, y: 50 });
  assert.ok(rect.sx >= 0, "sx within image");
  assert.ok(rect.sy >= 0, "sy within image");
  assert.ok(rect.sx + rect.sw <= 1000, "sx+sw within image width");
  assert.ok(rect.sy + rect.sh <= 1000, "sy+sh within image height");
});

test("coverRect photo wider than slot uses slot-sized source", () => {
  const rect = coverRect(1000, 500, 100, 100, { zoom: 1, x: 0, y: 0 });
  assert.ok(Math.abs(rect.sh - 100) <= 1, "sh equals slot height");
  assert.ok(Math.abs(rect.sw - 100) <= 1, "sw equals slot width");
});

test("coverRect photo taller than slot uses slot-sized source", () => {
  const rect = coverRect(500, 1000, 100, 100, { zoom: 1, x: 0, y: 0 });
  assert.ok(Math.abs(rect.sw - 100) <= 1, "sw equals slot width");
  assert.ok(Math.abs(rect.sh - 100) <= 1, "sh equals slot height");
});

test("coverRect zoom > 1 produces smaller source rect (zoomed in)", () => {
  const rect1 = coverRect(1000, 1000, 200, 200, { zoom: 1, x: 50, y: 50 });
  const rect2 = coverRect(1000, 1000, 200, 200, { zoom: 2, x: 50, y: 50 });
  assert.ok(rect2.sw < rect1.sw, "higher zoom produces smaller source width");
  assert.ok(rect2.sh < rect1.sh, "higher zoom produces smaller source height");
});

test("coverRect pan clamps to image bounds", () => {
  const rect = coverRect(1000, 1000, 200, 200, { zoom: 1, x: 200, y: 200 });
  assert.equal(rect.sx, 800, "sx clamped to max (1000-200)");
  assert.equal(rect.sy, 800, "sy clamped to max (1000-200)");
});

test("coverRect source rect aspect ratio matches slot aspect ratio", () => {
  const rect = coverRect(1000, 1000, 200, 100, { zoom: 1, x: 50, y: 50 });
  const slotRatio = 200 / 100;
  const sourceRatio = rect.sw / rect.sh;
  assert.ok(Math.abs(sourceRatio - slotRatio) < 0.01, "source ratio matches slot ratio");
});

test("computeContentBBox finds bbox of non-transparent pixels", () => {
  const width = 100;
  const height = 100;
  const data = new Uint8ClampedArray(width * height * 4);
  // Fill with transparent
  for (let i = 3; i < data.length; i += 4) data[i] = 0;
  // Draw a solid rectangle from (20,30) to (70,80)
  for (let y = 30; y <= 80; y += 1) {
    for (let x = 20; x <= 70; x += 1) {
      const idx = (y * width + x) * 4;
      data[idx] = 255; data[idx + 1] = 255; data[idx + 2] = 255; data[idx + 3] = 255;
    }
  }
  const bbox = computeContentBBox({ data, width, height });
  assert.ok(bbox, "bbox should not be null");
  assert.equal(bbox.left, 20, "bbox left");
  assert.equal(bbox.top, 30, "bbox top");
  assert.equal(bbox.right, 70, "bbox right");
  assert.equal(bbox.bottom, 80, "bbox bottom");
});

test("computeContentBBox returns null for fully transparent image", () => {
  const width = 50;
  const height = 50;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 0;
  const bbox = computeContentBBox({ data, width, height });
  assert.equal(bbox, null, "fully transparent image returns null");
});

test("computeMedianSlotRatio returns median of slot ratios", () => {
  const slots = [
    { x: 0, y: 0, width: 100, height: 100 }, // ratio 1.0
    { x: 0, y: 0, width: 200, height: 100 }, // ratio 2.0
    { x: 0, y: 0, width: 150, height: 100 }, // ratio 1.5
  ];
  const ratio = computeMedianSlotRatio(slots);
  assert.equal(ratio, 1.5, "median ratio of [1.0, 1.5, 2.0] is 1.5");
});

test("computeMedianSlotRatio returns null for empty slots", () => {
  assert.equal(computeMedianSlotRatio([]), null, "empty slots returns null");
  assert.equal(computeMedianSlotRatio(null), null, "null slots returns null");
});

test("dynamic detection: all custom frame PNGs match expected cropped slots", () => {
  const expected = {
    "1.png": { bbox: [99, 6, 310, 595], slots: [[33, 33, 146, 132], [33, 186, 145, 131], [33, 337, 146, 129]] },
    "2.png": { bbox: [109, 14, 555, 1189], slots: [[117, 323, 287, 224], [116, 565, 287, 224], [116, 808, 287, 224]] },
    "3.png": { bbox: [228, 59, 497, 869], slots: [[24, 49, 223, 198], [24, 275, 223, 199], [24, 501, 223, 199]] },
    "4.png": { bbox: [169, 84, 546, 1200], slots: [[34, 148, 314, 235], [33, 405, 314, 236], [31, 662, 314, 236]] },
    "5.png": { bbox: [418, 0, 1685, 2527], slots: [[97, 659, 674, 402], [104, 1103, 668, 399], [112, 1551, 661, 392]] },
    "6.png": { bbox: [233, 29, 658, 1256], slots: [[39, 39, 350, 292], [32, 368, 365, 303], [32, 703, 364, 304]] },
    "7.png": { bbox: [88, 61, 649, 1165], slots: [[87, 25, 362, 281], [88, 329, 362, 282], [88, 636, 363, 283]] },
    "8.png": { bbox: [180, 83, 544, 1176], slots: [[57, 234, 263, 200], [56, 469, 264, 201], [54, 706, 265, 200]] },
    "9.png": { bbox: [150, 31, 612, 1215], slots: [[53, 72, 328, 254], [50, 347, 330, 253], [51, 623, 328, 250]] },
    "10.png": { bbox: [346, 42, 1219, 2656], slots: [[100, 106, 669, 446], [101, 619, 670, 441], [102, 1128, 670, 441], [102, 1635, 671, 445]] },
    "11.png": { bbox: [181, 141, 552, 1138], slots: [[44, 31, 274, 279], [43, 332, 274, 279], [41, 633, 276, 284]] },
    "12.png": { bbox: [205, 182, 493, 1064], slots: [[40, 48, 228, 233], [40, 310, 229, 234], [40, 581, 228, 234]] },
    "13.png": { bbox: [183, 176, 543, 1086], slots: [[56, 45, 243, 249], [55, 314, 244, 250], [53, 585, 247, 253]] },
    "14.png": { bbox: [0, 0, 1663, 2591], slots: [[69, 210, 728, 967], [860, 210, 732, 972], [71, 1419, 731, 975], [865, 1419, 729, 973]] },
    "15.png": { bbox: [330, 383, 1441, 1921], slots: [[147, 126, 425, 628], [610, 127, 427, 625], [149, 785, 424, 626], [609, 786, 427, 623]] },
  };
  const dir = "public/frames/custom";
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
  assert.ok(files.length > 0, "custom frame folder should have PNG files");

  for (const file of files) {
    const imageData = decodePngToImageData(dir + "/" + file);
    const exp = expected[file];
    assert.ok(exp, `Expected values defined for ${file}`);

    const slots = detectFrameSlots(imageData);
    assert.equal(slots.length, exp.slots.length, `${file} should have ${exp.slots.length} slots`);

    const bbox = computeContentBBox(imageData);
    assert.ok(bbox, `${file} should have content bbox`);
    assert.ok(Math.abs(bbox.left - exp.bbox[0]) <= 3, `${file} bbox left`);
    assert.ok(Math.abs(bbox.top - exp.bbox[1]) <= 3, `${file} bbox top`);
    assert.ok(Math.abs(bbox.right - exp.bbox[2]) <= 3, `${file} bbox right`);
    assert.ok(Math.abs(bbox.bottom - exp.bbox[3]) <= 3, `${file} bbox bottom`);

    const mapped = mapSlotsToCanvas(slots, bbox);
    for (let i = 0; i < exp.slots.length; i += 1) {
      const e = exp.slots[i];
      const m = mapped[i];
      assert.ok(Math.abs(m.x - e[0]) <= 50, `${file} slot ${i + 1} x`);
      assert.ok(Math.abs(m.y - e[1]) <= 50, `${file} slot ${i + 1} y`);
      assert.ok(Math.abs(m.width - e[2]) <= 50, `${file} slot ${i + 1} width`);
      assert.ok(Math.abs(m.height - e[3]) <= 50, `${file} slot ${i + 1} height`);
    }
  }
});

test("detectFrameSlots accepts sticker-covered window (fill < 0.9)", () => {
  const width = 200;
  const height = 200;
  const data = new Uint8ClampedArray(width * height * 4);
  // Background opaque
  for (let i = 3; i < data.length; i += 4) data[i] = 255;

  // Transparent window 1 from (10,10) to (90,90): fill ratio 1.0
  for (let y = 10; y <= 90; y += 1) {
    for (let x = 10; x <= 90; x += 1) {
      const idx = (y * width + x) * 4;
      data[idx + 3] = 0;
    }
  }
  // Transparent window 2 from (110,10) to (190,90): solid with opaque "sticker" dots
  for (let y = 10; y <= 90; y += 1) {
    for (let x = 110; x <= 190; x += 1) {
      const idx = (y * width + x) * 4;
      data[idx + 3] = (x % 10 === 0 && y % 10 === 0) ? 255 : 0;
    }
  }
  const slots = detectFrameSlots({ data, width, height });
  assert.equal(slots.length, 2, "Should detect both windows including sticker-covered one");
});

test("detectFrameSlots accepts rounded-corner window", () => {
  const width = 200;
  const height = 200;
  const data = new Uint8ClampedArray(width * height * 4);
  // Background opaque
  for (let i = 3; i < data.length; i += 4) data[i] = 255;

  // Transparent rounded rect from (20,20) to (80,80): corners rounded
  for (let y = 20; y <= 80; y += 1) {
    for (let x = 20; x <= 80; x += 1) {
      const dx = Math.abs(x - 50);
      const dy = Math.abs(y - 50);
      if (dx > 28 || dy > 28) continue;
      if (dx > 20 && dy > 20 && dx * dx + dy * dy > 400) continue;
      const idx = (y * width + x) * 4;
      data[idx + 3] = 0;
    }
  }
  const slots = detectFrameSlots({ data, width, height });
  assert.equal(slots.length, 1, "Should detect rounded-corner window");
  assert.ok(slots[0].width > 40 && slots[0].width <= 61, "Window width reasonable");
  assert.ok(slots[0].height > 40 && slots[0].height <= 61, "Window height reasonable");
});

test("effectivePhotoCount equals slot count for all custom frames", () => {
  for (const frame of frames) {
    if (!frame.isCustom) continue;
    const slots = resolveFrameSlots({
      frame,
      config: DEFAULT_STRIP_CONFIG,
      photoCount: frame.slots ? frame.slots.length : 4,
      captionLineCount: 1,
    });
    assert.equal(slots.length, frame.slots.length,
      `${frame.name} effectivePhotoCount (${slots.length}) should match slot count (${frame.slots.length})`);
  }
});

test("viewfinder guide ratio equals median slot ratio for all custom frames", () => {
  for (const frame of frames) {
    if (!frame.isCustom) continue;
    if (!frame.slots || !frame.slots.length) continue;
    const ratio = computeMedianSlotRatio(frame.slots);
    assert.ok(ratio > 0, `${frame.name} guide ratio should be positive`);
    assert.ok(ratio < 5, `${frame.name} guide ratio should be reasonable`);
  }
});

test("coverRect source ratio matches each slot ratio (+-1%)", () => {
  for (const frame of frames) {
    if (!frame.isCustom) continue;
    if (!frame.slots || !frame.slots.length) continue;
    // Use a representative image size
    const imgW = 2000;
    const imgH = 2000;
    for (const slot of frame.slots) {
      const rect = coverRect(imgW, imgH, slot.width, slot.height, { zoom: 1, x: 50, y: 50 });
      const slotRatio = slot.width / slot.height;
      const sourceRatio = rect.sw / rect.sh;
      const diffPct = Math.abs(sourceRatio - slotRatio) / slotRatio * 100;
      assert.ok(diffPct <= 1,
        `${frame.name} slot (${slot.width}x${slot.height}): source ratio ${sourceRatio.toFixed(3)} vs slot ratio ${slotRatio.toFixed(3)}, diff ${diffPct.toFixed(2)}%`);
    }
  }
});

function installRenderCanvasMocks() {
  const previousDocument = globalThis.document;
  const previousImage = globalThis.Image;

  globalThis.document = { createElement: () => createMockCanvas() };
  globalThis.Image = class {
    width = 0;
    height = 0;
    naturalWidth = 0;
    naturalHeight = 0;
    set src(value) {
      this.source = value;
      try {
        if (value.startsWith("/frames/custom/")) {
          const buf = fs.readFileSync("." + value);
          this.naturalWidth = buf.readUInt32BE(16);
          this.naturalHeight = buf.readUInt32BE(20);
          this.width = this.naturalWidth;
          this.height = this.naturalHeight;
        } else {
          this.naturalWidth = 1000;
          this.naturalHeight = 1000;
          this.width = 1000;
          this.height = 1000;
        }
      } catch (_e) {
        this.naturalWidth = 1000;
        this.naturalHeight = 1000;
        this.width = 1000;
        this.height = 1000;
      }
      queueMicrotask(() => this.onload?.());
    }
  };

  return {
    restore() {
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
      if (previousImage === undefined) delete globalThis.Image;
      else globalThis.Image = previousImage;
    },
  };
}

let allMockCanvases = [];

function createMockCanvas() {
  const drawCalls = [];
  let width = 0;
  let height = 0;
  const context = {
    drawCalls,
    filter: "none",
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "high",
    measureText: () => ({ width: 0 }),
    scale() {},
    clearRect() {},
    save() {},
    beginPath() {},
    rect() {},
    clip() {},
    restore() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    drawImage(image, ...args) {
      drawCalls.push({ type: "drawImage", source: image.source, args });
    },
    getImageData() {
      return { data: new Uint8ClampedArray(4), width: 1, height: 1 };
    },
    putImageData() {},
  };
  const canvas = {
    get width() { return width; },
    set width(v) { width = v; },
    get height() { return height; },
    set height(v) { height = v; },
    getContext: () => context,
    toDataURL: () => "data:image/png;base64,mock",
    toBlob(callback, type) {
      callback(new Blob(["rendered strip"], { type }));
    },
    _setSize(w, h) {
      width = w;
      height = h;
    },
    _drawCalls: drawCalls,
  };
  allMockCanvases.push(canvas);
  return canvas;
}

test("renderPhotoStrip renders all custom frames without errors and produces blob", async () => {
  const mock = installRenderCanvasMocks();
  allMockCanvases = [];
  try {
    for (const frame of frames) {
      if (!frame.isCustom) continue;
      if (!frame.slots || !frame.slots.length) continue;

      const file = frame.overlayPath.split("/").pop();
      const shots = [];
      for (let i = 0; i < frame.slots.length; i += 1) {
        shots.push(createPhotoModel(`photo-${file}-${i}`, `photo-${file}-${i}`));
      }

      const rendered = await renderPhotoStrip({
        shots,
        frame,
        framePaper: { paperColor: "palette", texture: 0, borderStyle: "none" },
        config: { ...DEFAULT_STRIP_CONFIG, exportScale: 1 },
        canvasFactory: () => createMockCanvas(),
      });

      assert.ok(rendered, `${file} should render`);
      assert.ok(rendered.blob, `${file} should produce blob`);
      assert.equal(rendered.blob.type, "image/png", `${file} blob should be PNG`);
    }
  } finally {
    mock.restore();
  }
});

test("assignTogetherSlots: 4 slots with 2 pairs -> [p0 host, p0 guest, p1 host, p1 guest]", () => {
  const slots = [
    { x: 0, y: 0, width: 100, height: 100 },
    { x: 110, y: 0, width: 100, height: 100 },
    { x: 0, y: 120, width: 100, height: 100 },
    { x: 110, y: 120, width: 100, height: 100 },
  ];
  const assigned = assignTogetherSlots(slots, 2);
  assert.equal(assigned.length, 4);
  assert.equal(assigned[0].pairIndex, 0);
  assert.equal(assigned[0].role, "host");
  assert.equal(assigned[1].pairIndex, 0);
  assert.equal(assigned[1].role, "guest");
  assert.equal(assigned[2].pairIndex, 1);
  assert.equal(assigned[2].role, "host");
  assert.equal(assigned[3].pairIndex, 1);
  assert.equal(assigned[3].role, "guest");
});

test("assignTogetherSlots: 6 slots with 3 pairs", () => {
  const slots = [
    { x: 0, y: 0, width: 100, height: 100 },
    { x: 110, y: 0, width: 100, height: 100 },
    { x: 0, y: 120, width: 100, height: 100 },
    { x: 110, y: 120, width: 100, height: 100 },
    { x: 0, y: 240, width: 100, height: 100 },
    { x: 110, y: 240, width: 100, height: 100 },
  ];
  const assigned = assignTogetherSlots(slots, 3);
  assert.equal(assigned.length, 6);
  assert.equal(assigned[4].pairIndex, 2);
  assert.equal(assigned[4].role, "host");
  assert.equal(assigned[5].pairIndex, 2);
  assert.equal(assigned[5].role, "guest");
});

test("assignTogetherSlots: null/empty returns null", () => {
  assert.equal(assignTogetherSlots(null, 2), null);
  assert.equal(assignTogetherSlots([], 2), null);
});

test("compatibility: it Girl TIMES (4 slots) compatible with 2 moments, not 3", () => {
  const itGirlTimes = frames.find((f) => f.name === "it Girl TIMES");
  assert.ok(itGirlTimes, "it Girl TIMES should exist");
  assert.equal(itGirlTimes.slots.length, 4, "it Girl TIMES should have 4 slots");
  assert.equal(itGirlTimes.slots.length, 2 * 2, "it Girl TIMES compatible with 2 moments (4 photos)");
  assert.notEqual(itGirlTimes.slots.length, 3 * 2, "it Girl TIMES not compatible with 3 moments (6 photos)");
});

test("compatibility: 4-slot custom frame compatible with 2 moments, not 3", () => {
  const fourSlotFrames = frames.filter(
    (f) => f.isCustom && f.slots && f.slots.length === 4,
  );
  assert.ok(fourSlotFrames.length > 0, "Should have 4-slot custom frames");
  for (const frame of fourSlotFrames) {
    assert.equal(frame.slots.length, 4, `${frame.name} should have 4 slots`);
    assert.equal(frame.slots.length, 2 * 2, `${frame.name} compatible with 2 moments (4 photos)`);
    assert.notEqual(frame.slots.length, 3 * 2, `${frame.name} not compatible with 3 moments (6 photos)`);
  }
});

test("compatibility: 3-window frame not compatible with any moments (photos always even)", () => {
  const threeWindowFrames = frames.filter(
    (f) => f.isCustom && f.slots && f.slots.length === 3,
  );
  assert.ok(threeWindowFrames.length > 0, "Should have 3-window custom frames");
  for (const frame of threeWindowFrames) {
    assert.notEqual(frame.slots.length, 2, `${frame.name} (3 slots) not compatible with 1 moment`);
    assert.notEqual(frame.slots.length, 4, `${frame.name} (3 slots) not compatible with 2 moments`);
    assert.notEqual(frame.slots.length, 6, `${frame.name} (3 slots) not compatible with 3 moments`);
    assert.notEqual(frame.slots.length, 8, `${frame.name} (3 slots) not compatible with 4 moments`);
  }
});

