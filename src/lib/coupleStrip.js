import {
  DEFAULT_FRAME_PAPER,
  DEFAULT_STRIP_CONFIG,
  calculateExportDimensions,
  drawFrameOverlay,
  drawPhotoToCanvas,
  formatCaptureDate,
  loadCustomFrame,
  loadPhotoImage,
  mapSlotsToCanvas,
  normalizeFramePaper,
  normalizePhoto,
  normalizePhotoCount,
  resolveFramePaper,
  resolveFrameSlots,
  computeContentBBox,
} from "./photobooth.js";

export function calculateCoupleStripLayout({
  layout = "vertical",
  pairCount = 2,
  showDate = false,
  captionLineCount = 1,
  spacing = 14,
  padding = 28,
} = {}) {
  const orientation = layout === "horizontal" ? "horizontal" : "vertical";
  const count = normalizePhotoCount(pairCount);
  const pad = Math.min(48, Math.max(16, Math.round(Number(padding) || 28)));
  const gap = Math.min(28, Math.max(8, Math.round(Number(spacing) || 14)));
  const innerGap = Math.max(8, Math.round(gap * 0.85));
  const lineCount = Math.min(6, Math.max(1, Math.round(Number(captionLineCount) || 1)));

  const slotWidth = orientation === "vertical" ? 420 : 390;
  const slotHeight = orientation === "vertical" ? 290 : 270;

  const photoSlots = [];
  let width;
  let height;
  let brandY;
  let namesY;
  let captionY;
  let dateY;

  if (orientation === "vertical") {
    width = pad * 2 + slotWidth * 2 + innerGap;
    for (let row = 0; row < count; row += 1) {
      const y = pad + row * (slotHeight + gap);
      photoSlots.push({
        pairIndex: row,
        role: "host",
        x: pad,
        y,
        width: slotWidth,
        height: slotHeight,
      });
      photoSlots.push({
        pairIndex: row,
        role: "guest",
        x: pad + slotWidth + innerGap,
        y,
        width: slotWidth,
        height: slotHeight,
      });
    }
    const photosBottom = pad + count * slotHeight + (count - 1) * gap;
    brandY = photosBottom + 58;
    namesY = brandY + 26;
    captionY = namesY + 32;
    dateY = captionY + (lineCount - 1) * 28 + 28;
    height = Math.ceil(showDate ? dateY + 28 : captionY + (lineCount - 1) * 28 + 32);
  } else {
    width = pad * 2 + count * slotWidth + (count - 1) * gap;
    for (let col = 0; col < count; col += 1) {
      const x = pad + col * (slotWidth + gap);
      photoSlots.push({
        pairIndex: col,
        role: "host",
        x,
        y: pad,
        width: slotWidth,
        height: slotHeight,
      });
      photoSlots.push({
        pairIndex: col,
        role: "guest",
        x,
        y: pad + slotHeight + innerGap,
        width: slotWidth,
        height: slotHeight,
      });
    }
    const photosBottom = pad + slotHeight * 2 + innerGap;
    brandY = photosBottom + 54;
    namesY = brandY + 24;
    captionY = namesY + 30;
    dateY = captionY + (lineCount - 1) * 26 + 26;
    height = Math.ceil(showDate ? dateY + 26 : captionY + (lineCount - 1) * 26 + 30);
  }

  return {
    orientation,
    pairCount: count,
    width,
    height,
    pad,
    gap,
    innerGap,
    slotWidth,
    slotHeight,
    photoSlots,
    brandX: width / 2,
    brandY,
    namesY,
    captionY,
    captionLineHeight: orientation === "vertical" ? 28 : 26,
    dateY,
    captionMaxWidth: width - pad * 2 - 20,
  };
}

export function assignTogetherSlots(slots, pairCount) {
  if (!slots || !slots.length) return null;
  return slots.map((slot, i) => ({
    ...slot,
    pairIndex: Math.floor(i / 2),
    role: i % 2 === 0 ? "host" : "guest",
  }));
}

function wrapText(ctx, text, maxWidth) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 6);
}

