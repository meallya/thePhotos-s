const TOGETHER_SESSION_KEY = "thephotos:together-session:v1";

export function saveTogetherSession(session) {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return;
    if (!session) {
      window.sessionStorage.removeItem(TOGETHER_SESSION_KEY);
      return;
    }
    window.sessionStorage.setItem(TOGETHER_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage unavailability
  }
}

export function loadTogetherSession() {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(TOGETHER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.roomId || !parsed?.token || !parsed?.role) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearTogetherSession() {
  saveTogetherSession(null);
}

async function apiRequest(path, { method = "GET", token = "", body = undefined } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const t0 = Date.now();
  const response = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  const t1 = Date.now();

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok || !data?.ok) {
    const err = new Error(data?.error || `Request failed (${response.status}).`);
    err.status = response.status;
    err.code = data?.code || "API_ERROR";
    throw err;
  }

  const serverTime = data?.room?.serverTime;
  const rtt = Math.max(0, t1 - t0);
  const offsetMs = typeof serverTime === "number" ? serverTime + rtt / 2 - t1 : null;
  return { ...data, offsetMs };
}

export function createRoom({ name, photoCount }) {
  return apiRequest("/api/together/rooms", {
    method: "POST",
    body: { name, photoCount },
  });
}

export function joinRoom({ invitationCode, name }) {
  return apiRequest("/api/together/join", {
    method: "POST",
    body: { invitationCode, name },
  });
}

export function fetchRoomState({ roomId, token }) {
  return apiRequest(`/api/together/state?roomId=${encodeURIComponent(roomId)}`, {
    method: "GET",
    token,
  });
}

export function sendHeartbeat({ roomId, token, ready, audioEnabled, videoEnabled, callActive, frameId, framePaper, frameVersion }) {
  return apiRequest("/api/together/heartbeat", {
    method: "POST",
    token,
    body: { roomId, ready, audioEnabled, videoEnabled, callActive, frameId, framePaper, frameVersion },
  });
}

export function leaveTogetherRoom({ roomId, token }) {
  return apiRequest("/api/together/leave", {
    method: "POST",
    token,
    body: { roomId },
  });
}

export function closeTogetherRoom({ roomId, token }) {
  return apiRequest("/api/together/close", {
    method: "POST",
    token,
    body: { roomId },
  });
}

export function connectTogetherSignaling({
  roomId,
  token,
  onSignal,
  onStatus,
  onRoomClosed,
}) {
  let socket = null;
  let reconnectTimer = null;
  let reconnectDelay = 500;
  let closed = false;
  let authenticated = false;
  const pendingMessages = [];

  const setStatus = (status) => onStatus?.(status);
  const sendPending = () => {
    while (authenticated && pendingMessages.length && socket?.readyState === 1) {
      socket.send(JSON.stringify({ type: "signal", signal: pendingMessages.shift() }));
    }
  };

  const connect = () => {
    if (closed) return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${protocol}//${window.location.host}/api/together/socket`);
    authenticated = false;
    setStatus("connecting");

    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ type: "auth", roomId, token }));
    });

    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        setStatus("reconnecting");
        socket.close();
        return;
      }

      if (message.type === "authenticated") {
        authenticated = true;
        reconnectDelay = 500;
        setStatus("connected");
        sendPending();
      } else if (message.type === "signal") {
        onSignal?.(message.signal);
      } else if (message.type === "room-closed") {
        onRoomClosed?.();
        close();
      } else if (message.type === "error") {
        if (authenticated) {
          setStatus("connected");
        } else {
          setStatus("reconnecting");
          socket.close();
        }
      }
    });

    socket.addEventListener("close", () => {
      authenticated = false;
      if (closed) return;
      setStatus("reconnecting");
      const delay = reconnectDelay + Math.random() * Math.min(reconnectDelay, 500);
      reconnectTimer = window.setTimeout(connect, delay);
      reconnectDelay = Math.min(reconnectDelay * 2, 10_000);
    });

    socket.addEventListener("error", () => {
      setStatus("reconnecting");
      socket.close();
    });
  };

  connect();

  return {
    send(type, payload) {
      if (closed) return false;
      const message = { type, payload };
      if (authenticated && socket?.readyState === 1) {
        socket.send(JSON.stringify({ type: "signal", signal: message }));
        return true;
      }
      if (pendingMessages.length >= 64) {
        pendingMessages.shift();
      }
      pendingMessages.push(message);
      return true;
    },
    close() {
      if (closed) return;
      closed = true;
      authenticated = false;
      pendingMessages.length = 0;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      socket?.close(1000, "Room session ended.");
      setStatus("closed");
    },
  };
}

export function fetchIceServers({ roomId, token }) {
  return apiRequest(`/api/together/ice?roomId=${encodeURIComponent(roomId)}`, {
    method: "GET",
    token,
  });
}

export function startTogetherCountdown({ roomId, token, shotIndex, retake = false }) {
  return apiRequest("/api/together/countdown", {
    method: "POST",
    token,
    body: { roomId, shotIndex, retake },
  });
}

export function submitTogetherCapture({ roomId, token, sessionId, shotIndex, imageDataUrl, failed = false }) {
  return apiRequest("/api/together/capture", {
    method: "POST",
    token,
    body: failed
      ? { roomId, sessionId, shotIndex, failed: true }
      : { roomId, sessionId, shotIndex, imageDataUrl },
  });
}

export function fetchCapturedMomentPhoto({ roomId, token, shotIndex, role }) {
  return apiRequest(
    `/api/together/photo?roomId=${encodeURIComponent(roomId)}&shotIndex=${shotIndex}&role=${encodeURIComponent(role)}`,
    { method: "GET", token },
  );
}
