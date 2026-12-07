import { createHmac } from "node:crypto";
import {
  ApiError,
  assertSameOriginRequest,
  enforceUpstashRateLimit,
  handleApiError,
  readJsonBody,
  sendApiJson,
  timingSafeTokenEqual,
} from "./security.js";
import {
  DISCONNECT_TIMEOUT_MS,
  ROOM_TTL_SECONDS,
  generateOpaqueId,
  generateParticipantToken,
  generateRoomId,
  hashSecretToken,
  resolveTogetherStore,
} from "./togetherStore.js";
import {
  generateInvitationCode,
  hashInvitationCode,
  normalizeInvitationCode,
  resolveInvitationConfig,
  resolveInvitationRegistry,
} from "./invitations.js";
import {
  frames,
  normalizeFramePaper,
  DEFAULT_FRAME_PAPER,
  FRAME_PAPER_COLORS,
  FRAME_BORDER_STYLES,
} from "../lib/photobooth.js";

const ROOM_ID_RE = /^[A-Za-z0-9_-]{12,40}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{24,128}$/;
const ALLOWED_ROLES = new Set(["host", "guest"]);
const ALLOWED_SIGNAL_TYPES = new Set(["offer", "answer", "ice-candidate", "bye"]);
const MAX_SIGNAL_PAYLOAD_BYTES = 16 * 1024;
const MAX_CAPTURE_BYTES = 1_500_000;
const COUNTDOWN_LEAD_MS = 600;
const COUNTDOWN_STEP_MS = 900;
const COUNTDOWN_STEPS = 3;

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const FRAME_ID_SET = new Set(frames.map((f) => f.id));
const FRAME_PAPER_COLOR_IDS = new Set(FRAME_PAPER_COLORS.map((c) => c.id));
const FRAME_BORDER_STYLE_IDS = new Set(FRAME_BORDER_STYLES.map((s) => s.id));

function validateFrameId(frameId) {
  if (typeof frameId !== "string" || !FRAME_ID_SET.has(frameId)) {
    throw new ApiError(400, "Invalid frame identifier.", "INVALID_FRAME_ID");
  }
  return frameId;
}

function validateFramePaper(framePaper) {
  if (!framePaper || typeof framePaper !== "object") {
    return { ...DEFAULT_FRAME_PAPER };
  }
  return normalizeFramePaper(framePaper);
}

function sanitizeDisplayName(value, fallback) {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[\x00-\x1f\x7f<>]/g, "").trim().slice(0, 24);
  return cleaned || fallback;
}

function normalizePhotoCount(value) {
  const num = Number(value);
  return [1, 2, 3, 4].includes(num) ? num : 4;
}

export function validateRoomId(value) {
  if (typeof value !== "string" || !ROOM_ID_RE.test(value.trim())) {
    throw new ApiError(400, "Invalid room identifier.", "INVALID_ROOM_ID");
  }
  return value.trim();
}

function extractBearerToken(req) {
  const authHeader = req?.headers?.authorization;
  const headerStr = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof headerStr !== "string" || !headerStr.startsWith("Bearer ")) {
    throw new ApiError(401, "Missing room authorization token.", "UNAUTHORIZED");
  }
  const token = headerStr.slice(7).trim();
  if (!TOKEN_RE.test(token)) {
    throw new ApiError(401, "Invalid room authorization token.", "UNAUTHORIZED");
  }
  return token;
}

export function authenticateTogetherParticipant(room, token) {
  const tokenHash = hashSecretToken(token);
  if (room.host && timingSafeTokenEqual(room.host.tokenHash, tokenHash)) {
    return { role: "host", participant: room.host };
  }
  if (room.guest && timingSafeTokenEqual(room.guest.tokenHash, tokenHash)) {
    return { role: "guest", participant: room.guest };
  }
  throw new ApiError(403, "You are not authorized for this room.", "FORBIDDEN");
}

function isParticipantConnected(participant, now) {
  if (!participant || !participant.connected) return false;
  return now - participant.lastSeenAt <= DISCONNECT_TIMEOUT_MS;
}

