import { useCallback, useEffect, useRef, useState } from "react";
import { captureSnapshot, createPhotoModel, frames, normalizeFramePaper } from "../lib/photobooth.js";
import {
  clearTogetherSession,
  closeTogetherRoom,
  connectTogetherSignaling,
  createRoom,
  fetchCapturedMomentPhoto,
  fetchIceServers,
  fetchRoomState,
  joinRoom,
  leaveTogetherRoom,
  loadTogetherSession,
  saveTogetherSession,
  sendHeartbeat,
  startTogetherCountdown,
  submitTogetherCapture,
} from "../lib/togetherApi.js";

export default function useTogetherRoom() {
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const pcRef = useRef(null);
  const signalConnectionRef = useRef(null);
  const pendingIceCandidatesRef = useRef([]);
  const iceConfigRef = useRef(null);
  const sessionRef = useRef(null);
  const serverOffsetRef = useRef(0);
  const submittedCapturesRef = useRef(new Set());
  const downloadedPhotosRef = useRef(new Set());
  const mountedRef = useRef(true);
  const makingOfferRef = useRef(false);
  const countdownStatusRef = useRef(null);
  const mediaRequestRef = useRef(0);

  const [session, setSession] = useState(() => loadTogetherSession());
  const [room, setRoom] = useState(null);
  const [busy, setBusy] = useState(false);
  const [roomError, setRoomError] = useState("");
  const [mediaError, setMediaError] = useState("");
  const [mediaNotice, setMediaNotice] = useState("");
  const [facingMode, setFacingMode] = useState("user");
  const [mirrored, setMirrored] = useState(true);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  const [callEnabled, setCallEnabled] = useState(true);
  const [ready, setReady] = useState(false);
  const [peerState, setPeerState] = useState("idle");
  const [signalingStatus, setSignalingStatus] = useState("closed");
  const [turnConfigured, setTurnConfigured] = useState(false);
  const [countdownLabel, setCountdownLabel] = useState(null);
  const [screenFlash, setScreenFlash] = useState(false);
  const [pairs, setPairs] = useState([]);
  const [frameId, setFrameId] = useState(frames[0].id);
  const [framePaper, setFramePaper] = useState(null);
  const [frameVersion, setFrameVersion] = useState(1);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const applyRoomFrame = useCallback((roomData) => {
    if (roomData?.frameId) setFrameId(roomData.frameId);
    if (roomData?.framePaper) setFramePaper(roomData.framePaper);
    if (typeof roomData?.frameVersion === "number") setFrameVersion(roomData.frameVersion);
  }, []);

  const stopPeerConnection = useCallback(() => {
    pendingIceCandidatesRef.current = [];
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.onnegotiationneeded = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    remoteStreamRef.current = null;
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    setPeerState("idle");
  }, []);

  const stopLocalMedia = useCallback(() => {
    mediaRequestRef.current += 1;
    const stream = localStreamRef.current;
    localStreamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    setCameraEnabled(false);
    setMicEnabled(false);
  }, []);

  const attachTracksToPeer = useCallback((pc, stream) => {
    if (!pc || !stream) return;
    const senders = pc.getSenders();
    for (const track of stream.getTracks()) {
      const existing = senders.find((s) => s.track?.kind === track.kind);
      if (existing) {
        void existing.replaceTrack(track);
      } else {
        pc.addTrack(track, stream);
      }
    }
  }, []);

  const ensurePeerConnection = useCallback(async () => {
    if (pcRef.current) return pcRef.current;
    const active = sessionRef.current;
    if (!active || typeof RTCPeerConnection === "undefined") return null;

    if (!iceConfigRef.current) {
      try {
        const ice = await fetchIceServers({ roomId: active.roomId, token: active.token });
        iceConfigRef.current = ice.iceServers || [{ urls: "stun:stun.l.google.com:19302" }];
        if (mountedRef.current) setTurnConfigured(Boolean(ice.turnConfigured));
      } catch {
        iceConfigRef.current = [{ urls: "stun:stun.l.google.com:19302" }];
      }
    }

    const pc = new RTCPeerConnection({ iceServers: iceConfigRef.current });
    const remoteStream = new MediaStream();
    remoteStreamRef.current = remoteStream;

    pc.ontrack = (event) => {
      const streamTracks = event.streams?.[0]?.getTracks() || [event.track];
      streamTracks.forEach((track) => {
        if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
          remoteStream.addTrack(track);
        }
      });
      if (remoteVideoRef.current && remoteVideoRef.current.srcObject !== remoteStream) {
        remoteVideoRef.current.srcObject = remoteStream;
        void remoteVideoRef.current.play().catch(() => {});
      }
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate || !sessionRef.current) return;
      void sendSignalMessage({
        roomId: sessionRef.current.roomId,
        token: sessionRef.current.token,
        type: "ice-candidate",
        payload: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
        },
      }).catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      if (!mountedRef.current) return;
      setPeerState(pc.connectionState || "connecting");
    };

    if (localStreamRef.current) {
      attachTracksToPeer(pc, localStreamRef.current);
    }

    pcRef.current = pc;
    return pc;
  }, [attachTracksToPeer]);

  const initiateOffer = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    const pc = await ensurePeerConnection();
    if (!pc || makingOfferRef.current || pc.signalingState !== "stable") return;

    try {
      makingOfferRef.current = true;
      const offer = await pc.createOffer();
      if (pc.signalingState !== "stable") return;
      await pc.setLocalDescription(offer);
      await sendSignalMessage({
        roomId: active.roomId,
        token: active.token,
        type: "offer",
        payload: { type: offer.type, sdp: offer.sdp },
      });
    } catch {
      // Peer negotiation will retry cleanly on next state transition
    } finally {
      makingOfferRef.current = false;
    }
  }, [ensurePeerConnection]);

  const handleIncomingSignals = useCallback(async (signals = []) => {
    if (!signals.length) return;
    const active = sessionRef.current;
    if (!active) return;
    const polite = active.role === "guest";

    for (const sig of signals) {
      if (sig.type === "bye") {
        stopPeerConnection();
        continue;
      }

      const pc = await ensurePeerConnection();
      if (!pc) continue;

      try {
        if (sig.type === "offer") {
          const offerCollision = makingOfferRef.current || pc.signalingState !== "stable";
          if (offerCollision && !polite) {
            continue;
          }
          if (offerCollision && polite) {
            await pc.setLocalDescription({ type: "rollback" }).catch(() => {});
          }
          await pc.setRemoteDescription(sig.payload);
          for (const candidate of pendingIceCandidatesRef.current.splice(0)) {
            await pc.addIceCandidate(candidate).catch(() => {});
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendSignalMessage({
            roomId: active.roomId,
            token: active.token,
            type: "answer",
            payload: { type: answer.type, sdp: answer.sdp },
          });
        } else if (sig.type === "answer") {
          if (pc.signalingState === "have-local-offer") {
            await pc.setRemoteDescription(sig.payload);
            for (const candidate of pendingIceCandidatesRef.current.splice(0)) {
              await pc.addIceCandidate(candidate).catch(() => {});
            }
          }
        } else if (sig.type === "ice-candidate" && sig.payload?.candidate) {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(sig.payload).catch(() => {});
          } else if (pendingIceCandidatesRef.current.length < 128) {
            pendingIceCandidatesRef.current.push(sig.payload);
          }
        }
      } catch {
        // Ignore transient signaling errors
      }
    }
  }, [ensurePeerConnection, stopPeerConnection]);

  const sendSignalMessage = useCallback(({ type, payload }) => {
    if (!signalConnectionRef.current) {
      return Promise.reject(new Error("Realtime signaling is reconnecting."));
    }
    return Promise.resolve(signalConnectionRef.current.send(type, payload));
  }, []);

  useEffect(() => {
    if (!session) {
      setSignalingStatus("closed");
      return undefined;
    }

    const connection = connectTogetherSignaling({
      roomId: session.roomId,
      token: session.token,
      onSignal: (signal) => void handleIncomingSignals([signal]),
      onStatus: setSignalingStatus,
      onRoomClosed: () => {
        clearTogetherSession();
        setSession(null);
        setRoom(null);
        setRoomError("This photobooth room was closed.");
        stopPeerConnection();
        stopLocalMedia();
      },
    });
    signalConnectionRef.current = connection;

    return () => {
      connection.close();
      if (signalConnectionRef.current === connection) {
        signalConnectionRef.current = null;
      }
    };
  }, [handleIncomingSignals, session, stopLocalMedia, stopPeerConnection]);

  const startLocalMedia = useCallback(async ({
    requestedFacing = facingMode,
    withAudio = true,
  } = {}) => {
    setMediaError("");
    setMediaNotice("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError("Camera access requires HTTPS or localhost in a supported browser.");
      return false;
    }

    const requestId = ++mediaRequestRef.current;
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: requestedFacing === "environment" ? { exact: "environment" } : "user",
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: withAudio,
      });
    } catch (err) {
      if (requestId !== mediaRequestRef.current) return false;
      if (withAudio && err?.name !== "NotAllowedError") {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: requestedFacing === "environment" ? { exact: "environment" } : "user",
              width: { ideal: 1280 },
              height: { ideal: 960 },
            },
            audio: false,
          });
          setMediaNotice("Microphone unavailable — continuing with camera only.");
        } catch (videoErr) {
          if (requestId !== mediaRequestRef.current) return false;
          setMediaError(
            videoErr?.name === "NotAllowedError"
              ? "Camera permission denied. Allow camera access to use Together Mode."
              : "Could not access camera. Check device connection.",
          );
          return false;
        }
      } else if (withAudio && err?.name === "NotAllowedError") {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },
            audio: false,
          });
          setMediaNotice("Microphone permission denied — continuing in silent camera mode.");
        } catch (videoErr) {
          if (requestId !== mediaRequestRef.current) return false;
          setMediaError(
            videoErr?.name === "NotAllowedError"
              ? "Camera permission denied. Allow camera and microphone access in your browser."
              : "Could not open camera.",
          );
          return false;
        }
      } else {
        setMediaError(
          err?.name === "OverconstrainedError"
            ? "Requested camera is unavailable on this device."
            : "Could not open camera.",
        );
        return false;
      }
    }

    if (!mountedRef.current || requestId !== mediaRequestRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }

    const previousStream = localStreamRef.current;
    localStreamRef.current = stream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
      void localVideoRef.current.play().catch(() => {});
    }

    const hasAudio = stream.getAudioTracks().length > 0;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = callEnabled;
    });

    setFacingMode(requestedFacing);
    setCameraEnabled(true);
    setMicEnabled(hasAudio && callEnabled);

    if (pcRef.current) {
      attachTracksToPeer(pcRef.current, stream);
      void initiateOffer();
    }
    previousStream?.getTracks().forEach((track) => track.stop());

    if (sessionRef.current) {
      void sendHeartbeat({
        roomId: sessionRef.current.roomId,
        token: sessionRef.current.token,
        videoEnabled: true,
        audioEnabled: hasAudio && callEnabled,
        callActive: callEnabled,
      }).catch(() => {});
    }
    return true;
  }, [attachTracksToPeer, callEnabled, facingMode, initiateOffer]);

  const toggleMirror = useCallback(() => {
    setMirrored((current) => !current);
  }, []);

  const toggleMic = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const audioTracks = stream.getAudioTracks();
    if (!audioTracks.length) {
      setMediaNotice("No active microphone track.");
      return;
    }
    const next = !micEnabled;
    audioTracks.forEach((t) => {
      t.enabled = next;
    });
    setMicEnabled(next);
    if (sessionRef.current) {
      void sendHeartbeat({
        roomId: sessionRef.current.roomId,
        token: sessionRef.current.token,
        audioEnabled: next,
      }).catch(() => {});
    }
  }, [micEnabled]);

  const toggleVideo = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const videoTracks = stream.getVideoTracks();
    if (!videoTracks.length) return;
    const next = !cameraEnabled;
    videoTracks.forEach((t) => {
      t.enabled = next;
    });
    setCameraEnabled(next);
    if (sessionRef.current) {
      void sendHeartbeat({
        roomId: sessionRef.current.roomId,
        token: sessionRef.current.token,
        videoEnabled: next,
      }).catch(() => {});
    }
  }, [cameraEnabled]);

  const toggleCall = useCallback(() => {
    const next = !callEnabled;
    setCallEnabled(next);
    const stream = localStreamRef.current;
    if (stream) {
      stream.getAudioTracks().forEach((t) => {
        t.enabled = next && micEnabled;
      });
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.muted = !next;
    }
    if (!next && pcRef.current) {
      stopPeerConnection();
    } else if (next && sessionRef.current?.role === "host" && room?.bothConnected) {
      void initiateOffer();
    }
    if (sessionRef.current) {
      void sendHeartbeat({
        roomId: sessionRef.current.roomId,
        token: sessionRef.current.token,
        callActive: next,
        audioEnabled: next ? micEnabled : false,
      }).catch(() => {});
    }
  }, [callEnabled, initiateOffer, micEnabled, room?.bothConnected, stopPeerConnection]);

  const flipCamera = useCallback(async () => {
    const previousFacing = facingMode;
    const nextFacing = facingMode === "user" ? "environment" : "user";
    const previousStream = localStreamRef.current;
    const switched = await startLocalMedia({
      requestedFacing: nextFacing,
      withAudio: micEnabled || callEnabled,
    });
    if (switched || !previousStream || localStreamRef.current !== previousStream) {
      return switched;
    }

    stopLocalMedia();
    const retried = await startLocalMedia({
      requestedFacing: nextFacing,
      withAudio: micEnabled || callEnabled,
    });
    if (retried) return true;

    const recovered = await startLocalMedia({
      requestedFacing: previousFacing,
      withAudio: micEnabled || callEnabled,
    });
    if (recovered) {
      setMediaError("Could not switch camera. Your previous camera is still active.");
    }
    return false;
  }, [callEnabled, facingMode, micEnabled, startLocalMedia, stopLocalMedia]);

  const toggleReady = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    const next = !ready;
    setReady(next);
    try {
      const res = await sendHeartbeat({
        roomId: active.roomId,
        token: active.token,
        ready: next,
        videoEnabled: cameraEnabled,
        audioEnabled: micEnabled,
        callActive: callEnabled,
      });
      if (mountedRef.current) {
        setRoom(res.room);
        applyRoomFrame(res.room);
      }
    } catch (err) {
      if (mountedRef.current) {
        setReady(!next);
        setRoomError(err.message);
      }
    }
  }, [applyRoomFrame, callEnabled, cameraEnabled, micEnabled, ready]);

  const handleCreateRoom = useCallback(async ({ name, photoCount }) => {
    setBusy(true);
    setRoomError("");
    try {
      const data = await createRoom({ name, photoCount });
      if (data.offsetMs !== null) serverOffsetRef.current = data.offsetMs;
      const nextSession = {
        roomId: data.roomId,
        token: data.token,
        role: data.role,
        participantId: data.participantId,
        invitationCode: data.invitationCode,
      };
      saveTogetherSession(nextSession);
      setSession(nextSession);
      setRoom(data.room);
      applyRoomFrame(data.room);
      setPairs(Array.from({ length: data.room.photoCount }, () => ({ host: null, guest: null })));
      submittedCapturesRef.current.clear();
      downloadedPhotosRef.current.clear();
      return true;
    } catch (err) {
      setRoomError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }, [applyRoomFrame]);

  const handleJoinRoom = useCallback(async ({ invitationCode, name }) => {
    setBusy(true);
    setRoomError("");
    try {
      const data = await joinRoom({ invitationCode: invitationCode.trim(), name });
      if (data.offsetMs !== null) serverOffsetRef.current = data.offsetMs;
      const nextSession = {
        roomId: data.roomId,
        token: data.token,
        role: data.role,
        participantId: data.participantId,
      };
      saveTogetherSession(nextSession);
      setSession(nextSession);
      setRoom(data.room);
      applyRoomFrame(data.room);
      setPairs(Array.from({ length: data.room.photoCount }, () => ({ host: null, guest: null })));
      submittedCapturesRef.current.clear();
      downloadedPhotosRef.current.clear();
      return true;
    } catch (err) {
      setRoomError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }, [applyRoomFrame]);

  const exitRoom = useCallback(async ({ closeForAll = false } = {}) => {
    const active = sessionRef.current;
    stopPeerConnection();
    stopLocalMedia();
    clearTogetherSession();
    iceConfigRef.current = null;
    submittedCapturesRef.current.clear();
    downloadedPhotosRef.current.clear();
    setSession(null);
    setRoom(null);
    setPairs([]);
    setReady(false);
    setCountdownLabel(null);
    setRoomError("");

    if (!active) return;
    try {
      if (closeForAll && active.role === "host") {
        await closeTogetherRoom({ roomId: active.roomId, token: active.token });
      } else {
        await leaveTogetherRoom({ roomId: active.roomId, token: active.token });
      }
    } catch {
      // Ignore cleanup network errors after leaving
    }
  }, [stopLocalMedia, stopPeerConnection]);

  const triggerCountdown = useCallback(async (shotIndex, { retake = false } = {}) => {
    const active = sessionRef.current;
    if (!active || active.role !== "host") return false;
    setRoomError("");
    try {
      const res = await startTogetherCountdown({
        roomId: active.roomId,
        token: active.token,
        shotIndex,
        retake,
      });
      if (res.offsetMs !== null) serverOffsetRef.current = res.offsetMs;
      if (retake) {
        for (const key of Array.from(downloadedPhotosRef.current)) {
          if (key.startsWith(`${shotIndex}:`)) downloadedPhotosRef.current.delete(key);
        }
        setPairs((curr) =>
          curr.map((p, idx) => (idx === shotIndex ? { host: null, guest: null } : p)),
        );
      }
      setRoom(res.room);
      applyRoomFrame(res.room);
      return true;
    } catch (err) {
      setRoomError(err.message);
      return false;
    }
  }, [applyRoomFrame]);

const updateFrame = useCallback(async (nextFrameId, nextFramePaper) => {
    const active = sessionRef.current;
    if (!active || active.role !== "host") return false;
    setRoomError("");
    let currentFrameVersion = frameVersion;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await sendHeartbeat({
          roomId: active.roomId,
          token: active.token,
          ready,
          videoEnabled: cameraEnabled,
          audioEnabled: micEnabled,
          callActive: callActive,
          frameId: nextFrameId,
          framePaper: nextFramePaper,
          frameVersion: currentFrameVersion,
        });
        if (mountedRef.current) {
          setRoom(res.room);
          applyRoomFrame(res.room);
        }
        return true;
      } catch (err) {
        if (err.code === "STALE_FRAME_VERSION" && attempt === 0) {
          if (room?.frameVersion) {
            currentFrameVersion = room.frameVersion;
            continue;
          }
        }
        if (mountedRef.current) setRoomError(err.message);
        return false;
      }
    }
    return false;
  }, [applyRoomFrame, callEnabled, cameraEnabled, frameVersion, micEnabled, ready, room?.frameVersion]);

  // Poll authoritative room state & WebRTC signals
  useEffect(() => {
    if (!session) return undefined;
    let activeFlag = true;
    let timerId = null;

    const sync = async () => {
      try {
        const res = await fetchRoomState({ roomId: session.roomId, token: session.token });
        if (!activeFlag || !mountedRef.current) return;
        if (res.offsetMs !== null) serverOffsetRef.current = res.offsetMs;
        countdownStatusRef.current = res.room?.countdown?.status ?? null;
        setRoom(res.room);
        applyRoomFrame(res.room);

        if (
          callEnabled &&
          res.room.bothConnected &&
          session.role === "host" &&
          (!pcRef.current || pcRef.current.connectionState === "new" || pcRef.current.connectionState === "failed")
        ) {
          await initiateOffer();
        }

        // Fetch any newly uploaded moment photos
        for (const slot of res.room.captures || []) {
          for (const role of ["host", "guest"]) {
            const flag = role === "host" ? slot.hostCaptured : slot.guestCaptured;
            const key = `${slot.shotIndex}:${role}`;
            if (flag && !downloadedPhotosRef.current.has(key)) {
              downloadedPhotosRef.current.add(key);
              void fetchCapturedMomentPhoto({
                roomId: session.roomId,
                token: session.token,
                shotIndex: slot.shotIndex,
                role,
              })
                .then((photoRes) => {
                  if (!mountedRef.current) return;
                  const model = createPhotoModel(
                    photoRes.photo.imageDataUrl,
                    `together-${slot.shotIndex}-${role}`,
                  );
                  setPairs((current) => {
                    const next = current.length
                      ? current.slice()
                      : Array.from({ length: res.room.photoCount }, () => ({ host: null, guest: null }));
                    next[slot.shotIndex] = {
                      ...(next[slot.shotIndex] || { host: null, guest: null }),
                      [role]: model,
                    };
                    return next;
                  });
                })
                .catch(() => {
                  downloadedPhotosRef.current.delete(key);
                });
            }
          }
        }
      } catch (err) {
        if (!activeFlag || !mountedRef.current) return;
        if (err.status === 404 || err.status === 410 || err.status === 401 || err.status === 403) {
          clearTogetherSession();
          setSession(null);
          setRoom(null);
          setRoomError(err.message);
          stopPeerConnection();
          stopLocalMedia();
          return;
        }
      }

      if (activeFlag) {
        const delay = countdownStatusRef.current === "counting" ? 300 : 900;
        timerId = window.setTimeout(sync, delay);
      }
    };

    void sync();
    return () => {
      activeFlag = false;
      if (timerId) window.clearTimeout(timerId);
    };
  }, [
    applyRoomFrame,
    callEnabled,
    initiateOffer,
    session,
    stopLocalMedia,
    stopPeerConnection,
  ]);

  // Server-synchronized countdown & simultaneous capture runner
  useEffect(() => {
    const countdown = room?.countdown;
    const active = session;
    if (!active || !countdown || countdown.status !== "counting") {
      setCountdownLabel(null);
      setScreenFlash(false);
      return undefined;
    }

    const captureKey = `${countdown.sessionId}:${active.role}`;
    const timer = window.setInterval(() => {
      const serverNow = Date.now() + serverOffsetRef.current;
      if (serverNow < countdown.startsAt) {
        setCountdownLabel("READY");
        return;
      }

      const elapsed = serverNow - countdown.startsAt;
      const stepIndex = Math.floor(elapsed / countdown.stepMs);
      if (stepIndex < countdown.steps) {
        setCountdownLabel(String(countdown.steps - stepIndex));
        return;
      }

      setCountdownLabel("SMILE");
      if (submittedCapturesRef.current.has(captureKey)) return;
      submittedCapturesRef.current.add(captureKey);

      setScreenFlash(true);
      window.setTimeout(() => {
        if (mountedRef.current) setScreenFlash(false);
      }, 150);

      try {
        const video = localVideoRef.current;
        const imageDataUrl = captureSnapshot(video, {
          mirrored,
        });
        if (!imageDataUrl) {
          void submitTogetherCapture({
            roomId: active.roomId,
            token: active.token,
            sessionId: countdown.sessionId,
            shotIndex: countdown.shotIndex,
            failed: true,
          }).catch(() => {});
          return;
        }

        const localModel = createPhotoModel(
          imageDataUrl,
          `together-${countdown.shotIndex}-${active.role}`,
        );
        downloadedPhotosRef.current.add(`${countdown.shotIndex}:${active.role}`);
        setPairs((current) => {
          const next = current.length
            ? current.slice()
            : Array.from({ length: room.photoCount }, () => ({ host: null, guest: null }));
          next[countdown.shotIndex] = {
            ...(next[countdown.shotIndex] || { host: null, guest: null }),
            [active.role]: localModel,
          };
          return next;
        });

        void submitTogetherCapture({
          roomId: active.roomId,
          token: active.token,
          sessionId: countdown.sessionId,
          shotIndex: countdown.shotIndex,
          imageDataUrl,
        }).catch((err) => {
          if (mountedRef.current) setRoomError(err.message);
        });
      } catch {
        void submitTogetherCapture({
          roomId: active.roomId,
          token: active.token,
          sessionId: countdown.sessionId,
          shotIndex: countdown.shotIndex,
          failed: true,
        }).catch(() => {});
      }
    }, 45);

    return () => window.clearInterval(timer);
  }, [mirrored, room?.countdown, room?.photoCount, session]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPeerConnection();
      stopLocalMedia();
    };
  }, [stopLocalMedia, stopPeerConnection]);

  return {
    localVideoRef,
    remoteVideoRef,
    session,
    room,
    busy,
    roomError,
    mediaError,
    mediaNotice,
    facingMode,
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
    createRoom: handleCreateRoom,
    joinRoom: handleJoinRoom,
    exitRoom,
    startLocalMedia,
    stopLocalMedia,
    toggleMic,
    toggleVideo,
    toggleCall,
    flipCamera,
    toggleMirror,
    toggleReady,
    triggerCountdown,
    updateFrame,
    clearError: () => setRoomError(""),
  };
}
