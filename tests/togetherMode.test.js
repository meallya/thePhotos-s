import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createTogetherHandlers, validateCaptureImageDataUrl } from "../src/server/togetherHandlers.js";
import {
  generateParticipantToken,
  generateRoomId,
  hashSecretToken,
  MemoryTogetherStore,
  UpstashTogetherStore,
  resolveTogetherStore,
  resolveUpstashRedisConfig,
} from "../src/server/togetherStore.js";
import { MemoryInvitationRegistry, resolveInvitationConfig } from "../src/server/invitations.js";
import { createTogetherSignalingGateway } from "../src/server/togetherSignaling.js";
import { calculateCoupleStripLayout, renderCouplePhotoStrip } from "../src/lib/coupleStrip.js";
import { createPhotoModel, DEFAULT_STRIP_CONFIG, frames } from "../src/lib/photobooth.js";

function createMockRes() {
  return {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function makeFakeJpegDataUrl() {
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 0xaa)]);
  return `data:image/jpeg;base64,${bytes.toString("base64")}`;
}

test("Together Mode fails closed with 503 when Redis storage is unconfigured", () => {
  assert.throws(
    () => resolveTogetherStore({}),
    (err) => err.status === 503 && err.code === "STORAGE_UNCONFIGURED",
  );
});

test("Upstash Redis configuration requires a paired HTTPS endpoint and server token", () => {
  assert.deepEqual(
    resolveUpstashRedisConfig({
      UPSTASH_REDIS_REST_URL: "https://example.upstash.io/",
      UPSTASH_REDIS_REST_TOKEN: "server-only-token",
    }),
    {
      url: "https://example.upstash.io",
      token: "server-only-token",
    },
  );
  for (const env of [
    { UPSTASH_REDIS_REST_URL: "https://example.upstash.io" },
    { UPSTASH_REDIS_REST_URL: "http://example.upstash.io", UPSTASH_REDIS_REST_TOKEN: "token" },
    { UPSTASH_REDIS_REST_URL: "https://user:pass@example.upstash.io", UPSTASH_REDIS_REST_TOKEN: "token" },
  ]) {
    assert.throws(
      () => resolveUpstashRedisConfig(env),
      (error) => error.status === 503 && error.code !== "STORAGE_UNAVAILABLE",
    );
  }
});

test("resolveInvitationConfig fails with 503 when GOOGLE_SERVICE_ACCOUNT_EMAIL is missing", () => {
  assert.throws(
    () => resolveInvitationConfig({}),
    (err) => err.status === 503 && err.code === "INVITATION_CONFIGURATION_UNAVAILABLE",
  );
});

test("resolveInvitationConfig fails with 503 when GOOGLE_SERVICE_ACCOUNT_EMAIL is invalid format", () => {
  assert.throws(
    () => resolveInvitationConfig({ GOOGLE_SERVICE_ACCOUNT_EMAIL: "not-an-email" }),
    (err) => err.status === 503 && err.code === "INVITATION_CONFIGURATION_UNAVAILABLE",
  );
});

test("resolveInvitationConfig fails with 503 when GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY is missing", () => {
  const env = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test@test.com",
    GOOGLE_SHEETS_SPREADSHEET_ID: "test-id",
    TOGETHER_INVITATION_HMAC_SECRET: "a".repeat(32),
  };
  assert.throws(
    () => resolveInvitationConfig(env),
    (err) => err.status === 503 && err.code === "INVITATION_CONFIGURATION_UNAVAILABLE",
  );
});

test("resolveInvitationConfig fails with 503 when GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY is invalid format", () => {
  const env = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test@test.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "not-a-private-key",
    GOOGLE_SHEETS_SPREADSHEET_ID: "test-id",
    TOGETHER_INVITATION_HMAC_SECRET: "a".repeat(32),
  };
  assert.throws(
    () => resolveInvitationConfig(env),
    (err) => err.status === 503 && err.code === "INVITATION_CONFIGURATION_UNAVAILABLE",
  );
});

test("resolveInvitationConfig accepts private key with literal \\n escape sequences", () => {
  const env = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test@test.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nTEST\\n-----END PRIVATE KEY-----",
    GOOGLE_SHEETS_SPREADSHEET_ID: "test-id",
    TOGETHER_INVITATION_HMAC_SECRET: "a".repeat(32),
  };
  const config = resolveInvitationConfig(env);
  assert.ok(config.privateKey.includes("PRIVATE KEY"));
  assert.ok(config.privateKey.includes("\n"));
});