function buildParticipantSummary(participant, role, now) {
  if (!participant) return null;
  return {
    id: participant.id,
    role,
    name: participant.name,
    connected: isParticipantConnected(participant, now),
    ready: Boolean(participant.ready),
    audioEnabled: Boolean(participant.audioEnabled),
    videoEnabled: Boolean(participant.videoEnabled),
    callActive: Boolean(participant.callActive),
  };
}

function buildRoomSnapshot(room, viewerRole, now = Date.now()) {
  const hostSummary = buildParticipantSummary(room.host, "host", now);
  const guestSummary = buildParticipantSummary(room.guest, "guest", now);
  const bothConnected = Boolean(hostSummary?.connected && guestSummary?.connected);
  const bothReady = Boolean(bothConnected && hostSummary?.ready && guestSummary?.ready);

  const capturesSummary = [];
  for (let i = 0; i < room.photoCount; i += 1) {
    const entry = room.captures?.[i] || {};
    capturesSummary.push({
      shotIndex: i,
      hostCaptured: Boolean(entry.host),
      guestCaptured: Boolean(entry.guest),
      hostFailed: Boolean(entry.hostFailed),
      guestFailed: Boolean(entry.guestFailed),
      complete: Boolean(entry.host && entry.guest),
    });
  }

  return {
    roomId: room.roomId,
    status: room.status,
    viewerRole,
    photoCount: room.photoCount,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
    serverTime: now,
    bothConnected,
    bothReady,
    host: hostSummary,
    guest: guestSummary,
    countdown: room.countdown || null,
    captures: capturesSummary,
    invitationSyncPending: Boolean(room.invitationSheetSyncPending),
    frameId: room.frameId,
    framePaper: room.framePaper,
    frameVersion: room.frameVersion || 1,
  };
}

function requireMutationRoom(result) {
  if (result.ok) return result.room;
  const errors = {
    NOT_FOUND: [404, "Photobooth room was not found.", "ROOM_NOT_FOUND"],
    EXPIRED: [410, "This photobooth room has expired.", "ROOM_EXPIRED"],
    CLOSED: [410, "This photobooth room has been closed.", "ROOM_CLOSED"],
    PARTNER_DISCONNECTED: [409, "Both partners must be connected to start a synchronized shot.", "PARTNER_DISCONNECTED"],
    NOT_READY: [409, "Both partners must mark ready before starting the countdown.", "NOT_READY"],
    DUPLICATE_COUNTDOWN: [409, "A countdown is already in progress.", "DUPLICATE_COUNTDOWN"],
    INVALID_SHOT_INDEX: [400, "Invalid shot index for this session.", "INVALID_SHOT_INDEX"],
    SHOT_ALREADY_CAPTURED: [409, "This moment has already been captured.", "SHOT_ALREADY_CAPTURED"],
    SESSION_MISMATCH: [409, "Capture session does not match the active room session.", "SESSION_MISMATCH"],
    DUPLICATE_CAPTURE: [409, "Duplicate capture submission for this moment.", "DUPLICATE_CAPTURE"],
    HOST_ONLY: [403, "Only the host can update frame settings.", "HOST_ONLY"],
    STALE_FRAME_VERSION: [409, "Frame settings were updated by another request. Please try again.", "STALE_FRAME_VERSION"],
  };
  const [status, message, code] = errors[result.reason] || [
    409,
    "Room state changed. Please try again.",
    "ROOM_STATE_CONFLICT",
  ];
  throw new ApiError(status, message, code);
}

