import { useCallback, useEffect, useRef, useState } from "react";
import { Heart } from "lucide-react";
import DevelopingOverlay from "./components/DevelopingOverlay.jsx";
import FrameSelectionPage from "./components/FrameSelectionPage.jsx";
import PhotoCustomizationPage from "./components/PhotoCustomizationPage.jsx";
import PhotoboothHero from "./components/PhotoboothHero.jsx";
import PhotoboothPage from "./components/PhotoboothPage.jsx";
import SoundtrackPanel from "./components/SoundtrackPanel.jsx";
import TogetherMode from "./components/together/TogetherMode.jsx";
import UserTutorial from "./components/UserTutorial.jsx";
import useCamera from "./hooks/useCamera.js";
import usePhotoboothSession from "./hooks/usePhotoboothSession.js";
import {
  DEFAULT_FRAME_PAPER,
  DEFAULT_GLOBAL_FILTER,
  DEFAULT_STRIP_CONFIG,
  filters,
  frames,
  normalizeFramePaper,
  normalizeGlobalFilter,
  renderPhotoStrip,
  shotCount,
  resolveFrameSlots,
  computeMedianSlotRatio,
} from "./lib/photobooth.js";
import {
  isTutorialComplete,
  markTutorialComplete,
} from "./lib/tutorialStorage.js";

export default function App() {
  const tutorialTriggerRef = useRef(null);
  const {
    videoRef,
    cameraOn,
    cameraOpening,
    cameraError,
    facingMode,
    torchSupported,
    torchActive,
    startCamera,
    stopCamera,
    flipCamera,
    syncTorch,
  } = useCamera();
  const [flashEnabled, setFlashEnabled] = useState(false);
  const [mirrored, setMirrored] = useState(true);
  const [mode, setMode] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get("mode") === "together" ? "together" : "solo";
    } catch {
      return "solo";
    }
  });
  const [soloStep, setSoloStep] = useState("choose-frame");
  const [selectedFrame, setSelectedFrame] = useState(frames[0]);
  const [tutorialOpen, setTutorialOpen] = useState(() => {
    try {
      return !isTutorialComplete(window.localStorage);
    } catch (error) {
      console.warn(
        "Could not read the tutorial preference from localStorage.",
        error,
      );
      return true;
    }
  });
  const [selectedPhotoCount, setSelectedPhotoCount] = useState(shotCount);