test("resolveInvitationConfig fails with 503 when GOOGLE_SHEETS_SPREADSHEET_ID is missing", () => {
  const env = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test@test.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nTEST\\n-----END PRIVATE KEY-----",
    TOGETHER_INVITATION_HMAC_SECRET: "a".repeat(32),
  };
  assert.throws(
    () => resolveInvitationConfig(env),
    (err) => err.status === 503 && err.code === "INVITATION_CONFIGURATION_UNAVAILABLE",
  );
});

test("resolveInvitationConfig fails with 503 when TOGETHER_INVITATION_HMAC_SECRET is too short", () => {
  const env = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test@test.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nTEST\\n-----END PRIVATE KEY-----",
    GOOGLE_SHEETS_SPREADSHEET_ID: "test-id",
    TOGETHER_INVITATION_HMAC_SECRET: "short",
  };
  assert.throws(
    () => resolveInvitationConfig(env),
    (err) => err.status === 503 && err.code === "INVITATION_CONFIGURATION_UNAVAILABLE",
  );
});

test("resolveInvitationConfig succeeds with all valid configuration", () => {
  const env = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "service@project.iam.gserviceaccount.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDTEST\\n-----END PRIVATE KEY-----",
    GOOGLE_SHEETS_SPREADSHEET_ID: "1ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    TOGETHER_INVITATION_HMAC_SECRET: "a".repeat(32),
  };
  const config = resolveInvitationConfig(env);
  assert.equal(config.serviceEmail, "service@project.iam.gserviceaccount.com");
  assert.ok(config.privateKey.includes("PRIVATE KEY"));
  assert.ok(config.privateKey.includes("\n"));
  assert.equal(config.spreadsheetId, "1ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  assert.equal(config.hmacSecret, "a".repeat(32));
});

test("resolveInvitationConfig trims whitespace from configuration values", () => {
  const env = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "  test@test.com  ",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "  -----BEGIN PRIVATE KEY-----\\nTEST\\n-----END PRIVATE KEY-----  ",
    GOOGLE_SHEETS_SPREADSHEET_ID: "  test-id  ",
    TOGETHER_INVITATION_HMAC_SECRET: "  " + "a".repeat(32) + "  ",
  };
  const config = resolveInvitationConfig(env);
  assert.equal(config.serviceEmail, "test@test.com");
  assert.equal(config.spreadsheetId, "test-id");
  assert.equal(config.hmacSecret, "a".repeat(32));
});

