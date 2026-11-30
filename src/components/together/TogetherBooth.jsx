import { useEffect, useState } from "react";
import {
  Camera,
  Check,
  Copy,
  FlipHorizontal,
  LogOut,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Video,
  VideoOff,
} from "lucide-react";

export default function TogetherBooth({
  room,
  session,
  localVideoRef,
  remoteVideoRef,
  mirrored,
  cameraEnabled,
  micEnabled,
  callEnabled,
  ready,
  peerState,
  signalingStatus,
  turnConfigured,
  countdownLabel,
  screenFlash,
  pairs,
  roomError,
  mediaError,
  mediaNotice,
  onStartMedia,
  onToggleMic,
  onToggleVideo,
  onToggleCall,
  onFlipCamera,
  onToggleMirror,
  onToggleReady,
  onStartCountdown,
  onLeaveRoom,
  onCloseRoom,
  onOpenCustomize,
}) {
  const [copied, setCopied] = useState(false);
  const [remainingMin, setRemainingMin] = useState(30);

  const isHost = session?.role === "host";
  const me = isHost ? room?.host : room?.guest;
  const partner = isHost ? room?.guest : room?.host;
  const photoCount = room?.photoCount || 2;

  useEffect(() => {
    if (!room?.expiresAt) return undefined;
    const update = () => {
      const diff = Math.max(0, Math.ceil((room.expiresAt - Date.now()) / 60_000));
      setRemainingMin(diff);
    };
    update();
    const timer = window.setInterval(update, 15_000);
    return () => window.clearInterval(timer);
  }, [room?.expiresAt]);

  const completedPairsCount = pairs.filter((p) => p?.host && p?.guest).length;
  const nextShotIndex = (room?.captures || []).findIndex((c) => !c.complete);
  const activeShotIndex = room?.countdown?.shotIndex ?? (nextShotIndex >= 0 ? nextShotIndex : 0);
  const currentCaptureSlot = room?.captures?.[activeShotIndex];
  const isCounting = room?.countdown?.status === "counting";
  const isIncomplete =
    room?.countdown?.status === "incomplete" ||
    Boolean(currentCaptureSlot?.hostFailed || currentCaptureSlot?.guestFailed);

  const copyInvitationCode = async () => {
    if (!session?.invitationCode) return;
    try {
      await navigator.clipboard.writeText(session.invitationCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="together-booth" aria-labelledby="together-booth-title">
      <header className="together-booth-header">
        <div>
          <div className="section-kicker">
            PRIVATE ROOM · {isHost ? "HOST" : "GUEST"} · EXPIRES IN ~{remainingMin}M
          </div>
          <h2 id="together-booth-title" className="panel-title">
            Together Photo Booth
          </h2>
        </div>

        <div className="together-header-actions">
          {isHost && session.invitationCode && (
            <button type="button" className="secondary-button together-copy-btn" onClick={copyInvitationCode}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "CODE COPIED" : "COPY INVITATION CODE"}
            </button>
          )}
          <button
            type="button"
            className="text-button"
            onClick={() => onLeaveRoom()}
          >
            <LogOut size={14} /> LEAVE
          </button>
          {isHost && (
            <button
              type="button"
              className="text-button together-end-btn"
              onClick={() => onCloseRoom()}
            >
              END ROOM
            </button>
          )}
        </div>
      </header>

      {(roomError || mediaError) && (
        <p className="error-message together-error" role="alert">
          {roomError || mediaError}
        </p>
      )}
      {mediaNotice && (
        <p className="permission-note together-notice" role="status">
          {mediaNotice}
        </p>
      )}
      {room?.invitationSyncPending && (
        <p className="permission-note together-notice" role="status">
          Your room is active. Invitation registration is syncing and will retry automatically.
        </p>
      )}

      {isHost && session.invitationCode && (
        <div className="together-invitation-card" aria-label="Private invitation code">
          <span className="together-invitation-label">YOUR INVITATION CODE</span>
          <strong className="together-invitation-code" aria-label={session.invitationCode.match(/.{1,4}/g)?.join(" ")}>
            {session.invitationCode.match(/.{1,4}/g)?.join(" ")}
          </strong>
          <p className="together-invitation-description">Share this code with your partner to invite them to your session.</p>
          <p className="together-invitation-expiration">Valid for one use only · Expires with this room</p>
        </div>
      )}

      <div className="together-status-strip">
        <span className={"live-tag " + (room?.bothConnected ? "is-live" : "")}>
          <i />
          {!partner
            ? "WAITING FOR PARTNER TO JOIN"
            : !partner.connected
              ? "PARTNER DISCONNECTED — WAITING FOR RECONNECT"
              : room?.bothReady
                ? "BOTH PARTNERS READY"
                : "PARTNER CONNECTED"}
        </span>
        <span className="together-call-badge">
          {signalingStatus !== "connected"
            ? `SIGNALING: ${signalingStatus.toUpperCase()}`
            : callEnabled
            ? `CALL: ${peerState.toUpperCase()}${turnConfigured ? " (TURN)" : " (STUN P2P)"}`
            : "VOICE/VIDEO CALL OFF (PHOTOBOOTH ACTIVE)"}
        </span>
      </div>

      <div className="together-video-stage">
        <div className="together-video-card">
          <div className="together-video-label">
            <span>YOU · {me?.name || (isHost ? "Partner A" : "Partner B")}</span>
            <span>{ready ? "READY ✓" : "NOT READY"}</span>
          </div>
          <div className="together-video-frame">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={
                "together-video-el " +
                (mirrored ? "is-mirrored " : "") +
                (cameraEnabled ? "is-on" : "")
              }
              aria-label="Your live camera"
            />
            {!cameraEnabled && (
              <div className="together-video-placeholder">
                <Camera size={24} />
                <span>Camera is off</span>
                <button
                  type="button"
                  className="primary-button together-enable-cam-btn"
                  onClick={() => void onStartMedia()}
                >
                  ENABLE CAMERA &amp; MIC
                </button>
              </div>
            )}
            {countdownLabel && (
              <div className="together-countdown-overlay" role="status" aria-live="assertive">
                {countdownLabel}
              </div>
            )}
          </div>
        </div>

        <div className="together-video-card">
          <div className="together-video-label">
            <span>PARTNER · {partner?.name || "Waiting..."}</span>
            <span>
              {!partner
                ? "INVITE NEEDED"
                : !partner.connected
                  ? "OFFLINE"
                  : partner.ready
                    ? "READY ✓"
                    : "PREPARING"}
            </span>
          </div>
          <div className="together-video-frame">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted={!callEnabled}
              className={
                "together-video-el is-remote " +
                (partner?.connected && callEnabled && partner?.videoEnabled ? "is-on" : "")
              }
              aria-label="Partner live video"
            />
            {(!partner || !partner.connected || !callEnabled || !partner.videoEnabled) && (
              <div className="together-video-placeholder">
                <VideoOff size={24} />
                <span>
                  {!partner
                    ? "Share your invite link so your partner can join."
                    : !partner.connected
                      ? "Partner disconnected. Waiting for reconnection..."
                      : !callEnabled
                        ? "Live video call paused"
                        : "Partner camera is muted"}
                </span>
              </div>
            )}
            {countdownLabel && (
              <div className="together-countdown-overlay" aria-hidden="true">
                {countdownLabel}
              </div>
            )}
            {partner?.connected && (
              <div className="together-partner-badges">
                <span>{partner.audioEnabled ? "MIC ON" : "MUTED"}</span>
                <span>{partner.videoEnabled ? "CAM ON" : "CAM OFF"}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="together-controls-bar" role="group" aria-label="Together booth controls">
        {!cameraEnabled ? (
          <button
            type="button"
            className="secondary-button"
            onClick={() => void onStartMedia()}
          >
            <Camera size={15} /> ENABLE CAMERA
          </button>
        ) : (
          <button
            type="button"
            className="secondary-button"
            onClick={onToggleVideo}
            aria-pressed={cameraEnabled}
          >
            {cameraEnabled ? <Video size={15} /> : <VideoOff size={15} />}
            {cameraEnabled ? "CAM ON" : "CAM OFF"}
          </button>
        )}

        <button
          type="button"
          className="secondary-button"
          onClick={onToggleMic}
          disabled={!cameraEnabled}
          aria-pressed={micEnabled}
        >
          {micEnabled ? <Mic size={15} /> : <MicOff size={15} />}
          {micEnabled ? "MIC ON" : "MIC MUTED"}
        </button>

        <button
          type="button"
          className="secondary-button"
          onClick={onToggleCall}
          aria-pressed={callEnabled}
        >
          {callEnabled ? <Phone size={15} /> : <PhoneOff size={15} />}
          {callEnabled ? "CALL ACTIVE" : "CALL OFF"}
        </button>

        <button
          type="button"
          className="secondary-button"
          onClick={() => void onFlipCamera()}
          disabled={!cameraEnabled || isCounting}
        >
          <RefreshCw size={15} /> FLIP CAM
        </button>

        <button
          type="button"
          className="secondary-button"
          onClick={onToggleMirror}
          aria-pressed={mirrored}
        >
          <FlipHorizontal size={15} />
          {mirrored ? "MIRROR ON" : "MIRROR OFF"}
        </button>

        <button
          type="button"
          className={"secondary-button " + (ready ? "is-ready-active" : "")}
          onClick={() => void onToggleReady()}
          disabled={!cameraEnabled || isCounting}
          aria-pressed={ready}
        >
          <Check size={15} /> {ready ? "READY ✓" : "MARK READY"}
        </button>
      </div>

      <div className="together-session-actions">
        {isHost ? (
          <>
            {nextShotIndex >= 0 && (
              <button
                type="button"
                className="primary-button"
                disabled={!room?.bothReady || isCounting}
                onClick={() => void onStartCountdown(nextShotIndex, { retake: isIncomplete })}
              >
                {isIncomplete ? <RotateCcw size={16} /> : <Camera size={16} />}
                {isCounting
                  ? `CAPTURING MOMENT ${String(activeShotIndex + 1).padStart(2, "0")}...`
                  : isIncomplete
                    ? `RETRY MOMENT ${String(activeShotIndex + 1).padStart(2, "0")}`
                    : `CAPTURE MOMENT ${String(nextShotIndex + 1).padStart(2, "0")} OF ${String(photoCount).padStart(2, "0")}`}
              </button>
            )}
          </>
        ) : (
          <div className="together-guest-wait">
            {isCounting
              ? `Synchronized capture in progress (${countdownLabel || "..."})!`
              : room?.bothReady
                ? "Ready! Waiting for host to start the countdown."
                : "Enable your camera and press MARK READY when you are set."}
          </div>
        )}

        {completedPairsCount > 0 && (
          <button
            type="button"
            className={completedPairsCount >= photoCount ? "primary-button" : "secondary-button"}
            onClick={onOpenCustomize}
            disabled={isCounting}
          >
            <Sparkles size={15} />
            {completedPairsCount >= photoCount
              ? "CUSTOMIZE COUPLE STRIP"
              : `PREVIEW COUPLE STRIP (${completedPairsCount}/${photoCount})`}
          </button>
        )}
      </div>

      <div className="together-moments-grid" aria-label="Captured couple moments">
        {Array.from({ length: photoCount }, (_, idx) => {
          const pair = pairs[idx] || {};
          const slot = room?.captures?.[idx];
          return (
            <div key={idx} className="together-moment-card">
              <div className="together-moment-head">
                <span>MOMENT {String(idx + 1).padStart(2, "0")}</span>
                {isHost && pair.host && pair.guest && !isCounting && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void onStartCountdown(idx, { retake: true })}
                  >
                    <RotateCcw size={12} /> RETAKE
                  </button>
                )}
              </div>
              <div className="together-moment-pair">
                <div className="together-moment-thumb">
                  {pair.host?.original ? (
                    <img src={pair.host.original} alt={`Moment ${idx + 1} host`} />
                  ) : (
                    <span>{slot?.hostFailed ? "Failed" : "Host"}</span>
                  )}
                </div>
                <div className="together-moment-thumb">
                  {pair.guest?.original ? (
                    <img src={pair.guest.original} alt={`Moment ${idx + 1} guest`} />
                  ) : (
                    <span>{slot?.guestFailed ? "Failed" : "Guest"}</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div
        className={"camera-screen-flash" + (screenFlash ? " is-active" : "")}
        aria-hidden="true"
      />
    </section>
  );
}
