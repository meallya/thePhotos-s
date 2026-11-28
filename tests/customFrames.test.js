import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderCouplePhotoStrip } from "../src/lib/coupleStrip.js";
import {
  DEFAULT_STRIP_CONFIG,
  calculateStripLayout,
  createPhotoModel,
  frames,
  renderPhotoStrip,
} from "../src/lib/photobooth.js";
import { customFrameRegistry } from "../src/lib/customFrameRegistry.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function installCanvasMocks() {
  const previousDocument = globalThis.document;
  const previousImage = globalThis.Image;
  const contexts = [];

  const createCanvas = () => {
    const calls = [];
    const context = {
      calls,
      filter: "none",
      globalAlpha: 1,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      measureText: (text) => ({ width: text.length * 8 }),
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
        calls.push({ source: image.source, args });
      },
    };
    contexts.push(context);
    return {
      width: 0,
      height: 0,
      getContext: () => context,
      toBlob(callback, type) {
        callback(new Blob(["rendered strip"], { type }));
      },
    };
  };

  globalThis.document = { createElement: createCanvas };
  globalThis.Image = class {
    width = 1450;
    height = 1000;
    naturalWidth = 1450;
    naturalHeight = 1000;
    set src(value) {
      this.source = value;
      queueMicrotask(() => this.onload?.());
    }
  };

  return {
    contexts,
    restore() {
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
      if (previousImage === undefined) delete globalThis.Image;
      else globalThis.Image = previousImage;
    },
  };
}

test("My Frames has an empty state and leaves all built-in frames intact", () => {
  const picker = fs.readFileSync(path.join(root, "src/components/FramePicker.jsx"), "utf8");
  const photobooth = fs.readFileSync(path.join(root, "src/lib/photobooth.js"), "utf8");
  assert.deepEqual(customFrameRegistry, []);
  assert.deepEqual(frames.map((frame) => frame.name), [
    "Sunday paper",
    "Rosy hours",
    "After hours",
    "Cherry club",
    "Blue hour",
    "Butter note",
  ]);
  assert.match(picker, /MY FRAMES/);
  assert.match(picker, /Your frames are coming soon!/);
  assert.match(picker, /Custom frames made by ThePhoto&apos;s\./);
  assert.match(photobooth, /customFrameRegistry\.map/);
  assert.ok(fs.existsSync(path.join(root, "public/frames/custom/.gitkeep")));
});

test("custom PNG frames overlay each Solo photo slot without replacing its photo", async () => {
  const mock = installCanvasMocks();
  try {
    const customFrame = {
      ...frames[0],
      id: "my-frame-test",
      overlayPath: "/frames/custom/test.png",
    };
    const shots = [
      createPhotoModel("solo-photo-1", "solo-1"),
      createPhotoModel("solo-photo-2", "solo-2"),
    ];
    const config = { ...DEFAULT_STRIP_CONFIG, exportScale: 1 };
    const rendered = await renderPhotoStrip({
      shots,
      frame: customFrame,
      framePaper: { paperColor: "palette", texture: 0, borderStyle: "none" },
      config,
    });

    assert.equal(rendered.blob.type, "image/png");
    const draws = mock.contexts.at(-1).calls.filter((call) => call.source);
    assert.deepEqual(draws.map((call) => call.source), [
      "solo-photo-1",
      "/frames/custom/test.png",
      "solo-photo-2",
      "/frames/custom/test.png",
    ]);

    const layout = calculateStripLayout({ ...config, photoCount: shots.length });
    const overlays = draws.filter((call) => call.source === "/frames/custom/test.png");
    assert.equal(overlays.length, shots.length);
    for (const overlay of overlays) {
      assert.equal(overlay.args.length, 4);
      assert.ok(overlay.args[2] <= layout.photoWidth);
      assert.ok(overlay.args[3] <= layout.photoHeight);
      assert.ok(Math.abs(overlay.args[2] / overlay.args[3] - 1.45) < 0.01);
    }
  } finally {
    mock.restore();
  }
});

test("custom PNG frames also overlay Together strip photo slots", async () => {
  const mock = installCanvasMocks();
  try {
    const customFrame = {
      ...frames[0],
      id: "my-frame-test",
      overlayPath: "/frames/custom/test.png",
    };
    const result = await renderCouplePhotoStrip({
      pairs: [{
        host: createPhotoModel("host-photo", "host"),
        guest: createPhotoModel("guest-photo", "guest"),
      }],
      frame: customFrame,
      framePaper: { paperColor: "palette", texture: 0, borderStyle: "none" },
      config: { ...DEFAULT_STRIP_CONFIG, exportScale: 1 },
    });

    assert.equal(result.blob.type, "image/png");
    const draws = mock.contexts.at(-1).calls.filter((call) => call.source);
    assert.deepEqual(draws.map((call) => call.source), [
      "host-photo",
      "/frames/custom/test.png",
      "guest-photo",
      "/frames/custom/test.png",
    ]);
  } finally {
    mock.restore();
  }
});