const [frameError, setFrameError] = useState("");
  const [retakeTargetId, setRetakeTargetId] = useState(null);
  const retakeTargetRef = useRef(null);
  const retakeCameraRequestRef = useRef(false);
  const retakeRunningRef = useRef(false);
  const [frame, setFrame] = useState(frames[0]);
  const [framePaper, setFramePaper] = useState({ ...DEFAULT_FRAME_PAPER });
  const [globalFilter, setGlobalFilter] = useState({
    ...DEFAULT_GLOBAL_FILTER,
  });
  const filter =
    filters.find((item) => item.id === globalFilter.filterId) ?? filters[0];
  const [caption, setCaption] = useState("a little piece of today");
  const [stripConfig, setStripConfig] = useState({ ...DEFAULT_STRIP_CONFIG });
  const [selectedPhotoId, setSelectedPhotoId] = useState("");

  const effectivePhotoCount = (() => {
    const slots = resolveFrameSlots({
      frame: frame,
      config: stripConfig,
      photoCount: selectedPhotoCount,
      captionLineCount: 1,
    });
    return slots.length > 0 ? slots.length : selectedPhotoCount;
  })();

  const finishTutorial = useCallback(() => {
    try {
      markTutorialComplete(window.localStorage);
    } catch (error) {
      console.warn(
        "Could not save the tutorial preference to localStorage.",
        error,
      );
    }
    setTutorialOpen(false);
  }, []);

  const {
    shots,
    countdown,
    taking,
    developing,
    flash,
    screenFlash,
    shutter,
    showResult,
    sessionError,
    capturedAt,
    runSession: runPhotoSession,
    runRetake: runPhotoRetake,
    cancelSession,
    cancelRetake,
    resetSession,
    updateShotEdits,
    resetShotEdits,
  } = usePhotoboothSession({
    mirrored,
    flashEnabled,
    torchActive,
  });

  useEffect(() => {
    void syncTorch(cameraOn && flashEnabled);
  }, [cameraOn, facingMode, flashEnabled, syncTorch]);

  useEffect(() => {
    if (!shots.length) {
      setSelectedPhotoId("");
      return;
    }
    setSelectedPhotoId((current) =>
      shots.some((photo) => photo.id === current) ? current : shots[0].id,
    );
  }, [shots]);

  const [stripUrl, setStripUrl] = useState("");
  const [stripLoading, setStripLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportedBlob, setExportedBlob] = useState(null);
  const [exportedFileName, setExportedFileName] = useState("");
  const [exportedPreviewUrl, setExportedPreviewUrl] = useState("");
  const [stripError, setStripError] = useState("");
  const [stripWarning, setStripWarning] = useState("");
  const stripRequestRef = useRef(0);
  const stripObjectUrlsRef = useRef(new Set());

  useEffect(() => {
    if (!exportedBlob) {
      setExportedPreviewUrl("");
      return undefined;
    }

    const url = URL.createObjectURL(exportedBlob);
    setExportedPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [exportedBlob]);

  const invalidateStrip = useCallback(() => {
    stripRequestRef.current += 1;
    setStripUrl("");
    setStripLoading(false);
    setStripError("");
    setStripWarning("");
    setExportedBlob(null);
    setExportedFileName("");
  }, []);

  const renderStripBlob = useCallback(
    (scale) =>
      renderPhotoStrip({
        shots,
        frame,
        framePaper,
        caption: stripConfig.captionVisible === false ? "" : caption,
        capturedAt,
        config: { ...stripConfig, exportScale: scale },
        globalFilter,
      }),
    [shots, frame, framePaper, caption, capturedAt, stripConfig, globalFilter],
  );

  const makeStrip = useCallback(async () => {
    if (!shots.length) return null;
    const requestId = ++stripRequestRef.current;
    setStripLoading(true);
    setStripError("");
    try {
      const result = await renderStripBlob(1);
      if (requestId !== stripRequestRef.current) return null;
      const url = URL.createObjectURL(result.blob);
      stripObjectUrlsRef.current.add(url);
      setStripUrl(url);
      if (result.warning) {
        setStripWarning(result.warning);
      }
      return url;
    } catch (error) {
      if (requestId === stripRequestRef.current) {
        setStripError(error.message || "Could not prepare the photo strip.");
      }
      return null;
    } finally {
      if (requestId === stripRequestRef.current) setStripLoading(false);
    }
  }, [shots.length, renderStripBlob]);

  useEffect(() => {
    if (!showResult || !shots.length) return undefined;
    const timer = window.setTimeout(() => void makeStrip(), 120);
    return () => window.clearTimeout(timer);
  }, [showResult, shots.length, makeStrip]);

  useEffect(
    () => () => {
      stripRequestRef.current += 1;
      stripObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      stripObjectUrlsRef.current.clear();
    },
    [],
  );

  useEffect(() => {
    stripObjectUrlsRef.current.forEach((url) => {
      if (url !== stripUrl) {
        URL.revokeObjectURL(url);
        stripObjectUrlsRef.current.delete(url);
      }
    });
  }, [stripUrl]);

  useEffect(() => {
    if (!cameraOn && taking) {
      if (retakeTargetId) cancelRetake();
      else cancelSession();
    }
  }, [cameraOn, taking, retakeTargetId, cancelRetake, cancelSession]);

  useEffect(() => {
    if (mode !== "solo" || soloStep !== "capture" || !retakeTargetId) return;

    if (cameraOn) {
      retakeCameraRequestRef.current = false;
      if (retakeRunningRef.current) return;
      retakeRunningRef.current = true;
      const targetId = retakeTargetId;
      void runPhotoRetake(videoRef.current, targetId).then((completed) => {
        retakeRunningRef.current = false;
        if (retakeTargetRef.current !== targetId || !completed) return;
        retakeTargetRef.current = null;
        setRetakeTargetId(null);
        invalidateStrip();
        stopCamera();
        setSoloStep("edit");
      });
      return;
    }

    if (cameraOpening || !retakeCameraRequestRef.current) return;
    retakeCameraRequestRef.current = false;
    void startCamera();
  }, [
    soloStep,
    retakeTargetId,
    cameraOn,
    cameraOpening,
    runPhotoRetake,
    startCamera,
    stopCamera,
    invalidateStrip,
  ]);

  const updateFrame = (nextFrame) => {
    setFrame(nextFrame);
    setFramePaper((current) =>
      normalizeFramePaper({ ...current, paperColor: "palette" }),
    );
    invalidateStrip();
  };

  const handleFrameSelect = (nextFrame) => {
    setFrameError("");
    if (nextFrame.isCustom) {
      const slots = nextFrame.slots || [];
      if (slots.length === 0 || slots.length > 8) {
        setFrameError(
          slots.length === 0
            ? "This frame has no photo slots."
            : `This frame has ${slots.length} photo slots. Maximum is 8.`,
        );
        return;
      }
      const enrichedFrame = { ...nextFrame, slots };
      setSelectedFrame(enrichedFrame);
      setFrame(enrichedFrame);
    } else {
      setSelectedFrame(nextFrame);
      setFrame(nextFrame);
    }
    setFramePaper((current) =>
      normalizeFramePaper({ ...current, paperColor: "palette" }),
    );
    invalidateStrip();
  };

  const updateFramePaper = (patch) => {
    setFramePaper((current) => normalizeFramePaper({ ...current, ...patch }));
    invalidateStrip();
  };

  const resetFramePaper = () => {
    setFramePaper({ ...DEFAULT_FRAME_PAPER });
    invalidateStrip();
  };

  const updateCaption = (nextCaption) => {
    setCaption(nextCaption);
    invalidateStrip();
  };

  const updateStripConfiguration = (nextConfig) => {
    setStripConfig(nextConfig);
    invalidateStrip();
  };

  const updatePhotoEdit = (photoId, patch) => {
    updateShotEdits(photoId, patch);
    invalidateStrip();
  };

  const handleResetShotEdits = (photoId) => {
    resetShotEdits(photoId);
    invalidateStrip();
  };

  const updateGlobalFilter = (patch) => {
    setGlobalFilter(
      normalizeGlobalFilter({
        filterId: patch.filterId,
        filterIntensity: 100,
      }),
    );
    invalidateStrip();
  };

  const runSession = async () => {
    if (cameraOpening || taking || developing) return;
    if (retakeTargetId) {
      if (!cameraOn) await startCamera();
      return;
    }
    if (!cameraOn) {
      await startCamera();
      return;
    }
    invalidateStrip();
    const completed = await runPhotoSession(
      videoRef.current,
      effectivePhotoCount,
    );
    if (completed) {
      stopCamera();
      setSoloStep("edit");
    }
  };

  const handleStopCamera = () => {
    if (taking || developing) cancelSession();
    stopCamera();
  };

  const handleRetake = (photoId) => {
    if (taking || developing || !shots.some((photo) => photo.id === photoId))
      return;
    retakeTargetRef.current = photoId;
    retakeCameraRequestRef.current = true;
    setRetakeTargetId(photoId);
    setSoloStep("capture");
  };

  const handleCancelRetake = () => {
    cancelRetake();
    retakeRunningRef.current = false;
    retakeCameraRequestRef.current = false;
    retakeTargetRef.current = null;
    setRetakeTargetId(null);
    stopCamera();
    setSoloStep("edit");
  };

  const handleNewSession = () => {
    if (cameraOn || cameraOpening) stopCamera();
    if (retakeTargetId) cancelRetake();
    retakeTargetRef.current = null;
    retakeRunningRef.current = false;
    retakeCameraRequestRef.current = false;
    setRetakeTargetId(null);
    resetSession();
    invalidateStrip();
    setSoloStep("choose-frame");
    setSelectedFrame(frames[0]);
    setFrame(frames[0]);
    setFramePaper({ ...DEFAULT_FRAME_PAPER });
    setGlobalFilter({ ...DEFAULT_GLOBAL_FILTER });
    setCaption("a little piece of today");
    setStripConfig({ ...DEFAULT_STRIP_CONFIG });
    setSelectedPhotoCount(shotCount);
    setFrameError("");
  };

  const downloadBlob = (blob, fileName) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    try {
      link.click();
    } finally {
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  const saveStrip = async () => {
    if (exporting || stripLoading || !shots.length) return;
    if (exportedBlob) {
      setStripError("");
      try {
        downloadBlob(exportedBlob, exportedFileName);
      } catch (error) {
        setStripError(error.message || "Could not download the photo strip.");
      }
      return;
    }

    setExporting(true);
    setStripError("");
    try {
      const result = await renderStripBlob(stripConfig.exportScale);
      const fileName = "thephotos-" + Date.now() + ".png";
      downloadBlob(result.blob, fileName);
      setExportedBlob(result.blob);
      setExportedFileName(fileName);
    } catch (error) {
      setStripError(error.message || "Could not download the photo strip.");
    } finally {
      setExporting(false);
    }
  };

  const switchMode = (nextMode) => {
    if (nextMode === mode) return;
    if (nextMode === "together" && (cameraOn || cameraOpening)) {
      handleStopCamera();
    }
    setMode(nextMode);
    if (nextMode === "solo") {
      setSoloStep("choose-frame");
    }
  };

  const retakeIndex = retakeTargetId
    ? shots.findIndex((photo) => photo.id === retakeTargetId) + 1
    : null;

  return (
    <main id="top" className="app-shell">
      <div className="grain" aria-hidden="true" />
      <header className="topbar">
        <a className="wordmark" href="#top">
          <span className="wordmark-star" aria-hidden="true" /> thePhoto's
        </a>
        <div className="top-note">
          A LITTLE PHOTOBOOTH EXPERIENCE <span></span>
        </div>
        <div className="top-right">
          <div className="mode-switcher" role="group" aria-label="Photobooth mode">
            <button
              type="button"
              className={mode === "solo" ? "is-active" : ""}
              aria-pressed={mode === "solo"}
              onClick={() => switchMode("solo")}
            >
              SOLO
            </button>
            <button
              type="button"
              className={mode === "together" ? "is-active" : ""}
              aria-pressed={mode === "together"}
              onClick={() => switchMode("together")}
            >
              TOGETHER
            </button>
          </div>
          <button
            ref={tutorialTriggerRef}
            type="button"
            className="tutorial-trigger"
            onClick={() => setTutorialOpen(true)}
          >
            HOW TO USE
          </button>
        </div>
      </header>

      <UserTutorial
        open={tutorialOpen}
        onFinish={finishTutorial}
        returnFocusRef={tutorialTriggerRef}
      />

      {mode === "solo" && soloStep === "choose-frame" && (
        <FrameSelectionPage
          selectedFrame={selectedFrame}
          onFrameChange={handleFrameSelect}
          onContinue={() => setSoloStep("capture")}
          layout={stripConfig.layout}
          photoCount={selectedPhotoCount}
          frameError={frameError}
        />
      )}

      {mode === "solo" && soloStep === "capture" && (
        <div
          key="shared-soundtrack-capture"
          className="shared-soundtrack is-studio-split"
        >
          <SoundtrackPanel />
          <PhotoboothPage
            videoRef={videoRef}
            cameraOn={cameraOn}
            cameraOpening={cameraOpening}
            cameraError={cameraError}
            facingMode={facingMode}
            mirrored={mirrored}
            flashEnabled={flashEnabled}
            torchSupported={torchSupported}
            torchActive={torchActive}
            countdown={countdown}
            taking={taking}
            developing={developing}
            flash={flash}
            screenFlash={screenFlash}
            shutter={shutter}
            shots={shots}
            photoCount={effectivePhotoCount}
            lockPhotoCount={selectedFrame.isCustom}
            customFrameRatio={selectedFrame.isCustom ? selectedFrame.slots ? computeMedianSlotRatio(selectedFrame.slots) : null : null}
            onPhotoCountChange={setSelectedPhotoCount}
            sessionError={sessionError}
            filterStyle="none"
            retakeIndex={retakeIndex > 0 ? retakeIndex : null}
            onCameraAction={runSession}
            onFlipCamera={flipCamera}
            onToggleFlash={() => setFlashEnabled((current) => !current)}
            onToggleMirror={() => setMirrored((current) => !current)}
            onStopCamera={handleStopCamera}
            onCancelRetake={handleCancelRetake}
            onCustomize={() => setSoloStep("edit")}
            onNewSession={handleNewSession}
            showResult={showResult}
          />
        </div>
      )}

      {mode === "solo" && soloStep === "edit" && (
        <>
          <div
            key="shared-soundtrack-edit"
            className="shared-soundtrack is-customizing"
          >
            <SoundtrackPanel hideSectionKicker={soloStep === "edit"} />
          </div>
          <div key="photo-customization-edit">
            <PhotoCustomizationPage
              shots={shots}
              frame={frame}
              frames={frames}
              framePaper={framePaper}
              caption={caption}
              stripConfig={stripConfig}
              stripUrl={stripUrl}
              exportedPreviewUrl={exportedPreviewUrl}
              stripLoading={stripLoading}
              stripError={stripError}
              stripWarning={stripWarning}
              exporting={exporting}
              exportReady={Boolean(exportedBlob)}
              filter={filter}
              globalFilter={globalFilter}
              selectedPhotoId={selectedPhotoId}
              onBack={() => setSoloStep("capture")}
              onNewSession={handleNewSession}
              onRetake={handleRetake}
              onFrameChange={updateFrame}
              onFramePaperChange={updateFramePaper}
              onFramePaperReset={resetFramePaper}
              onCaptionChange={updateCaption}
              onStripConfigChange={updateStripConfiguration}
              onFilterChange={updateGlobalFilter}
              onPhotoSelect={setSelectedPhotoId}
              onPhotoEdit={updatePhotoEdit}
              onPhotoReset={handleResetShotEdits}
              onRetryPreview={makeStrip}
              onExport={saveStrip}
            />
          </div>
        </>
      )}

      {mode === "together" && (
        <TogetherMode />
      )}

      {(developing || exporting) && (
        <DevelopingOverlay isExporting={exporting} />
      )}

      <footer className="footer">
        <span>thePhoto's © 2026</span>
        <span>
          MADE WITH LOVE <Heart size={11} fill="currentColor" />
        </span>
        <span>KEEP A COPY. KEEP A MEMORY.</span>
      </footer>
    </main>
  );
}
