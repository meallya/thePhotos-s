import {
  ApiError,
  assertSameOriginWebSocket,
  enforceUpstashRateLimit,
} from "./security.js";
import {
  authenticateTogetherParticipant,
  validateAndNormalizeSignal,
  validateRoomId,
} from "./togetherHandlers.js";
import { generateOpaqueId, resolveTogetherStore } from "./togetherStore.js";

const TOKEN_RE = /^[A-Za-z0-9_-]{24,128}$/;
const MAX_SIGNALING_MESSAGE_BYTES = 16 * 1024;
const AUTH_TIMEOUT_MS = 5_000;

function parseMessage(data) {
  const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
  if (Buffer.byteLength(text, "utf8") > MAX_SIGNALING_MESSAGE_BYTES) {
    throw new ApiError(413, "Signaling message is too large.", "PAYLOAD_TOO_LARGE");
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected an object");
    }
    return parsed;
  } catch {
    throw new ApiError(400, "Invalid signaling message.", "INVALID_SIGNAL");
  }
}

function sendJson(socket, payload) {
  if (socket.readyState === 1) socket.send(JSON.stringify(payload));
}

function sendSocketError(socket, error) {
  sendJson(socket, {
    type: "error",
    code: error instanceof ApiError ? error.code : "SIGNALING_UNAVAILABLE",
    error: error instanceof ApiError
      ? error.message
      : "Realtime signaling is temporarily unavailable. Please reconnect.",
  });
}

function waitForSubscription(subscriber) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("Redis signaling subscription timed out."));
    }, AUTH_TIMEOUT_MS);
    const cleanup = () => {
      clearTimeout(timer);
    };
    const onSubscribe = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    subscriber.on("subscribe", onSubscribe);
    subscriber.on("error", onError);
  });
}

export function createTogetherSignalingGateway(
  webSocketServer,
  {
    env = process.env,
    getStore = () => resolveTogetherStore(env),
    rateLimit = (req, options) =>
      enforceUpstashRateLimit(req, { env, failClosed: true, ...options }),
    nowFn = () => Date.now(),
  } = {},
) {
  webSocketServer.on("connection", (socket, req) => {
    let participantSession = null;
    let subscriber = null;
    let authenticating = false;
    let authenticated = false;
    let closed = false;
    const queuedSignals = [];
    const authTimer = setTimeout(() => {
      socket.close(1008, "Authentication required.");
    }, AUTH_TIMEOUT_MS);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearTimeout(authTimer);
      if (subscriber) {
        subscriber.removeAllListeners();
        void subscriber.unsubscribe().catch(() => {});
        subscriber = null;
      }
    };

    const forwardSignal = (message) => {
      if (!participantSession || !message || message.roomId !== participantSession.roomId) {
        return;
      }
      if (message.type === "room-closed") {
        sendJson(socket, { type: "room-closed" });
        socket.close(1000, "Room closed.");
        return;
      }
      if (message.targetRole !== participantSession.role) return;

      const payload = {
        id: message.id,
        from: message.from,
        type: message.type,
        payload: message.payload,
        sentAt: message.sentAt,
      };
      if (!authenticated) {
        if (queuedSignals.length < 64) queuedSignals.push(payload);
        return;
      }
      sendJson(socket, { type: "signal", signal: payload });
    };

    const authenticateSocket = async (message) => {
      if (authenticating || participantSession) {
        throw new ApiError(400, "WebSocket is already authenticated.", "ALREADY_AUTHENTICATED");
      }
      authenticating = true;

      const roomId = validateRoomId(message.roomId);
      if (typeof message.token !== "string" || !TOKEN_RE.test(message.token)) {
        throw new ApiError(401, "Invalid room authorization token.", "UNAUTHORIZED");
      }

      await rateLimit(req, {
        prefix: "thephotos:together:ws-connect",
        requests: 15,
        window: "1 m",
      });

      const store = getStore();
      const now = nowFn();
      const room = await store.getRoom(roomId);
      if (!room || room.expiresAt <= now || room.status === "closed") {
        throw new ApiError(410, "This photobooth room is no longer active.", "ROOM_EXPIRED");
      }
      const { role } = authenticateTogetherParticipant(room, message.token);
      participantSession = { roomId, role, token: message.token };

      subscriber = store.subscribeSignals(roomId);
      subscriber.on("message", (event) => {
        try {
          const value = typeof event?.message === "string"
            ? JSON.parse(event.message)
            : event?.message;
          forwardSignal(value);
        } catch {
          sendSocketError(
            socket,
            new ApiError(503, "A signaling event could not be processed.", "INVALID_SIGNAL"),
          );
        }
      });
      subscriber.on("error", () => {
        sendSocketError(
          socket,
          new ApiError(
            503,
            "Realtime signaling is temporarily unavailable. Reconnecting may help.",
            "SIGNALING_UNAVAILABLE",
          ),
        );
        socket.close(1011, "Signaling unavailable.");
      });

      await waitForSubscription(subscriber);
      clearTimeout(authTimer);
      sendJson(socket, { type: "authenticated", role });
      authenticated = true;
      queuedSignals.splice(0).forEach((signal) =>
        sendJson(socket, { type: "signal", signal }),
      );
    };

    try {
      assertSameOriginWebSocket(req, env);
    } catch (error) {
      sendSocketError(socket, error);
      socket.close(1008, "Origin not allowed.");
      cleanup();
      return;
    }

    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        socket.close(1003, "Text messages only.");
        return;
      }

      void (async () => {
        const message = parseMessage(data);
        if (!participantSession) {
          if (message.type !== "auth") {
            throw new ApiError(401, "Authenticate before sending signals.", "UNAUTHORIZED");
          }
          await authenticateSocket(message);
          return;
        }
        if (!authenticated || message.type !== "signal") {
          throw new ApiError(400, "Unsupported signaling message.", "INVALID_SIGNAL");
        }

        await rateLimit(req, {
          prefix: "thephotos:together:ws-message",
          requests: 180,
          window: "1 m",
          keySuffix: participantSession.roomId,
        });

        const signal = validateAndNormalizeSignal(message.signal);
        const store = getStore();
        const now = nowFn();
        const room = await store.getRoom(participantSession.roomId);
        if (!room || room.expiresAt <= now || room.status === "closed") {
          throw new ApiError(410, "This photobooth room is no longer active.", "ROOM_EXPIRED");
        }
        authenticateTogetherParticipant(room, participantSession.token);

        const targetRole = participantSession.role === "host" ? "guest" : "host";
        if (!room[targetRole]) {
          throw new ApiError(409, "Partner has not joined this room yet.", "PARTNER_ABSENT");
        }

        await store.publishSignal(participantSession.roomId, {
          roomId: participantSession.roomId,
          id: generateOpaqueId("sig"),
          from: participantSession.role,
          targetRole,
          type: signal.type,
          payload: signal.payload,
          sentAt: now,
        });
      })().catch((error) => {
        sendSocketError(socket, error);
        if (
          !participantSession ||
          (error instanceof ApiError && [401, 403, 410].includes(error.status))
        ) {
          socket.close(1008, "Room authorization failed.");
        }
      });
    });

    socket.on("close", cleanup);
    socket.on("error", cleanup);
  });
}