test("Together Mode enforces unpredictable IDs, max 2 participants, atomic join, and host-only permissions", async () => {
  let currentNow = 1_700_000_000_000;
  const store = new MemoryTogetherStore(() => currentNow);
  const invitationRegistry = new MemoryInvitationRegistry();
  const testEnv = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test@test.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----",
    GOOGLE_SHEETS_SPREADSHEET_ID: "test-spreadsheet-id",
    TOGETHER_INVITATION_HMAC_SECRET: "test-secret-key-that-is-at-least-32-chars-long",
  };
  const handler = createTogetherHandlers({
    env: testEnv,
    getStore: () => store,
    getInvitationRegistry: () => invitationRegistry,
    rateLimit: async () => ({ success: true }),
    nowFn: () => currentNow,
  });

  // 1. Host creates room (even if client tries passing role: 'admin', server assigns host)
  const createRes = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/rooms",
    headers: { "content-type": "application/json" },
    body: { name: "Alice", photoCount: 2, role: "admin" },
  }, createRes);
  assert.equal(createRes.statusCode, 201);
  assert.equal(createRes.body.role, "host");
  assert.ok(createRes.body.roomId.length >= 16);
  assert.ok(createRes.body.token.length >= 32);
  const { roomId, token: hostToken, invitationCode } = createRes.body;

  // Verify raw token is NOT stored in room record
  const rawRoom = await store.getRoom(roomId);
  assert.notEqual(rawRoom.host.tokenHash, hostToken);

  // 2. Concurrent join race: only ONE guest can enter, second gets 409 ROOM_FULL
  const joinRes1 = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/join",
    headers: { "content-type": "application/json" },
    body: { invitationCode, name: "Bob" },
  }, joinRes1);
  assert.equal(joinRes1.statusCode, 200);
  const guestToken = joinRes1.body.token;
  assert.equal(joinRes1.body.role, "guest");

  const joinRes2 = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/join",
    headers: { "content-type": "application/json" },
    body: { invitationCode, name: "Eve" },
  }, joinRes2);
  assert.equal(joinRes2.statusCode, 409);
  assert.equal((await store.getRoom(roomId)).status, "active");

  // 3. Unauthorized caller cannot inspect room state or photos
  const unauthState = createMockRes();
  await handler({
    method: "GET",
    url: `/api/together/state?roomId=${roomId}`,
    headers: {},
  }, unauthState);
  assert.equal(unauthState.statusCode, 401);

  const forgedState = createMockRes();
  await handler({
    method: "GET",
    url: `/api/together/state?roomId=${roomId}`,
    headers: { authorization: `Bearer ${"x".repeat(32)}` },
  }, forgedState);
  assert.equal(forgedState.statusCode, 403);

  // 4. Guest cannot trigger countdown or close room (host-only)
  const guestCountdown = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/countdown",
    headers: { "content-type": "application/json", authorization: `Bearer ${guestToken}` },
    body: { roomId, shotIndex: 0 },
  }, guestCountdown);
  assert.equal(guestCountdown.statusCode, 403);

  const guestClose = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/close",
    headers: { "content-type": "application/json", authorization: `Bearer ${guestToken}` },
    body: { roomId },
  }, guestClose);
  assert.equal(guestClose.statusCode, 403);

  // 5. Host cannot start countdown until both are ready
  const notReadyRes = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/countdown",
    headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` },
    body: { roomId, shotIndex: 0 },
  }, notReadyRes);
  assert.equal(notReadyRes.statusCode, 409);
  assert.equal(notReadyRes.body.code, "NOT_READY");

  // Both mark ready + toggle independent media states
  await Promise.all([[hostToken, true, true], [guestToken, false, true]].map(async ([tok, audio, video]) => {
    const hb = createMockRes();
    await handler({
      method: "POST",
      url: "/api/together/heartbeat",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: { roomId, ready: true, audioEnabled: audio, videoEnabled: video, callActive: true },
    }, hb);
    assert.equal(hb.statusCode, 200);
  }));
  const readyState = await store.getRoom(roomId);
  assert.equal(readyState.host.ready, true);
  assert.equal(readyState.guest.ready, true);

  // 6. Host starts countdown, duplicate countdown is blocked
  const startRes = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/countdown",
    headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` },
    body: { roomId, shotIndex: 0 },
  }, startRes);
  assert.equal(startRes.statusCode, 200);
  const sessionId = startRes.body.room.countdown.sessionId;
  assert.equal(startRes.body.room.countdown.status, "counting");

  const dupCountdown = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/countdown",
    headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` },
    body: { roomId, shotIndex: 0 },
  }, dupCountdown);
  assert.equal(dupCountdown.statusCode, 409);
  assert.equal(dupCountdown.body.code, "DUPLICATE_COUNTDOWN");

  // WebRTC signaling is not exposed as an HTTP/polling endpoint.
  const guestPoll = createMockRes();
  await handler({
    method: "GET",
    url: `/api/together/state?roomId=${roomId}`,
    headers: { authorization: `Bearer ${guestToken}` },
  }, guestPoll);
  assert.equal(guestPoll.statusCode, 200);
  assert.equal(Object.hasOwn(guestPoll.body, "signals"), false);
  const removedSignalEndpoint = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/signal",
    headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` },
    body: { roomId, type: "offer", payload: { type: "offer", sdp: "not-used" } },
  }, removedSignalEndpoint);
  assert.equal(removedSignalEndpoint.statusCode, 404);

  // 8. Dual capture upload validation & duplicate prevention
  const fakeJpeg = makeFakeJpegDataUrl();
  const hostCap = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/capture",
    headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` },
    body: { roomId, sessionId, shotIndex: 0, imageDataUrl: fakeJpeg },
  }, hostCap);
  assert.equal(hostCap.statusCode, 200);

  const hostDupCap = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/capture",
    headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` },
    body: { roomId, sessionId, shotIndex: 0, imageDataUrl: fakeJpeg },
  }, hostDupCap);
  assert.equal(hostDupCap.statusCode, 409);

  const guestCap = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/capture",
    headers: { "content-type": "application/json", authorization: `Bearer ${guestToken}` },
    body: { roomId, sessionId, shotIndex: 0, imageDataUrl: fakeJpeg },
  }, guestCap);
  assert.equal(guestCap.statusCode, 200);
  assert.equal(guestCap.body.room.captures[0].complete, true);

  // Authenticated photo retrieval succeeds; unauthenticated fails
  const unauthPhoto = createMockRes();
  await handler({
    method: "GET",
    url: `/api/together/photo?roomId=${roomId}&shotIndex=0&role=host`,
    headers: {},
  }, unauthPhoto);
  assert.equal(unauthPhoto.statusCode, 401);

  const authPhoto = createMockRes();
  await handler({
    method: "GET",
    url: `/api/together/photo?roomId=${roomId}&shotIndex=0&role=host`,
    headers: { authorization: `Bearer ${guestToken}` },
  }, authPhoto);
  assert.equal(authPhoto.statusCode, 200);
  assert.equal(authPhoto.body.photo.imageDataUrl, fakeJpeg);

  // 9. Disconnection cancels active countdown; expiration & close clean up room
  const countdown2 = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/countdown",
    headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` },
    body: { roomId, shotIndex: 1 },
  }, countdown2);
  assert.equal(countdown2.statusCode, 200);

  const leaveRes = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/leave",
    headers: { "content-type": "application/json", authorization: `Bearer ${guestToken}` },
    body: { roomId },
  }, leaveRes);
  assert.equal(leaveRes.statusCode, 200);

  const afterLeave = await store.getRoom(roomId);
  assert.equal(afterLeave.guest.connected, false);
  assert.equal(afterLeave.countdown, null);

  currentNow += 31 * 60 * 1000;
  const expiredRes = createMockRes();
  await handler({
    method: "GET",
    url: `/api/together/state?roomId=${roomId}`,
    headers: { authorization: `Bearer ${hostToken}` },
  }, expiredRes);
  assert.ok([404, 410].includes(expiredRes.statusCode));
  assert.equal(await store.getRoom(roomId), null);
});

test("concurrent host and guest captures preserve both photo submissions", async () => {
  const store = new MemoryTogetherStore();
  const invitationRegistry = new MemoryInvitationRegistry();
  const testEnv = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test@test.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----",
    GOOGLE_SHEETS_SPREADSHEET_ID: "test-spreadsheet-id",
    TOGETHER_INVITATION_HMAC_SECRET: "test-secret-key-that-is-at-least-32-chars-long",
  };
  const handler = createTogetherHandlers({
    env: testEnv,
    getStore: () => store,
    getInvitationRegistry: () => invitationRegistry,
    rateLimit: async () => ({ success: true }),
  });
  const createRes = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/rooms",
    headers: { "content-type": "application/json" },
    body: { name: "Host", photoCount: 1 },
  }, createRes);
  const { roomId, token: hostToken, invitationCode } = createRes.body;
  const joinRes = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/join",
    headers: { "content-type": "application/json" },
    body: { invitationCode, name: "Guest" },
  }, joinRes);
  const guestToken = joinRes.body.token;

  for (const token of [hostToken, guestToken]) {
    const heartbeatRes = createMockRes();
    await handler({
      method: "POST",
      url: "/api/together/heartbeat",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: { roomId, ready: true },
    }, heartbeatRes);
  }
  const countdownRes = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/countdown",
    headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` },
    body: { roomId, shotIndex: 0 },
  }, countdownRes);
  const { sessionId } = countdownRes.body.room.countdown;
  const imageDataUrl = makeFakeJpegDataUrl();

  const submitCapture = (token) => handler({
    method: "POST",
    url: "/api/together/capture",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: { roomId, sessionId, shotIndex: 0, imageDataUrl },
  }, createMockRes());
  await Promise.all([submitCapture(hostToken), submitCapture(guestToken)]);

  const stateRes = createMockRes();
  await handler({
    method: "GET",
    url: `/api/together/state?roomId=${roomId}`,
    headers: { authorization: `Bearer ${hostToken}` },
  }, stateRes);
  assert.equal(stateRes.body.room.captures[0].complete, true);
});