export function validateAndNormalizeSignal(body) {
  const type = body?.type;
  if (typeof type !== "string" || !ALLOWED_SIGNAL_TYPES.has(type)) {
    throw new ApiError(400, "Unsupported signaling message type.", "INVALID_SIGNAL");
  }

  const payload = body?.payload;
  const serialized = JSON.stringify(payload ?? null);
  if (Buffer.byteLength(serialized, "utf8") > MAX_SIGNAL_PAYLOAD_BYTES) {
    throw new ApiError(413, "Signaling payload exceeds size limit.", "PAYLOAD_TOO_LARGE");
  }

  if (type === "offer" || type === "answer") {
    if (
      !payload ||
      typeof payload !== "object" ||
      payload.type !== type ||
      typeof payload.sdp !== "string" ||
      payload.sdp.length < 10
    ) {
      throw new ApiError(400, "Invalid SDP signaling payload.", "INVALID_SIGNAL");
    }
    return { type, payload: { type: payload.type, sdp: payload.sdp } };
  }

  if (type === "ice-candidate") {
    if (
      !payload ||
      typeof payload !== "object" ||
      typeof payload.candidate !== "string"
    ) {
      throw new ApiError(400, "Invalid ICE candidate payload.", "INVALID_SIGNAL");
    }
    return {
      type,
      payload: {
        candidate: payload.candidate,
        sdpMid: typeof payload.sdpMid === "string" ? payload.sdpMid : null,
        sdpMLineIndex: Number.isInteger(payload.sdpMLineIndex) ? payload.sdpMLineIndex : null,
      },
    };
  }

  return { type: "bye", payload: null };
}

export function validateCaptureImageDataUrl(imageDataUrl) {
  if (typeof imageDataUrl !== "string") {
    throw new ApiError(400, "Capture image payload is required.", "INVALID_IMAGE");
  }
  const match = imageDataUrl.match(/^data:(image\/jpeg|image\/png);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new ApiError(415, "Captured photo must be a valid JPEG or PNG data URL.", "UNSUPPORTED_IMAGE");
  }

  const mimeType = match[1];
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > MAX_CAPTURE_BYTES) {
    throw new ApiError(413, "Captured photo exceeds the maximum allowed size.", "IMAGE_TOO_LARGE");
  }

  if (mimeType === "image/jpeg") {
    if (buffer.length < 16 || !buffer.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) {
      throw new ApiError(400, "Image bytes do not match JPEG format.", "INVALID_IMAGE");
    }
  } else if (
    buffer.length < 24 ||
    !buffer.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC) ||
    buffer.subarray(12, 16).toString("ascii") !== "IHDR"
  ) {
    throw new ApiError(400, "Image bytes do not match PNG format.", "INVALID_IMAGE");
  }

  return { mimeType, imageDataUrl, byteLength: buffer.length };
}

function buildIceServersConfig(env = process.env) {
  const stunUrls = String(env.STUN_URLS || "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302")
    .split(",")
    .map((u) => u.trim())
    .filter((u) => /^stuns?:/.test(u));

  const iceServers = [];
  if (stunUrls.length) {
    iceServers.push({ urls: stunUrls });
  }

  const turnUrls = String(env.TURN_URLS || "")
    .split(",")
    .map((u) => u.trim())
    .filter((u) => /^turns?:/.test(u));

  if (turnUrls.length) {
    if (env.TURN_SHARED_SECRET) {
      const ttlSeconds = 600;
      const unixExpiry = Math.floor(Date.now() / 1000) + ttlSeconds;
      const username = `${unixExpiry}:thephotos`;
      const credential = createHmac("sha1", env.TURN_SHARED_SECRET)
        .update(username)
        .digest("base64");
      iceServers.push({ urls: turnUrls, username, credential });
    } else if (env.TURN_USERNAME && env.TURN_CREDENTIAL) {
      iceServers.push({
        urls: turnUrls,
        username: env.TURN_USERNAME,
        credential: env.TURN_CREDENTIAL,
      });
    }
  }

  return {
    iceServers,
    turnConfigured: iceServers.some((server) =>
      Array.isArray(server.urls)
        ? server.urls.some((u) => u.startsWith("turn"))
        : String(server.urls || "").startsWith("turn"),
    ),
  };
}

