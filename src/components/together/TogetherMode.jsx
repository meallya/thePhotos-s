import { useState } from "react";
import useTogetherRoom from "../../hooks/useTogetherRoom.js";
import TogetherBooth from "./TogetherBooth.jsx";
import TogetherCustomization from "./TogetherCustomization.jsx";
import TogetherLobby from "./TogetherLobby.jsx";

export default function TogetherMode() {
  const [subpage, setSubpage] = useState("booth");
  const {
    localVideoRef,
    remoteVideoRef,
    session,
    room,
    busy,
    roomError,
    mediaError,
    mediaNotice,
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
    setPairs,
    frameId,
    framePaper,
    createRoom,
    joinRoom,
    exitRoom,
    startLocalMedia,
    toggleMic,
    toggleVideo,
    toggleCall,
    flipCamera,
    toggleMirror,
    toggleReady,
    triggerCountdown,
    updateFrame,
  } = useTogetherRoom();

  if (!session || !room) {
    return (
      <TogetherLobby
        busy={busy}
        error={roomError}
        onCreateRoom={async (payload) => {
          const ok = await createRoom(payload);
          if (ok) setSubpage("booth");
        }}
        onJoinRoom={async (payload) => {
          const ok = await joinRoom(payload);
          if (ok) setSubpage("booth");
        }}
      />
    );
  }

  if (subpage === "customize") {
    return (
      <TogetherCustomization
        room={room}
        pairs={pairs}
        onPairsChange={setPairs}
        onBackToBooth={() => setSubpage("booth")}
        frameId={frameId}
        framePaper={framePaper}
        updateFrame={updateFrame}
        isHost={session?.role === "host"}
      />
    );
  }

  return (
    <TogetherBooth
      room={room}
      session={session}
      localVideoRef={localVideoRef}
      remoteVideoRef={remoteVideoRef}
      mirrored={mirrored}
      cameraEnabled={cameraEnabled}
      micEnabled={micEnabled}
      callEnabled={callEnabled}
      ready={ready}
      peerState={peerState}
      signalingStatus={signalingStatus}
      turnConfigured={turnConfigured}
      countdownLabel={countdownLabel}
      screenFlash={screenFlash}
      pairs={pairs}
      roomError={roomError}
      mediaError={mediaError}
      mediaNotice={mediaNotice}
      onStartMedia={() => startLocalMedia()}
      onToggleMic={toggleMic}
      onToggleVideo={toggleVideo}
      onToggleCall={toggleCall}
      onFlipCamera={flipCamera}
      onToggleMirror={toggleMirror}
      onToggleReady={toggleReady}
      onStartCountdown={triggerCountdown}
      onLeaveRoom={() => exitRoom({ closeForAll: false })}
      onCloseRoom={() => exitRoom({ closeForAll: true })}
      onOpenCustomize={() => setSubpage("customize")}
      frameId={frameId}
      framePaper={framePaper}
    />
  );
}