function seededRandom(text) {
  let seed = Array.from(text).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) || 1;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export async function renderCouplePhotoStrip({
  pairs,
  frame: baseFrame,
  framePaper = DEFAULT_FRAME_PAPER,
  caption = "",
  capturedAt = null,
  config = DEFAULT_STRIP_CONFIG,
  globalFilter = null,
  hostName = "Partner A",
  guestName = "Partner B",
}) {
  if (!Array.isArray(pairs) || !pairs.length) return null;

  const paper = normalizeFramePaper(framePaper ?? DEFAULT_FRAME_PAPER);
  const frame = resolveFramePaper(baseFrame, paper);
  const normalizedCaption = String(caption || "").slice(0, 48);
  const baseLayout = calculateCoupleStripLayout({
    layout: config.layout,
    pairCount: pairs.length,
    showDate: config.showDate,
  });

  if (typeof document !== "undefined" && document.fonts?.load) {
    await Promise.all([
      document.fonts.load('italic 48px "Playfair Display"'),
      document.fonts.load('18px "DM Mono"'),
    ]);
  }

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) throw new Error("Could not measure the couple strip caption.");
  const captionFont = '20px "DM Mono", monospace';
  measureCtx.font = captionFont;
  const lines = wrapText(measureCtx, normalizedCaption, baseLayout.captionMaxWidth);

  const layout = calculateCoupleStripLayout({
    layout: config.layout,
    pairCount: pairs.length,
    showDate: config.showDate,
    captionLineCount: lines.length,
  });

  const exportScale = Number(config.exportScale) || 1;
  const dimensions = calculateExportDimensions(layout, exportScale);
  const smoothing = ["low", "medium", "high"].includes(config.exportQuality)
    ? config.exportQuality
    : "high";

  const isCustomFrame = frame.isCustom && frame.slots && frame.slots.length > 0;

  let contentBBox = null;
  let canvasSlots = null;
  let customCanvasWidth = 0;
  let customCanvasHeight = 0;

  const [loadedPairs, frameImage] = await Promise.all([
    Promise.all(
      pairs.map(async (pair, idx) => {
        const hostPhoto = normalizePhoto(pair.host, idx * 2);
        const guestPhoto = normalizePhoto(pair.guest, idx * 2 + 1);
        const [hostImg, guestImg] = await Promise.all([
          hostPhoto.original ? loadPhotoImage(hostPhoto.original) : Promise.resolve(null),
          guestPhoto.original ? loadPhotoImage(guestPhoto.original) : Promise.resolve(null),
        ]);
        return { hostPhoto, guestPhoto, hostImg, guestImg };
      }),
    ),
    isCustomFrame && frame.overlayPath
      ? loadCustomFrame(frame.overlayPath).catch(() => {
          throw new Error("The selected custom frame PNG could not be loaded.");
        })
      : Promise.resolve(null),
  ]);

  if (isCustomFrame && frameImage) {
    contentBBox = frameImage._contentBBox;
    if (contentBBox) {
      customCanvasWidth = contentBBox.right - contentBBox.left + 1;
      customCanvasHeight = contentBBox.bottom - contentBBox.top + 1;
      canvasSlots = assignTogetherSlots(
        mapSlotsToCanvas(frame.slots, contentBBox),
        pairs.length,
      );
    }
  }

  const canvas = document.createElement("canvas");
  try {
    if (isCustomFrame && contentBBox) {
      canvas.width = Math.round(customCanvasWidth * exportScale);
      canvas.height = Math.round(customCanvasHeight * exportScale);
    } else {
      canvas.width = dimensions.width;
      canvas.height = dimensions.height;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not create a canvas for the couple strip.");

    ctx.scale(dimensions.scale, dimensions.scale);
    ctx.imageSmoothingEnabled = true;
    if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = smoothing;

    if (isCustomFrame && frameImage && contentBBox) {
      ctx.drawImage(
        frameImage,
        0,
        0,
        customCanvasWidth,
        customCanvasHeight,
      );
    } else if (isCustomFrame && frameImage) {
      drawFrameOverlay(ctx, frameImage, {
        x: 0,
        y: 0,
        width: layout.width,
        height: layout.height,
      }, "cover");
    } else {
      ctx.fillStyle = frame.bg;
      ctx.fillRect(0, 0, layout.width, layout.height);

      const random = seededRandom(`${frame.id}:${normalizedCaption}:${layout.orientation}:together`);
      const bgHex = frame.bg || "#f3eadb";
      const channels = bgHex.match(/[a-f0-9]{2}/gi)?.slice(0, 3).map((v) => parseInt(v, 16)) ?? [243, 234, 219];
      const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
      const grainColor = luminance < 90 ? "255,240,220" : "70,45,35";
      const grainCount = paper.texture === 0 ? 0 : 2800;
      const grainStrength = 0.035 * paper.texture / 100;
      for (let i = 0; i < grainCount; i += 1) {
        ctx.fillStyle = `rgba(${grainColor},${random() * grainStrength})`;
        ctx.fillRect(random() * layout.width, random() * layout.height, 1, 1);
      }
    }

    const effectiveSlots = canvasSlots ?? resolveFrameSlots({
      frame,
      config,
      photoCount: pairs.length * 2,
      captionLineCount: lines.length,
    });
    const borderStyle = paper.borderStyle;
    const borderSize = borderStyle === "none" ? 0 : borderStyle === "thin" ? 1 : borderStyle === "double" ? 5 : 3;

    for (const slot of effectiveSlots) {
      const pairIndex = slot.pairIndex ?? 0;
      const role = slot.role ?? "host";
      const pairData = loadedPairs[pairIndex];
      const photo = role === "host" ? pairData?.hostPhoto : pairData?.guestPhoto;
      const image = role === "host" ? pairData?.hostImg : pairData?.guestImg;

      if (borderSize > 0 && !frame.isCustom) {
        ctx.fillStyle = frame.ink;
        ctx.fillRect(
          slot.x - borderSize,
          slot.y - borderSize,
          slot.width + borderSize * 2,
          slot.height + borderSize * 2,
        );
      }

      if (image && photo) {
        drawPhotoToCanvas(
          ctx,
          image,
          { x: slot.x, y: slot.y, width: slot.width, height: slot.height },
          photo.edits,
          smoothing,
          config,
          globalFilter,
        );
      } else {
        ctx.fillStyle = "rgba(0,0,0,0.08)";
        ctx.fillRect(slot.x, slot.y, slot.width, slot.height);
      }

      if (borderStyle !== "none" && !frame.isCustom) {
        ctx.strokeStyle = borderStyle === "thin" ? "rgba(255,255,255,.3)" : "rgba(255,255,255,.45)";
        ctx.lineWidth = borderStyle === "thin" ? 1 : 2;
        ctx.strokeRect(slot.x + 5, slot.y + 5, slot.width - 10, slot.height - 10);
        if (borderStyle === "double") {
          ctx.strokeStyle = frame.accent;
          ctx.lineWidth = 1;
          ctx.strokeRect(slot.x + 2, slot.y + 2, slot.width - 4, slot.height - 4);
        }
      }
    }

    if (!isCustomFrame) {
      if (frameImage) {
        drawFrameOverlay(ctx, frameImage, {
          x: 0,
          y: 0,
          width: layout.width,
          height: layout.height,
        }, "cover");
      }

      ctx.textAlign = "center";
      ctx.fillStyle = frame.ink;
      ctx.font = 'italic 48px "Playfair Display", Georgia, serif';
      ctx.fillText("thePhoto's · together", layout.brandX, layout.brandY);

      ctx.fillStyle = frame.ink;
      ctx.globalAlpha = 0.78;
      ctx.font = '12px "DM Mono", monospace';
      ctx.fillText(
        `${String(hostName || "PARTNER A").toUpperCase()}  &  ${String(guestName || "PARTNER B").toUpperCase()}`,
        layout.brandX,
        layout.namesY,
        layout.captionMaxWidth,
      );
      ctx.globalAlpha = 1;

      ctx.fillStyle = frame.accent;
      ctx.font = captionFont;
      lines.forEach((line, index) => {
        ctx.fillText(
          line,
          layout.brandX,
          layout.captionY + index * layout.captionLineHeight,
          layout.captionMaxWidth,
        );
      });

      const dateText = config.showDate && capturedAt ? formatCaptureDate(capturedAt) : "";
      if (dateText) {
        ctx.fillStyle = frame.ink;
        ctx.globalAlpha = 0.72;
        ctx.font = '13px "DM Mono", monospace';
        ctx.fillText(dateText, layout.brandX, layout.dateY, layout.captionMaxWidth);
        ctx.globalAlpha = 1;
      }
    }

    const blob = await new Promise((resolve, reject) => {
      if (typeof canvas.toBlob !== "function") {
        reject(new Error("PNG export is not supported by this browser."));
        return;
      }
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("Could not encode PNG."))),
        "image/png",
      );
    });

    return {
      blob,
      width: isCustomFrame && contentBBox ? canvas.width : dimensions.width,
      height: isCustomFrame && contentBBox ? canvas.height : dimensions.height,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    measureCanvas.width = 0;
    measureCanvas.height = 0;
  }
}