export function createTogetherHandlers({
  env = process.env,
  getStore = () => resolveTogetherStore(env),
  getInvitationRegistry = () => resolveInvitationRegistry(env),
  rateLimit = (req, opts) =>
    enforceUpstashRateLimit(req, {
      env,
      failClosed: Boolean(env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN),
      ...opts,
    }),
  nowFn = () => Date.now(),
} = {}) {
  async function loadValidRoom(store, roomId, now) {
    const room = await store.getRoom(roomId);
    if (!room) {
      throw new ApiError(404, "Photobooth room was not found.", "ROOM_NOT_FOUND");
    }
    if (room.expiresAt <= now) {
      await store.deleteRoom(roomId, room.photoCount);
      throw new ApiError(410, "This photobooth room has expired.", "ROOM_EXPIRED");
    }
    if (room.status === "closed") {
      throw new ApiError(410, "This photobooth room has been closed.", "ROOM_CLOSED");
    }
    return room;
  }

  async function enforceLimit(req, opts) {
    const result = await rateLimit(req, opts);
    if (result && result.success === false) {
      const error = new ApiError(429, "Too many requests. Please slow down.", "RATE_LIMITED");
      error.reset = result.reset;
      throw error;
    }
  }

  async function synchronizeInvitationStatus(room, store, registry) {
    if (!room?.invitationSheetSyncPending || !room.invitationHash) return;
    try {
      await registry.updateStatus(room.invitationHash, "claimed");
      const result = await store.completeInvitationSync(room.roomId);
      if (!result.ok && result.reason !== "NOT_FOUND") {
        throw new ApiError(503, "Invitation status could not be synchronized.", "INVITATION_SYNC_PENDING");
      }
    } catch (error) {
      console.error(
        "Together invitation status synchronization remains pending.",
        error?.code || "INVITATION_SYNC_PENDING",
      );
    }
  }

  function parseAction(req) {
    const queryAction = req?.query?.action;
    if (typeof queryAction === "string" && queryAction) return queryAction;
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const segments = url.pathname.split("/").filter(Boolean);
      return segments.at(-1) || "";
    } catch {
      return "";
    }
  }

  function getQueryParam(req, name) {
    if (req?.query && typeof req.query[name] === "string") {
      return req.query[name];
    }
    try {
      const url = new URL(req.url || "/", "http://localhost");
      return url.searchParams.get(name) || "";
    } catch {
      return "";
    }
  }

  async function handleCreateRoom(req, res) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    await enforceLimit(req, { prefix: "thephotos:together:create", requests: 10, window: "5 m" });
    const body = await readJsonBody(req);
    const store = getStore();
    const registry = getInvitationRegistry();
    const { hmacSecret } = resolveInvitationConfig(env);
    const now = nowFn();

    const roomId = generateRoomId();
    const invitationCode = generateInvitationCode();
    const invitationHash = hashInvitationCode(invitationCode, hmacSecret);
    const hostToken = generateParticipantToken();
    const hostId = generateOpaqueId("host");
    const photoCount = normalizePhotoCount(body.photoCount);
    const hostName = sanitizeDisplayName(body.name, "Partner A");
    const frameId = frames[0].id;
    const framePaper = validateFramePaper(undefined);

    const room = {
      roomId,
      status: "waiting",
      photoCount,
      createdAt: now,
      expiresAt: now + ROOM_TTL_SECONDS * 1000,
      host: {
        id: hostId,
        name: hostName,
        tokenHash: hashSecretToken(hostToken),
        connected: true,
        ready: false,
        audioEnabled: false,
        videoEnabled: false,
        callActive: false,
        lastSeenAt: now,
      },
      guest: null,
      countdown: null,
      captures: {},
      invitationHash,
      invitationClaimed: false,
      invitationSheetSyncPending: false,
      frameId,
      framePaper,
      frameVersion: 1,
    };

    await store.createRoom(room);
    try {
      await registry.register({
        invitationHash,
        roomId,
        createdAt: now,
        expiresAt: room.expiresAt,
      });
    } catch (error) {
      try {
        await store.deleteRoom(roomId, photoCount);
      } catch {
        console.error("Could not remove a room after invitation registration failed.");
      }
      throw error;
    }
    return sendApiJson(res, 201, {
      ok: true,
      roomId,
      invitationCode,
      participantId: hostId,
      role: "host",
      token: hostToken,
      room: buildRoomSnapshot(room, "host", now),
    });
  }

  async function handleJoinRoom(req, res) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    await enforceLimit(req, { prefix: "thephotos:together:join", requests: 20, window: "1 m" });
    const body = await readJsonBody(req);
    const invitationCode = normalizeInvitationCode(body.invitationCode);
    const { hmacSecret } = resolveInvitationConfig(env);
    const invitationHash = hashInvitationCode(invitationCode, hmacSecret);
    const registry = getInvitationRegistry();
    const invitation = await registry.findByHash(invitationHash);
    if (
      !invitation ||
      typeof invitation.invitationHash !== "string" ||
      !timingSafeTokenEqual(invitation.invitationHash, invitationHash)
    ) {
      throw new ApiError(404, "Invitation code was not found.", "INVITATION_NOT_FOUND");
    }
    const store = getStore();
    const now = nowFn();
    const invitationExpiresAt = Date.parse(invitation.expiresAt);
    if (!Number.isFinite(invitationExpiresAt) || invitationExpiresAt <= now) {
      throw new ApiError(410, "This invitation code has expired.", "INVITATION_EXPIRED");
    }
    if (invitation.status !== "active") {
      throw new ApiError(409, "This invitation code has already been used.", "INVITATION_USED");
    }
    const roomId = validateRoomId(invitation.roomId);

    const guestToken = generateParticipantToken();
    const guestId = generateOpaqueId("guest");
    const guestName = sanitizeDisplayName(body.name, "Partner B");
    const guestRecord = {
      id: guestId,
      name: guestName,
      tokenHash: hashSecretToken(guestToken),
      connected: true,
      ready: false,
      audioEnabled: false,
      videoEnabled: false,
      callActive: false,
      lastSeenAt: now,
    };

    const joinResult = await store.atomicJoinGuest(roomId, guestRecord, now, invitationHash);
    if (!joinResult.ok) {
      if (joinResult.reason === "NOT_FOUND") {
        throw new ApiError(404, "Invitation code was not found.", "INVITATION_NOT_FOUND");
      }
      if (joinResult.reason === "EXPIRED" || joinResult.reason === "CLOSED") {
        throw new ApiError(410, "This photobooth room is no longer active.", "ROOM_EXPIRED");
      }
      if (joinResult.reason === "INVALID_INVITATION") {
        throw new ApiError(403, "This invitation code is not valid for the room.", "INVALID_INVITATION_CODE");
      }
      if (joinResult.reason === "INVITATION_USED") {
        throw new ApiError(409, "This invitation code has already been used.", "INVITATION_USED");
      }
      throw new ApiError(
        409,
        "This photobooth room already has 2 participants.",
        "ROOM_FULL",
      );
    }

    const room = joinResult.room;
    await synchronizeInvitationStatus(room, store, registry);
    return sendApiJson(res, 200, {
      ok: true,
      roomId,
      participantId: guestId,
      role: "guest",
      token: guestToken,
      room: buildRoomSnapshot(room, "guest", now),
    });
  }

  async function handleGetState(req, res) {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    const roomId = validateRoomId(getQueryParam(req, "roomId"));
    const token = extractBearerToken(req);
    const store = getStore();
    const now = nowFn();

    const room = await loadValidRoom(store, roomId, now);
    const { role } = authenticateTogetherParticipant(room, token);
    const updatedRoom = requireMutationRoom(
      await store.updateParticipantState(roomId, role, {}, now),
    );
    await synchronizeInvitationStatus(updatedRoom, store, getInvitationRegistry());

    return sendApiJson(res, 200, {
      ok: true,
      room: buildRoomSnapshot(updatedRoom, role, now),
    });
  }

  async function handleHeartbeat(req, res) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    await enforceLimit(req, { prefix: "thephotos:together:hb", requests: 120, window: "1 m" });
    const body = await readJsonBody(req);
    const roomId = validateRoomId(body.roomId);
    const token = extractBearerToken(req);
    const store = getStore();
    const now = nowFn();

    const room = await loadValidRoom(store, roomId, now);
    const { role } = authenticateTogetherParticipant(room, token);
    const patch = {};
    for (const key of ["ready", "audioEnabled", "videoEnabled", "callActive"]) {
      if (typeof body[key] === "boolean") patch[key] = body[key];
    }
    // Host-only frame updates with stale version protection
    const expectedFrameVersion = room.frameVersion || 0;
    if (role === "host") {
      if (body.frameId !== undefined) {
        patch.frameId = validateFrameId(body.frameId);
      }
      if (body.framePaper !== undefined) {
        patch.framePaper = validateFramePaper(body.framePaper);
      }
    }
    const updatedRoom = requireMutationRoom(
      await store.updateParticipantState(roomId, role, patch, now, expectedFrameVersion),
    );
    await synchronizeInvitationStatus(updatedRoom, store, getInvitationRegistry());
    return sendApiJson(res, 200, {
      ok: true,
      room: buildRoomSnapshot(updatedRoom, role, now),
    });
  }

  async function handleLeave(req, res) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    const body = await readJsonBody(req);
    const roomId = validateRoomId(body.roomId);
    const token = extractBearerToken(req);
    const store = getStore();
    const now = nowFn();

    const room = await loadValidRoom(store, roomId, now);
    const { role } = authenticateTogetherParticipant(room, token);
    requireMutationRoom(await store.leaveRoom(roomId, role, now));
    return sendApiJson(res, 200, { ok: true });
  }

  async function handleCloseRoom(req, res) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    const body = await readJsonBody(req);
    const roomId = validateRoomId(body.roomId);
    const token = extractBearerToken(req);
    const store = getStore();
    const now = nowFn();

    const room = await loadValidRoom(store, roomId, now);
    const { role } = authenticateTogetherParticipant(room, token);
    if (role !== "host") {
      throw new ApiError(403, "Only the host can close the room.", "HOST_ONLY");
    }

    await store.publishSignal(roomId, {
      roomId,
      type: "room-closed",
      sentAt: now,
    });
    await store.deleteRoom(roomId, room.photoCount);
    return sendApiJson(res, 200, { ok: true });
  }

  async function handleIce(req, res) {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    const roomId = validateRoomId(getQueryParam(req, "roomId"));
    const token = extractBearerToken(req);
    const store = getStore();
    const now = nowFn();

    const room = await loadValidRoom(store, roomId, now);
    authenticateTogetherParticipant(room, token);

    return sendApiJson(res, 200, {
      ok: true,
      ...buildIceServersConfig(env),
    });
  }

  async function handleCountdown(req, res) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    await enforceLimit(req, { prefix: "thephotos:together:countdown", requests: 30, window: "1 m" });
    const body = await readJsonBody(req);
    const roomId = validateRoomId(body.roomId);
    const token = extractBearerToken(req);
    const store = getStore();
    const now = nowFn();

    const room = await loadValidRoom(store, roomId, now);
    const { role } = authenticateTogetherParticipant(room, token);
    if (role !== "host") {
      throw new ApiError(403, "Only the host can initiate the synchronized countdown.", "HOST_ONLY");
    }

    const requestedShotIndex = Number(body.shotIndex);
    if (!Number.isInteger(requestedShotIndex) || requestedShotIndex < 0 || requestedShotIndex >= room.photoCount) {
      throw new ApiError(400, "Invalid shot index for this session.", "INVALID_SHOT_INDEX");
    }

    const sessionId = generateOpaqueId("shot");
    const startsAt = now + COUNTDOWN_LEAD_MS;
    const captureAt = startsAt + COUNTDOWN_STEPS * COUNTDOWN_STEP_MS;
    const countdown = {
      sessionId,
      shotIndex: requestedShotIndex,
      status: "counting",
      issuedAt: now,
      startsAt,
      stepMs: COUNTDOWN_STEP_MS,
      steps: COUNTDOWN_STEPS,
      captureAt,
    };

    const updatedRoom = requireMutationRoom(
      await store.startCountdown(
        roomId,
        requestedShotIndex,
        countdown,
        body.retake === true,
        now,
      ),
    );
    return sendApiJson(res, 200, {
      ok: true,
      room: buildRoomSnapshot(updatedRoom, role, now),
    });
  }

  async function handleCapture(req, res) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    await enforceLimit(req, { prefix: "thephotos:together:capture", requests: 40, window: "1 m" });
    const body = await readJsonBody(req, { maxBytes: 2 * 1024 * 1024 });
    const roomId = validateRoomId(body.roomId);
    const token = extractBearerToken(req);
    const store = getStore();
    const now = nowFn();

    const room = await loadValidRoom(store, roomId, now);
    const { role } = authenticateTogetherParticipant(room, token);
    const shotIndex = Number(body.shotIndex);
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";

    if (!Number.isInteger(shotIndex) || shotIndex < 0 || shotIndex >= room.photoCount) {
      throw new ApiError(400, "Invalid shot index.", "INVALID_SHOT_INDEX");
    }
    let photo = null;
    if (body.failed !== true) {
      const validated = validateCaptureImageDataUrl(body.imageDataUrl);
      photo = {
        roomId,
        shotIndex,
        role,
        sessionId,
        mimeType: validated.mimeType,
        imageDataUrl: validated.imageDataUrl,
        capturedAt: now,
      };
    }

    const captureResult = await store.recordCapture({
      roomId,
      shotIndex,
      role,
      sessionId,
      photo,
      failed: body.failed === true,
      now,
    });
    if (!captureResult.ok) {
      if (captureResult.reason === "NOT_FOUND") {
        throw new ApiError(404, "Photobooth room was not found.", "ROOM_NOT_FOUND");
      }
      if (captureResult.reason === "EXPIRED" || captureResult.reason === "CLOSED") {
        throw new ApiError(410, "This photobooth room is no longer active.", "ROOM_EXPIRED");
      }
      if (captureResult.reason === "SESSION_MISMATCH") {
        throw new ApiError(409, "Capture session does not match the active room session.", "SESSION_MISMATCH");
      }
      throw new ApiError(409, "Duplicate capture submission for this moment.", "DUPLICATE_CAPTURE");
    }

    return sendApiJson(res, 200, {
      ok: true,
      room: buildRoomSnapshot(captureResult.room, role, now),
    });
  }

  async function handleGetPhoto(req, res) {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      throw new ApiError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
    }
    const roomId = validateRoomId(getQueryParam(req, "roomId"));
    const shotIndex = Number(getQueryParam(req, "shotIndex"));
    const role = getQueryParam(req, "role");
    const token = extractBearerToken(req);

    if (!Number.isInteger(shotIndex) || shotIndex < 0 || shotIndex >= 4) {
      throw new ApiError(400, "Invalid shot index.", "INVALID_SHOT_INDEX");
    }
    if (!ALLOWED_ROLES.has(role)) {
      throw new ApiError(400, "Invalid participant role.", "INVALID_ROLE");
    }

    const store = getStore();
    const now = nowFn();
    const room = await loadValidRoom(store, roomId, now);
    authenticateTogetherParticipant(room, token);

    const photo = await store.getPhoto(roomId, shotIndex, role);
    if (!photo) {
      throw new ApiError(404, "Photo for this moment is not available.", "PHOTO_NOT_FOUND");
    }

    return sendApiJson(res, 200, {
      ok: true,
      photo: {
        shotIndex: photo.shotIndex,
        role: photo.role,
        sessionId: photo.sessionId,
        imageDataUrl: photo.imageDataUrl,
        capturedAt: photo.capturedAt,
      },
    });
  }

  const actions = {
    rooms: handleCreateRoom,
    join: handleJoinRoom,
    state: handleGetState,
    heartbeat: handleHeartbeat,
    leave: handleLeave,
    close: handleCloseRoom,
    ice: handleIce,
    countdown: handleCountdown,
    capture: handleCapture,
    photo: handleGetPhoto,
  };

  return async function togetherHandler(req, res) {
    try {
      assertSameOriginRequest(req, env);
      const action = parseAction(req);
      const handler = actions[action];
      if (!handler) {
        throw new ApiError(404, "Unknown Together Mode endpoint.", "NOT_FOUND");
      }
      return await handler(req, res);
    } catch (error) {
      return handleApiError(res, error, "TogetherMode");
    }
  };
}