test("WebSocket signaling authenticates same-origin room members and relays via Pub/Sub only to the peer", async () => {
  const now = Date.now();
  const store = new MemoryTogetherStore(() => now);
  const roomId = generateRoomId();
  const hostToken = generateParticipantToken();
  const guestToken = generateParticipantToken();
  await store.createRoom({
    roomId,
    status: "active",
    photoCount: 1,
    createdAt: now,
    expiresAt: now + 60_000,
    host: {
      id: "host_test",
      name: "Host",
      tokenHash: hashSecretToken(hostToken),
      connected: true,
      ready: true,
      audioEnabled: false,
      videoEnabled: true,
      callActive: true,
      lastSeenAt: now,
    },
    guest: null,
    countdown: null,
    captures: {},
  });
  const joined = await store.atomicJoinGuest(roomId, {
    id: "guest_test",
    name: "Guest",
    tokenHash: hashSecretToken(guestToken),
    connected: true,
    ready: true,
    audioEnabled: false,
    videoEnabled: true,
    callActive: true,
    lastSeenAt: now,
  }, now);
  assert.equal(joined.ok, true);

  const wss = new EventEmitter();
  const rateLimitPrefixes = [];
  createTogetherSignalingGateway(wss, {
    env: {},
    getStore: () => store,
    rateLimit: async (_req, options) => {
      rateLimitPrefixes.push(options.prefix);
      return { success: true };
    },
    nowFn: () => now,
  });

  class MockSocket extends EventEmitter {
    readyState = 1;
    messages = [];
    send(value) {
      this.messages.push(JSON.parse(value));
    }
    close(code = 1000, reason = "") {
      if (this.readyState !== 1) return;
      this.readyState = 3;
      this.closeCode = code;
      this.closeReason = reason;
      this.emit("close");
    }
  }
  const hostSocket = new MockSocket();
  const guestSocket = new MockSocket();
  const request = {
    headers: {
      origin: "https://photos.example",
      host: "photos.example",
      "x-vercel-forwarded-for": "203.0.113.8",
    },
  };
  wss.emit("connection", hostSocket, request);
  wss.emit("connection", guestSocket, request);
  hostSocket.emit("message", Buffer.from(JSON.stringify({ type: "auth", roomId, token: hostToken })), false);
  guestSocket.emit("message", Buffer.from(JSON.stringify({ type: "auth", roomId, token: guestToken })), false);

  const waitUntil = async (predicate) => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    assert.fail("Timed out waiting for WebSocket message.");
  };
  await waitUntil(() =>
    hostSocket.messages.some((message) => message.type === "authenticated") &&
    guestSocket.messages.some((message) => message.type === "authenticated"),
  );

  hostSocket.emit("message", Buffer.from(JSON.stringify({
    type: "signal",
    signal: {
      type: "offer",
      payload: {
        type: "offer",
        sdp: "v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n",
      },
    },
  })), false);
  await waitUntil(() => guestSocket.messages.some((message) => message.type === "signal"));
  assert.ok(rateLimitPrefixes.includes("thephotos:together:ws-connect"));
  assert.ok(rateLimitPrefixes.includes("thephotos:together:ws-message"));

  const delivered = guestSocket.messages.find((message) => message.type === "signal");
  assert.equal(delivered.signal.from, "host");
  assert.equal(delivered.signal.type, "offer");
  assert.equal(hostSocket.messages.some((message) => message.type === "signal"), false);

  const foreignSocket = new MockSocket();
  wss.emit("connection", foreignSocket, {
    headers: {
      origin: "https://attacker.example",
      host: "photos.example",
      "x-vercel-forwarded-for": "203.0.113.8",
    },
  });
  assert.equal(foreignSocket.readyState, 3);
  assert.equal(foreignSocket.messages[0].code, "FORBIDDEN_ORIGIN");

  hostSocket.close();
  guestSocket.close();
});

