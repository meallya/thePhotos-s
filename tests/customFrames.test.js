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
      name: "Starry Denim",
      pngPath: "/frames/custom/1.png",
      category: "My Frames",
      naturalWidth: 408,
      naturalHeight: 612,
      slotSpace: "png",
      slots: [
        { x: 132, y: 39, width: 146, height: 132 },
        { x: 132, y: 192, width: 145, height: 131 },
        { x: 132, y: 343, width: 146, height: 129 },
      ],
    },
    {
      id: "2",
      name: "Retro Polaroid",
      pngPath: "/frames/custom/2.png",
      category: "My Frames",
      naturalWidth: 714,
      naturalHeight: 1280,
      slotSpace: "png",
      slots: [
        { x: 226, y: 337, width: 287, height: 224 },
        { x: 225, y: 579, width: 287, height: 224 },
        { x: 225, y: 822, width: 287, height: 224 },
      ],
    },
    {
      id: "3",
      name: "Berry Memories",
      pngPath: "/frames/custom/3.png",
      category: "My Frames",
      naturalWidth: 735,
      naturalHeight: 919,
      slotSpace: "png",
      slots: [
        { x: 252, y: 108, width: 223, height: 198 },
        { x: 252, y: 334, width: 223, height: 199 },
        { x: 252, y: 560, width: 223, height: 199 },
      ],
    },
    {
      id: "4",
      name: "Love is Blooming",
      pngPath: "/frames/custom/4.png",
      category: "My Frames",
      naturalWidth: 720,
      naturalHeight: 1280,
      slotSpace: "png",
      slots: [
        { x: 203, y: 232, width: 314, height: 235 },
        { x: 202, y: 489, width: 314, height: 236 },
        { x: 200, y: 746, width: 314, height: 236 },
      ],
    },
    {
      id: "5",
      name: "Crimson Ticket",
      pngPath: "/frames/custom/5.png",
      category: "My Frames",
      naturalWidth: 1686,
      naturalHeight: 2528,
      slotSpace: "png",
      slots: [
        { x: 515, y: 659, width: 674, height: 402 },
        { x: 522, y: 1103, width: 668, height: 399 },
        { x: 530, y: 1551, width: 661, height: 392 },
      ],
    },
    {
      id: "6",
      name: "Kawaii Peek",
      pngPath: "/frames/custom/6.png",
      category: "My Frames",
      naturalWidth: 893,
      naturalHeight: 1280,
      slotSpace: "png",
      slots: [
        { x: 272, y: 68, width: 350, height: 292 },
        { x: 265, y: 397, width: 365, height: 303 },
        { x: 265, y: 732, width: 364, height: 304 },
      ],
    },
    {
      id: "7",
      name: "Girls Scrapbook",
      pngPath: "/frames/custom/7.png",
      category: "My Frames",
      naturalWidth: 720,
      naturalHeight: 1280,
      slotSpace: "png",
      slots: [
        { x: 175, y: 86, width: 362, height: 281 },
        { x: 176, y: 390, width: 362, height: 282 },
        { x: 176, y: 697, width: 363, height: 283 },
      ],
    },
    {
      id: "8",
      name: "Classical Music",
      pngPath: "/frames/custom/8.png",
      category: "My Frames",
      naturalWidth: 720,
      naturalHeight: 1280,
      slotSpace: "png",
      slots: [
        { x: 237, y: 317, width: 263, height: 200 },
        { x: 236, y: 552, width: 264, height: 201 },
        { x: 234, y: 789, width: 265, height: 200 },
      ],
    },
    {
      id: "9",
      name: "Retro Postcard",
      pngPath: "/frames/custom/9.png",
      category: "My Frames",
      naturalWidth: 720,
      naturalHeight: 1280,
      slotSpace: "png",
      slots: [
        { x: 203, y: 103, width: 328, height: 254 },
        { x: 200, y: 378, width: 330, height: 253 },
        { x: 201, y: 654, width: 328, height: 250 },
      ],
    },
    {
      id: "10",
      name: "it Girl TIMES",
      pngPath: "/frames/custom/10.png",
      category: "My Frames",
      naturalWidth: 1600,
      naturalHeight: 2686,
      slotSpace: "png",
      slots: [
        { x: 446, y: 148, width: 669, height: 446 },
        { x: 447, y: 661, width: 670, height: 441 },
        { x: 448, y: 1170, width: 670, height: 441 },
        { x: 448, y: 1677, width: 671, height: 445 },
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
    "Starry Denim",
    "Retro Polaroid",
    "Berry Memories",
    "Love is Blooming",
    "Crimson Ticket",
    "Kawaii Peek",
    "Girls Scrapbook",
    "Classical Music",
    "Retro Postcard",
    "it Girl TIMES",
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
    const photoDraws = draws.filter((d) => d.source.startsWith("solo-photo"));
    assert.equal(photoDraws.length, 2);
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