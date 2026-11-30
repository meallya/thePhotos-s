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
    const pixelData = new Uint8ClampedArray(1450 * 1000 * 4);
    for (let i = 0; i < pixelData.length; i += 4) {
      pixelData[i] = 255;
      pixelData[i + 1] = 255;
      pixelData[i + 2] = 255;
      pixelData[i + 3] = 255;
    }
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
        calls.push({ type: "drawImage", source: image.source, args });
      },
      getImageData() {
        return { data: pixelData, width: 1450, height: 1000 };
      },
      putImageData() {},
      canvas: { toDataURL: () => "data:image/png;base64,mock" },
    };
    contexts.push(context);
    return {
      width: 1450,
      height: 1000,
      getContext: () => context,
      toDataURL: () => "data:image/png;base64,mock",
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
  assert.deepEqual(customFrameRegistry, [
    {
      id: "1",
      name: "Jeans Frame",
      pngPath: "/frames/custom/1.png",
      category: "My Frames",
      slots: [
        { x: 5, y: 26, width: 610, height: 81 },
        { x: 8, y: 484, width: 608, height: 66 },
        { x: 8, y: 936, width: 608, height: 60 },
        { x: 8, y: 1345, width: 608, height: 366 },
      ],
    },
  ]);
  assert.deepEqual(frames.map((frame) => frame.name), [
    "Sunday paper",
    "Rosy hours",
    "After hours",
    "Cherry club",
    "Blue hour",
    "Butter note",
    "Jeans Frame",
  ]);
  assert.match(picker, /MY FRAMES/);
  assert.match(picker, /Your frames are coming soon!/);
  assert.match(picker, /Custom frames made by ThePhoto&apos;s\./);
  assert.match(photobooth, /customFrameRegistry\.map/);
  assert.ok(fs.existsSync(path.join(root, "public/frames/custom/.gitkeep")));
});

test("custom PNG frame uses frame-specific slots for Solo photostrip", async () => {
  const mock = installCanvasMocks();
  try {
    const customFrame = {
      ...frames[0],
      id: "my-frame-test",
      overlayPath: "/frames/custom/test.png",
      isCustom: true,
      slots: [
        { x: 10, y: 10, width: 200, height: 150 },
        { x: 10, y: 200, width: 200, height: 150 },
      ],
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
    const draws = mock.contexts.at(-1).calls.filter((call) => call.type === "drawImage");
    // Photos are drawn into custom slots, frame is drawn as background
    const photoDraws = draws.filter((d) => d.source.startsWith("solo-photo"));
    assert.equal(photoDraws.length, 2);
    // Frame background draw (processed custom frame) - source will be data URL
    const frameDraws = draws.filter((d) => d.source.startsWith("data:image/png"));
    assert.equal(frameDraws.length, 1);
  } finally {
    mock.restore();
  }
});

test("custom PNG frame uses frame-specific slots for Together photostrip", async () => {
  const mock = installCanvasMocks();
  try {
    const customFrame = {
      ...frames[0],
      id: "my-frame-test",
      overlayPath: "/frames/custom/test.png",
      isCustom: true,
      slots: [
        { x: 10, y: 10, width: 200, height: 150, pairIndex: 0, role: "host" },
        { x: 10, y: 200, width: 200, height: 150, pairIndex: 0, role: "guest" },
      ],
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
    const draws = mock.contexts.at(-1).calls.filter((call) => call.type === "drawImage");
    const photoDraws = draws.filter((d) => d.source === "host-photo" || d.source === "guest-photo");
    assert.equal(photoDraws.length, 2);
    const frameDraws = draws.filter((d) => d.source.startsWith("data:image/png"));
    assert.equal(frameDraws.length, 1);
  } finally {
    mock.restore();
  }
});
