import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Download, X } from "lucide-react";
import {
  DEFAULT_FRAME_PAPER,
  DEFAULT_GLOBAL_FILTER,
  DEFAULT_STRIP_CONFIG,
  filters,
  frames,
  normalizeFramePaper,
  normalizeGlobalFilter,
  normalizePhotoEdits,
} from "../../lib/photobooth.js";
import { renderCouplePhotoStrip } from "../../lib/coupleStrip.js";
import FramePicker from "../FramePicker.jsx";
import FramePaperSettings from "../FramePaperSettings.jsx";
import GlobalFilterControls from "../GlobalFilterControls.jsx";
import PhotoEditor from "../PhotoEditor.jsx";
import PhotoStripPreview from "../PhotoStripPreview.jsx";

export default function TogetherCustomization({
  room,
  pairs,
  onPairsChange,
  onBackToBooth,
  frameId,
  framePaper: initialFramePaper,
  updateFrame,
  isHost,
}) {
  const frame = frames.find((f) => f.id === frameId) || frames[0];
  const photoCount = pairs.length * 2;

  const isFrameCompatible = (candidate) => {
    if (!candidate.isCustom) return true;
    if (!candidate.slots || !candidate.slots.length) return false;
    return candidate.slots.length === photoCount;
  };

  const frameDisabled = (candidate) => !isFrameCompatible(candidate);
  const frameNote = (candidate) => {
    if (!candidate.isCustom) return null;
    if (!candidate.slots || !candidate.slots.length) return "needs photo slots";
    return candidate.slots.length === photoCount ? null : `needs ${photoCount} photos`;
  };
  const [framePaper, setFramePaper] = useState(initialFramePaper || { ...DEFAULT_FRAME_PAPER });
  const [globalFilter, setGlobalFilter] = useState({ ...DEFAULT_GLOBAL_FILTER });
  const [caption, setCaption] = useState("miles apart, same frame");
  const [layout, setLayout] = useState("vertical");
  const [showDate, setShowDate] = useState(true);
  const [exportScale, setExportScale] = useState(2);
  const [exportQuality, setExportQuality] = useState("high");
  const [stripUrl, setStripUrl] = useState("");
  const [stripLoading, setStripLoading] = useState(false);
  const [stripError, setStripError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const requestIdRef = useRef(0);

  const completedPairs = pairs.filter((p) => p?.host && p?.guest);
  const flatPhotos = completedPairs.flatMap((pair) => [pair.host, pair.guest]);
  const [selectedPhotoId, setSelectedPhotoId] = useState(() => flatPhotos[0]?.id || "");
  const filter = filters.find((item) => item.id === globalFilter.filterId) ?? filters[0];

  useEffect(() => {
    if (!flatPhotos.length) return;
    if (!flatPhotos.some((p) => p.id === selectedPhotoId)) {
      setSelectedPhotoId(flatPhotos[0].id);
    }
  }, [flatPhotos, selectedPhotoId]);

  const buildStrip = useCallback(async (scale = 1) => {
    if (!completedPairs.length) return null;
    return renderCouplePhotoStrip({
      pairs: completedPairs,
      frame,
      framePaper,
      caption,
      capturedAt: new Date(),
      config: {
        ...DEFAULT_STRIP_CONFIG,
        layout,
        showDate,
        exportScale: scale,
        exportQuality,
      },
      globalFilter,
      hostName: room?.host?.name || "Partner A",
      guestName: room?.guest?.name || "Partner B",
    });
  }, [caption, completedPairs, exportQuality, frame, framePaper, globalFilter, layout, room?.guest?.name, room?.host?.name, showDate]);

  useEffect(() => {
    if (!completedPairs.length) return undefined;
    const reqId = ++requestIdRef.current;
    let activeUrl = "";
    const timer = window.setTimeout(async () => {
      setStripLoading(true);
      setStripError("");
      try {
        const res = await buildStrip(1);
        if (reqId !== requestIdRef.current || !res) return;
        activeUrl = URL.createObjectURL(res.blob);
        setStripUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return activeUrl;
        });
      } catch (err) {
        if (reqId === requestIdRef.current) {
          setStripError(err.message || "Could not prepare couple strip.");
        }
      } finally {
        if (reqId === requestIdRef.current) setStripLoading(false);
      }
    }, 120);

    return () => {
      window.clearTimeout(timer);
    };
  }, [buildStrip, completedPairs.length]);

  useEffect(() => () => {
    if (stripUrl) URL.revokeObjectURL(stripUrl);
  }, [stripUrl]);

  const handleFrameChange = useCallback(async (nextFrame) => {
    if (!isHost || !updateFrame) return;
    if (!isFrameCompatible(nextFrame)) return;
    const nextFramePaper = normalizeFramePaper({ ...framePaper, paperColor: "palette" });
    const ok = await updateFrame(nextFrame.id, nextFramePaper);
    if (ok) {
      setFramePaper(nextFramePaper);
    }
  }, [isHost, updateFrame, framePaper, isFrameCompatible]);

  const handleFramePaperChange = useCallback(async (patch) => {
    const nextFramePaper = normalizeFramePaper({ ...framePaper, ...patch });
    setFramePaper(nextFramePaper);
    if (isHost && updateFrame) {
      await updateFrame(frameId, nextFramePaper);
    }
  }, [frameId, framePaper, isHost, updateFrame]);

  const handleFramePaperReset = useCallback(async () => {
    const nextFramePaper = { ...DEFAULT_FRAME_PAPER };
    setFramePaper(nextFramePaper);
    if (isHost && updateFrame) {
      await updateFrame(frameId, nextFramePaper);
    }
  }, [frameId, isHost, updateFrame]);

  const updatePhotoEdit = (photoId, patch) => {
    onPairsChange((current) =>
      current.map((pair) => ({
        host:
          pair.host?.id === photoId
            ? { ...pair.host, edits: normalizePhotoEdits({ ...pair.host.edits, ...patch }) }
            : pair.host,
        guest:
          pair.guest?.id === photoId
            ? { ...pair.guest, edits: normalizePhotoEdits({ ...pair.guest.edits, ...patch }) }
            : pair.guest,
      })),
    );
  };

  const resetPhotoEdit = (photoId) => {
    onPairsChange((current) =>
      current.map((pair) => ({
        host:
          pair.host?.id === photoId
            ? { ...pair.host, edits: normalizePhotoEdits({}) }
            : pair.host,
        guest:
          pair.guest?.id === photoId
            ? { ...pair.guest, edits: normalizePhotoEdits({}) }
            : pair.guest,
      })),
    );
  };

  const handleExport = async () => {
    if (exporting || stripLoading || !completedPairs.length) return;
    setExporting(true);
    setStripError("");
    try {
      const res = await buildStrip(exportScale);
      if (!res?.blob) return;
      const url = URL.createObjectURL(res.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `thephotos-together-${Date.now()}.png`;
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (err) {
      setStripError(err.message || "Could not export couple strip.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="customization-page together-customization" aria-labelledby="together-customize-title">
      <header className="customization-heading">
        <div>
          <div className="section-kicker">TOGETHER KEEPSAKE / CUSTOMIZE</div>
          <h1 id="together-customize-title">Your couple photo strip</h1>
          <p>Both partners&apos; frames paired together. Customize paper, film, and export as PNG.</p>
        </div>
        <div className="customization-navigation">
          <button type="button" className="secondary-button" onClick={onBackToBooth}>
            <ArrowLeft size={15} /> BACK TO TOGETHER BOOTH
          </button>
        </div>
      </header>

      <div className="customization-layout">
        <aside className="customization-controls">
          <section aria-label="Couple frame palette">
            <div className="section-kicker">01 / THE FRAME</div>
            <h2 className="panel-title">Pick your paper</h2>
            <FramePicker
              frames={frames}
              selectedFrame={frame}
              onChange={handleFrameChange}
              label="Couple photo strip frame"
              disabled={!isHost}
              frameDisabled={frameDisabled}
              frameNote={frameNote}
            />
            {!isHost && (
              <p className="together-frame-note">Frame is set by the host.</p>
            )}
          </section>

          <section aria-label="Couple strip film preset">
            <div className="section-kicker">02 / THE FILM</div>
            <h2 className="panel-title">Choose a filter</h2>
            <GlobalFilterControls
              filter={filter}
              onChange={(patch) => setGlobalFilter(normalizeGlobalFilter({ ...patch, filterIntensity: 100 }))}
            />
          </section>

<details className="customization-disclosure">
            <summary>Paper color, texture & border</summary>
            <FramePaperSettings
              framePaper={framePaper}
              currentFrame={frame}
              onChange={handleFramePaperChange}
              onReset={handleFramePaperReset}
              disabled={!isHost}
            />
            {!isHost && (
              <p className="together-frame-note">Paper settings are set by the host.</p>
            )}
          </details>

          <label className="caption-label" htmlFor="together-caption">
            03 / COUPLE NOTE AT THE BOTTOM
          </label>
          <input
            id="together-caption"
            className="caption-input"
            maxLength={48}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
          />

          <div className="together-layout-controls">
            <fieldset>
              <legend>COUPLE STRIP LAYOUT</legend>
              <div className="strip-layout-options">
                {[
                  ["vertical", "Vertical (2-col)"],
                  ["horizontal", "Horizontal (2-row)"],
                ].map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={layout === val ? "selected" : ""}
                    onClick={() => setLayout(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="strip-date-toggle">
              <input
                type="checkbox"
                checked={showDate}
                onChange={(e) => setShowDate(e.target.checked)}
              />
              <span>Print session date</span>
            </label>
          </div>
        </aside>

        <section className="final-strip-panel">
          <div className="section-kicker">04 / COUPLE PREVIEW</div>
          <h2 className="panel-title">Your keepsake</h2>
          <div className="final-strip-preview">
            <PhotoStripPreview
              src={stripUrl}
              loading={stripLoading}
              orientation={layout}
            />
          </div>
          <button
            type="button"
            className="secondary-button view-photo-button"
            disabled={stripLoading || !stripUrl}
            onClick={() => setPreviewOpen(true)}
          >
            VIEW PHOTO
          </button>
          {stripError && (
            <p className="error-message" role="alert">
              {stripError}
            </p>
          )}
          <div className="customization-export">
            <div className="section-kicker">05 / EXPORT</div>
            <h3>Save couple strip</h3>
            <div className="export-settings">
              <label>
                <span>PNG resolution</span>
                <select value={exportScale} onChange={(e) => setExportScale(Number(e.target.value))}>
                  <option value="1">Standard · 1×</option>
                  <option value="2">Print · 2×</option>
                  <option value="3">High resolution · 3×</option>
                </select>
              </label>
              <label>
                <span>Resampling quality</span>
                <select value={exportQuality} onChange={(e) => setExportQuality(e.target.value)}>
                  <option value="low">Fast</option>
                  <option value="medium">Balanced</option>
                  <option value="high">High</option>
                </select>
              </label>
            </div>
            <button
              type="button"
              className="primary-button"
              onClick={handleExport}
              disabled={stripLoading || exporting || !stripUrl}
            >
              <Download size={16} />
              {exporting ? "PREPARING PNG..." : "DOWNLOAD COUPLE STRIP"}
            </button>
          </div>
        </section>
      </div>

      {flatPhotos.length > 0 && (
        <section className="customization-editor">
          <div>
            <div className="section-kicker">06 / A LITTLE RETOUCH</div>
            <h2 className="panel-title">Fine-tune each photo</h2>
          </div>
          <PhotoEditor
            photos={flatPhotos}
            selectedPhotoId={selectedPhotoId}
            globalCrop={{ cropX: 50, cropY: 50 }}
            globalFilter={globalFilter}
            slotWidth={layout === "vertical" ? 420 : 390}
            slotHeight={layout === "vertical" ? 290 : 270}
            onSelect={setSelectedPhotoId}
            onChange={updatePhotoEdit}
            onReset={resetPhotoEdit}
          />
        </section>
      )}

      {previewOpen &&
        createPortal(
          <div
            className="photo-preview-backdrop"
            onClick={(event) => {
              if (event.target === event.currentTarget) setPreviewOpen(false);
            }}
          >
            <section
              className="photo-preview-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="together-preview-title"
              onClick={(event) => event.stopPropagation()}
            >
              <header className="photo-preview-heading">
                <div>
                  <div className="section-kicker">FINAL REVIEW</div>
                  <h2 id="together-preview-title">Your couple photo strip</h2>
                </div>
                <button
                  type="button"
                  className="capture-result-close"
                  aria-label="Close photo preview"
                  onClick={() => setPreviewOpen(false)}
                >
                  <X size={20} />
                </button>
              </header>
              <div className="photo-preview-lightbox-content">
                <PhotoStripPreview src={stripUrl} loading={false} orientation={layout} />
              </div>
              <div className="photo-preview-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setPreviewOpen(false)}
                >
                  CLOSE
                </button>
                <button
                  type="button"
                  className="primary-button"
                  onClick={handleExport}
                  disabled={exporting || stripLoading}
                >
                  <Download size={15} />
                  {exporting ? "PREPARING PNG..." : "DOWNLOAD PHOTO"}
                </button>
              </div>
            </section>
          </div>,
          document.body,
        )}
    </section>
  );
}