test("Upstash storage request failures return a credential-safe service error", async () => {
  const store = new UpstashTogetherStore({
    async get() {
      throw new Error("request failed with sensitive upstream details");
    },
  });
  await assert.rejects(
    store.getRoom("room_identifier"),
    (error) =>
      error.status === 503 &&
      error.code === "STORAGE_UNAVAILABLE" &&
      !error.message.includes("sensitive"),
  );
});

test("capture validation rejects SVG/XSS/spoofed payloads and ICE config protects TURN secret", async () => {
  assert.throws(
    () => validateCaptureImageDataUrl("data:image/svg+xml;base64,PHN2Zz4="),
    (err) => err.status === 415,
  );
  assert.throws(
    () => validateCaptureImageDataUrl("data:image/jpeg;base64,bm90LWpwZWctZGF0YS1oZXJl"),
    (err) => err.status === 400,
  );

  const store = new MemoryTogetherStore();
  const invitationRegistry = new MemoryInvitationRegistry();
  const testEnv = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test@test.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----",
    GOOGLE_SHEETS_SPREADSHEET_ID: "test-spreadsheet-id",
    TOGETHER_INVITATION_HMAC_SECRET: "test-secret-key-that-is-at-least-32-chars-long",
    TURN_URLS: "turns:turn.example.test:5349",
    TURN_SHARED_SECRET: "super-secret-turn-hmac-key",
  };
  const handler = createTogetherHandlers({
    env: testEnv,
    getStore: () => store,
    getInvitationRegistry: () => invitationRegistry,
    rateLimit: async () => ({ success: true }),
  });

  const createRes = createMockRes();
  await handler({
    method: "POST",
    url: "/api/together/rooms",
    headers: { "content-type": "application/json" },
    body: { name: "Host", photoCount: 1 },
  }, createRes);

  const iceRes = createMockRes();
  await handler({
    method: "GET",
    url: `/api/together/ice?roomId=${createRes.body.roomId}`,
    headers: { authorization: `Bearer ${createRes.body.token}` },
  }, iceRes);
  assert.equal(iceRes.statusCode, 200);
  assert.equal(iceRes.body.turnConfigured, true);
  const turnServer = iceRes.body.iceServers.find((s) => /^turns?:/.test(String(s.urls)));
  assert.ok(turnServer.username && turnServer.credential);
  assert.notEqual(turnServer.credential, "super-secret-turn-hmac-key");
});

