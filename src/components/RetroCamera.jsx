import { useEffect, useState } from "react";
import { Camera, FlipHorizontal, RefreshCw, Zap } from "lucide-react";
import { shotCount } from "../lib/photobooth.js";

export default function RetroCamera({
  videoRef,
  cameraOn,
  cameraOpening = false,
  facingMode = "user",
  mirrored = true,
  flashEnabled = false,
  torchSupported = false,
  torchActive = false,
  countdown,
  taking,
  flash,
  shutter = false,
  shots,
  photoCount = shotCount,
  filterStyle,
  retakeIndex = null,
  onFlipCamera = () => {},
  onToggleFlash = () => {},
  onToggleMirror = () => {},
  cameraFlipDisabled = false,
  flashDisabled = false,
  mirrorDisabled = false,
  customFrameRatio = null,
}) {
  const latestPhoto = shots.at(-1) ?? null;
  const [briefPreview, setBriefPreview] = useState(null);

  useEffect(() => {
    if (!taking || !latestPhoto) {
      setBriefPreview(null);
      return undefined;
    }

    setBriefPreview(latestPhoto);
    const timer = window.setTimeout(() => setBriefPreview(null), 620);
    return () => window.clearTimeout(timer);
  }, [latestPhoto?.id, taking]);

  const capturedPreview = !cameraOn ? latestPhoto : briefPreview;
  const isEnvironment = facingMode === "environment";
  const showFlash = Boolean(flash && flashEnabled && !torchActive);
  const showShutter = Boolean(shutter && !showFlash);

  return (
    <div className="retro-camera" role="region" aria-label="Live camera viewfinder">
      <div
        className={
          "retro-camera-screen " +
          (isEnvironment ? "is-environment " : "is-user ") +
          (cameraOn ? "is-camera-on " : "") +
          (cameraOpening ? "is-opening " : "") +
          (showFlash ? "is-flashing " : "") +
          (showShutter ? "is-shuttering" : "")
        }
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-label={isEnvironment ? "Live rear camera preview" : "Live front camera preview"}
          aria-hidden={!cameraOn || Boolean(capturedPreview)}
          className={
            "retro-camera-video " +
            (cameraOn && !capturedPreview ? "is-visible " : "") +
            (mirrored ? "is-mirrored" : "")
          }
          style={{ filter: filterStyle }}
        />
        {customFrameRatio && cameraOn && !capturedPreview && (
          <div className="frame-crop-guide" style={{ aspectRatio: customFrameRatio }} aria-hidden="true">
            <div className="frame-crop-guide-corner top-left" />
            <div className="frame-crop-guide-corner top-right" />
            <div className="frame-crop-guide-corner bottom-left" />
            <div className="frame-crop-guide-corner bottom-right" />
          </div>
        )}
        {capturedPreview && (
          <img
            className="retro-camera-captured"
            src={capturedPreview.original}
            alt="Most recently captured photo"
            style={{ filter: filterStyle }}
          />
        )}
        {!cameraOn && !capturedPreview && (
          <div className="retro-camera-placeholder">
            <Camera size={28} aria-hidden="true" />
            <span>YOUR MOMENT GOES HERE</span>
            <small>Find a little light. We&apos;ll take it from here.</small>
          </div>
        )}
        {cameraOpening && (
          <div className="retro-camera-startup" role="status" aria-live="polite">
            POWERING ON
          </div>
        )}
        <div className="retro-camera-hud retro-camera-hud-top" aria-hidden="true">
          <span>{isEnvironment ? "REAR CAMERA" : "FRONT CAMERA"}</span>
          {flashEnabled && (
            <span className="retro-camera-hud-flash">
              <Zap size={11} fill="currentColor" />
              {torchActive ? "TORCH ACTIVE" : "SCREEN FLASH"}
            </span>
          )}
          <span><i /> REC · HD</span>
        </div>
        {countdown !== null && (
          <div className="retro-camera-countdown" role="status" aria-live="assertive" aria-atomic="true">
            {countdown}
          </div>
        )}
        {taking && countdown === null && (
          <div className="retro-camera-progress" role="status" aria-live="polite">
            PHOTO {retakeIndex ?? shots.length + 1} / {photoCount}
          </div>
        )}
        <div className="retro-camera-hud retro-camera-hud-bottom" aria-hidden="true">
          <span>{mirrored ? "MIRROR ON" : "MIRROR OFF"}</span>
          <span>KEEP THIS ONE</span>
          <span>ISO AUTO</span>
        </div>
      </div>

      <div className="retro-camera-controls" role="group" aria-label="Camera settings">
        <button
          type="button"
          className="retro-camera-control"
          onClick={onFlipCamera}
          disabled={cameraFlipDisabled || !cameraOn}
          aria-label={isEnvironment ? "Switch to front camera" : "Switch to back camera"}
          title={isEnvironment ? "Switch to front camera" : "Switch to back camera"}
        >
          <RefreshCw size={16} />
          <span>{isEnvironment ? "REAR" : "FRONT"}</span>
        </button>
        <button
          type="button"
          className={"retro-camera-control" + (mirrored ? " is-active" : "")}
          onClick={onToggleMirror}
          disabled={mirrorDisabled}
          aria-pressed={mirrored}
          aria-label={mirrored ? "Turn mirror off" : "Turn mirror on"}
          title="Mirror preview and captured photos"
        >
          <FlipHorizontal size={16} />
          <span>MIRROR {mirrored ? "ON" : "OFF"}</span>
        </button>
        <button
          type="button"
          className={"retro-camera-control" + (flashEnabled ? " is-active" : "")}
          onClick={onToggleFlash}
          disabled={flashDisabled || !cameraOn}
          aria-pressed={flashEnabled}
          aria-label={
            flashEnabled
              ? "Disable flash"
              : torchSupported
                ? "Enable device torch"
                : "Enable screen flash for capture"
          }
          title={
            torchSupported
              ? "Uses the camera's hardware torch when supported; otherwise uses screen flash"
              : "Hardware torch unavailable; screen flash is used only when enabled"
          }
        >
          <Zap size={16} fill={flashEnabled ? "currentColor" : "none"} />
          <span>
            {torchActive
              ? "TORCH ON"
              : flashEnabled
                ? "SCREEN FLASH"
                : torchSupported
                  ? "TORCH OFF"
                  : "SCREEN FLASH OFF"}
          </span>
        </button>
      </div>
    </div>
  );
}
