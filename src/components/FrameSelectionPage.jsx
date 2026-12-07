import { useEffect, useRef, useState, useCallback } from "react";
import { frames, DEFAULT_STRIP_CONFIG, resolveFrameSlots, calculateExportDimensions, loadCustomFrame, drawFrameOverlay } from "../lib/photobooth.js";
import PhotoStripPreview from "./PhotoStripPreview.jsx";

function FramePreview({
  frame,
  selected,
  onSelect,
  layout = "vertical",
  photoCount = 4,
  compatible = true,
  onIncompatibleClick,
}) {
  const [previewUrl, setPreviewUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestIdRef = useRef(0);
  const canvasRef = useRef(null);

  useEffect(() => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setError("");

    const timer = window.setTimeout(async () => {
      try {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const config = { ...DEFAULT_STRIP_CONFIG, layout, photoCount };
        const slots = resolveFrameSlots({ frame, config, photoCount, captionLineCount: 1 });
        const layoutCalc = {
          width: layout === "horizontal" ? 1180 : 620,
          height: layout === "horizontal" ? 430 : 1762,
          orientation: layout,
          photoSlots: slots,
          sizeScale: 1,
          pad: 28,
          gap: 12,
          brandX: layout === "horizontal" ? 590 : 310,
          brandY: layout === "horizontal" ? 380 : 1680,
          captionY: layout === "horizontal" ? 414 : 1722,
          captionLineHeight: 30,
          captionMaxWidth: layout === "horizontal" ? 1124 : 564,
          dateY: 0,
        };

        const dimensions = calculateExportDimensions(layoutCalc, 1);
        canvas.width = dimensions.width;
        canvas.height = dimensions.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Could not create canvas");
        ctx.scale(dimensions.scale, dimensions.scale);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";

        if (frame.isCustom && frame.overlayPath) {
          const processedImg = await loadCustomFrame(frame.overlayPath);
          if (reqId !== requestIdRef.current) return;

          drawFrameOverlay(ctx, processedImg, {
            x: 0,
            y: 0,
            width: layoutCalc.width,
            height: layoutCalc.height,
          }, "cover");

          canvas.toBlob((blob) => {
            if (reqId !== requestIdRef.current) return;
            if (blob) {
              setPreviewUrl(URL.createObjectURL(blob));
            }
            setLoading(false);
          }, "image/png");
        } else {
          ctx.fillStyle = frame.bg;
          ctx.fillRect(0, 0, layoutCalc.width, layoutCalc.height);

          const random = (() => {
            let seed = Array.from(frame.id).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) || 1;
            return () => {
              seed = (seed * 1664525 + 1013904223) >>> 0;
              return seed / 4294967296;
            };
          })();

          const channels = (frame.bg || "#f3eadb").match(/[a-f0-9]{2}/gi)?.slice(0, 3).map((v) => parseInt(v, 16)) ?? [243, 234, 219];
          const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
          const grainColor = luminance < 90 ? "255,240,220" : "70,45,35";
          const grainCount = Math.round(2600 * layoutCalc.sizeScale * layoutCalc.sizeScale);
          const grainStrength = 0.035 * 35 / 100;
          for (let i = 0; i < grainCount; i += 1) {
            ctx.fillStyle = `rgba(${grainColor},${random() * grainStrength})`;
            ctx.fillRect(random() * layoutCalc.width, random() * layoutCalc.height, 1, 1);
          }

          if (slots.length > 0) {
            ctx.fillStyle = "rgba(0,0,0,0.08)";
            slots.forEach((slot) => {
              ctx.fillRect(slot.x, slot.y, slot.width, slot.height);
            });
          }

          ctx.textAlign = "center";
          ctx.fillStyle = frame.ink;
          ctx.font = `italic ${Math.round(54 * layoutCalc.sizeScale)}px "Playfair Display", Georgia, serif`;
          ctx.fillText("thePhoto's", layoutCalc.brandX, layoutCalc.brandY);

          canvas.toBlob((blob) => {
            if (reqId !== requestIdRef.current) return;
            if (blob) {
              setPreviewUrl(URL.createObjectURL(blob));
            }
            setLoading(false);
          }, "image/png");
        }
      } catch (err) {
        if (reqId !== requestIdRef.current) return;
        setError(err.message || "Preview failed");
        setLoading(false);
      }
    }, 50);

    return () => {
      window.clearTimeout(timer);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [frame, layout, photoCount, selected]);

  const handleClick = useCallback(() => {
    if (!compatible && onIncompatibleClick) {
      onIncompatibleClick(frame);
      return;
    }
    onSelect(frame);
  }, [compatible, onIncompatibleClick, onSelect, frame]);

  return (
    <button
      type="button"
      className={"frame-selection-card " + (selected ? "selected" : "") + (compatible ? "" : " incompatible")}
      onClick={handleClick}
      aria-pressed={selected}
      disabled={loading || !compatible}
      aria-disabled={!compatible}
    >
      <div className="frame-preview-wrapper">
        <canvas ref={canvasRef} style={{ position: "absolute", width: 0, height: 0, opacity: 0, pointerEvents: "none" }} aria-hidden="true" />
        <PhotoStripPreview
          src={previewUrl}
          loading={loading}
          orientation={layout}
        />
        {error && <div className="frame-preview-error" role="alert">{error}</div>}
        {!compatible && (
          <div className="frame-incompatible-overlay" aria-hidden="true">
            <span>Tidak cocok untuk {photoCount} foto</span>
          </div>
        )}
      </div>
      <div className="frame-info">
        <span className="frame-name">{frame.name}</span>
        {frame.isCustom && <span className="frame-category-badge">MY FRAMES</span>}
        {frame.isCustom && frame.slots && frame.slots.length > 0 && (
          <span className="frame-photo-count">{frame.slots.length} photos</span>
        )}
      </div>
      {selected && (
        <span className="frame-selected-indicator" aria-hidden="true">
          ✓ Selected
        </span>
      )}
    </button>
  );
}

export default function FrameSelectionPage({
  selectedFrame,
  onFrameChange,
  onContinue,
  layout = "vertical",
  photoCount = 3,
  frameError = "",
}) {
  const builtInFrames = frames.filter((frame) => !frame.isCustom);
  const customFrames = frames.filter((frame) => frame.isCustom);
  const [category, setCategory] = useState("classic");
  const [notification, setNotification] = useState("");

  const isFrameCompatible = (frame) => {
    if (!frame.isCustom) return true;
    if (!frame.slots || !frame.slots.length) return false;
    return frame.slots.length === photoCount;
  };

  const handleIncompatibleClick = (frame) => {
    const slotCount = frame.slots?.length || 0;
    setNotification(`Frame ini tidak dapat dipilih karena dirancang untuk ${slotCount} foto, sedangkan sesi photobooth saat ini menggunakan ${photoCount} foto.`);
    setTimeout(() => setNotification(""), 5000);
  };

  return (
    <section className="frame-selection-page" aria-labelledby="frame-selection-title">
      <header className="frame-selection-header">
        <div>
          <div className="section-kicker">STEP 1 OF 3</div>
          <h1 id="frame-selection-title">Choose Your Frame</h1>
          <p>Select a photo strip design. You can change it later after capturing.</p>
        </div>
      </header>

      <div className="frame-selection-categories" role="group" aria-label="Frame categories">
        <button
          type="button"
          className={category === "classic" ? "selected" : ""}
          aria-pressed={category === "classic"}
          onClick={() => setCategory("classic")}
        >
          CLASSIC FRAMES
        </button>
        <button
          type="button"
          className={category === "custom" ? "selected" : ""}
          aria-pressed={category === "custom"}
          onClick={() => setCategory("custom")}
        >
          MY FRAMES
        </button>
      </div>

      {category === "classic" ? (
        <div className="frame-selection-grid" role="group" aria-label="Classic photo strip frames">
          {builtInFrames.map((frame) => (
            <FramePreview
              key={frame.id}
              frame={frame}
              selected={selectedFrame?.id === frame.id}
              onSelect={onFrameChange}
              layout={layout}
              photoCount={photoCount}
              compatible={true}
            />
          ))}
        </div>
      ) : customFrames.length ? (
        <div className="frame-selection-grid" role="group" aria-label="My custom frames">
          {customFrames.map((frame) => {
            const compatible = isFrameCompatible(frame);
            return (
              <FramePreview
                key={frame.id}
                frame={frame}
                selected={selectedFrame?.id === frame.id}
                onSelect={onFrameChange}
                layout={layout}
                photoCount={photoCount}
                compatible={compatible}
                onIncompatibleClick={handleIncompatibleClick}
              />
            );
          })}
        </div>
      ) : (
        <div className="my-frames-empty-state">
          <div className="my-frames-placeholder" aria-hidden="true">
            <span className="my-frames-placeholder-label">THE PHOTO&apos;S</span>
            <span className="my-frames-placeholder-window" />
            <span className="my-frames-placeholder-caption" />
          </div>
          <p>Your frames are coming soon!</p>
          <small>Custom frames made by ThePhoto&apos;s.</small>
        </div>
      )}

      {frameError && (
        <div className="frame-selection-error" role="alert">
          <p className="error-message">{frameError}</p>
        </div>
      )}

      {notification && (
        <div className="frame-selection-notification" role="alert">
          <p className="notification-message">{notification}</p>
        </div>
      )}

      <footer className="frame-selection-footer">
        <button
          type="button"
          className="primary-button frame-selection-continue"
          onClick={onContinue}
          disabled={!selectedFrame || !!frameError}
        >
          CONTINUE TO PHOTOBOOTH
        </button>
      </footer>
    </section>
  );
}