test("couple photo strip layout and PNG rendering support paired vertical and horizontal layouts", async () => {
  const vert = calculateCoupleStripLayout({ layout: "vertical", pairCount: 4, showDate: true });
  assert.equal(vert.photoSlots.length, 8);
  assert.equal(vert.photoSlots[0].role, "host");
  assert.equal(vert.photoSlots[1].role, "guest");
  assert.equal(vert.photoSlots[0].y, vert.photoSlots[1].y);
  assert.ok(vert.photoSlots[1].x > vert.photoSlots[0].x);

  const horiz = calculateCoupleStripLayout({ layout: "horizontal", pairCount: 4, showDate: true });
  assert.equal(horiz.photoSlots.length, 8);
  assert.equal(horiz.photoSlots[0].x, horiz.photoSlots[1].x);
  assert.ok(horiz.photoSlots[1].y > horiz.photoSlots[0].y);

  const oldDocument = globalThis.document;
  const oldImage = globalThis.Image;
  const drawCalls = [];
  const texts = [];
  const context = {
    filter: "none",
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "high",
    globalAlpha: 1,
    measureText: (t) => ({ width: t.length * 10 }),
    scale() {},
    clearRect() {},
    save() {},
    beginPath() {},
    rect() {},
    clip() {},
    restore() {},
    fillRect() {},
    strokeRect() {},
    drawImage(...args) { drawCalls.push(args); },
    fillText(text) { texts.push(text); },
  };
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => context,
      toBlob(cb, type) { cb(new Blob(["couple-png"], { type })); },
    }),
  };
  globalThis.Image = class {
    width = 1280;
    height = 960;
    set src(val) {
      this._src = val;
      queueMicrotask(() => this.onload?.());
    }
  };

  try {
    const pairs = [
      { host: createPhotoModel("h1", "h1"), guest: createPhotoModel("g1", "g1") },
      { host: createPhotoModel("h2", "h2"), guest: createPhotoModel("g2", "g2") },
    ];
    const rendered = await renderCouplePhotoStrip({
      pairs,
      frame: frames[0],
      caption: "always together",
      capturedAt: new Date("2026-11-27T00:00:00Z"),
      config: { ...DEFAULT_STRIP_CONFIG, layout: "vertical", exportScale: 2, showDate: true },
      hostName: "Alya",
      guestName: "Raka",
    });
    assert.equal(rendered.blob.type, "image/png");
    assert.equal(drawCalls.length, 4);
    assert.ok(texts.includes("thePhoto's · together"));
    assert.ok(texts.some((t) => t.includes("ALYA") && t.includes("RAKA")));
  } finally {
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
    if (oldImage === undefined) delete globalThis.Image;
    else globalThis.Image = oldImage;
  }
});
