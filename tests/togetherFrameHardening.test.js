import test from "node:test";
import assert from "node:assert/strict";
import { createTogetherHandlers } from "../src/server/togetherHandlers.js";
import { MemoryTogetherStore } from "../src/server/togetherStore.js";
import { MemoryInvitationRegistry } from "../src/server/invitations.js";
import { frames } from "../src/lib/photobooth.js";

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

function testEnv() {
  return {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test@test.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----",
    GOOGLE_SHEETS_SPREADSHEET_ID: "test-spreadsheet-id",
    TOGETHER_INVITATION_HMAC_SECRET: "test-secret-key-that-is-at-least-32-chars-long",
  };
}

const NOW = 1_700_000_000_000;

function makeHandler(env = testEnv(), now = NOW) {
  const store = new MemoryTogetherStore(() => now);
  const invitationRegistry = new MemoryInvitationRegistry();
  return {
    store,
    handler: createTogetherHandlers({
      env,
      getStore: () => store,
      getInvitationRegistry: () => invitationRegistry,
      rateLimit: async () => ({ success: true }),
      nowFn: () => now,
    }),
  };
}

async function createRoom(handler, name = "Host", photoCount = 2) {
  const res = createMockRes();
  await handler(
    { method: "POST", url: "/api/together/rooms", headers: { "content-type": "application/json" }, body: { name, photoCount } },
    res,
  );
  assert.equal(res.statusCode, 201);
  return res.body;
}

async function joinRoom(handler, invitationCode, name = "Guest") {
  const res = createMockRes();
  await handler(
    { method: "POST", url: "/api/together/join", headers: { "content-type": "application/json" }, body: { invitationCode, name } },
    res,
  );
  assert.equal(res.statusCode, 200);
  return res.body;
}

test("Room defaults: frameId = frames[0].id, framePaper neutral, frameVersion = 1", async () => {
  const { handler } = makeHandler();
  const room = await createRoom(handler);
  assert.equal(room.room.frameId, frames[0].id, `frameId should default to first frame (${frames[0].id})`);
  assert.ok(room.room.framePaper, "framePaper should be present");
  assert.equal(room.room.frameVersion, 1, "frameVersion should start at 1");
});

test("Host can update frameId and frameVersion increments", async () => {
  const { handler, store } = makeHandler();
  const room = await createRoom(handler);
  const hostToken = room.token;

  const targetFrame = frames.find((f) => f.id !== room.room.frameId) || frames[0];
  const res = createMockRes();
  await handler(
    { method: "POST", url: "/api/together/heartbeat", headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` }, body: { roomId: room.roomId, ready: true, frameId: targetFrame.id } },
    res,
  );
  assert.equal(res.statusCode, 200);

  const updated = await store.getRoom(room.roomId);
  assert.equal(updated.frameId, targetFrame.id);
  assert.equal(updated.frameVersion, 2, "frameVersion should increment to 2 after host frame change");
});

test("Guest cannot update frameId (HOST_ONLY)", async () => {
  const { handler, store } = makeHandler();
  const room = await createRoom(handler);
  const guest = await joinRoom(handler, room.invitationCode);

  // At handler level: guest heartbeat with frameId returns 200 but frame unchanged
  const targetFrame = frames.find((f) => f.id !== room.room.frameId) || frames[0];
  const res = createMockRes();
  await handler(
    { method: "POST", url: "/api/together/heartbeat", headers: { "content-type": "application/json", authorization: `Bearer ${guest.token}` }, body: { roomId: room.roomId, ready: true, frameId: targetFrame.id } },
    res,
  );
  assert.equal(res.statusCode, 200);
  const unchanged = await store.getRoom(room.roomId);
  assert.equal(unchanged.frameId, room.room.frameId, "frameId should not change when guest attempts update");

  // At store level: direct guest frame update is rejected with HOST_ONLY (Lua script enforcement)
  const storeResult = await store.updateParticipantState(
    room.roomId,
    "guest",
    { frameId: targetFrame.id },
    NOW,
    0,
  );
  assert.equal(storeResult.ok, false);
  assert.equal(storeResult.reason, "HOST_ONLY");
});

test("Guest cannot update framePaper (HOST_ONLY)", async () => {
  const { handler, store } = makeHandler();
  const room = await createRoom(handler);
  const guest = await joinRoom(handler, room.invitationCode);

  // At handler level: guest heartbeat with framePaper returns 200 but framePaper unchanged
  const res = createMockRes();
  await handler(
    { method: "POST", url: "/api/together/heartbeat", headers: { "content-type": "application/json", authorization: `Bearer ${guest.token}` }, body: { roomId: room.roomId, ready: true, framePaper: { paperColor: "warm-white", texture: 2, borderStyle: "none" } } },
    res,
  );
  assert.equal(res.statusCode, 200);
  const unchanged = await store.getRoom(room.roomId);
  assert.deepEqual(unchanged.framePaper, room.room.framePaper, "framePaper should not change when guest attempts update");

  // At store level: direct guest framePaper update is rejected with HOST_ONLY (Lua script enforcement)
  const storeResult = await store.updateParticipantState(
    room.roomId,
    "guest",
    { framePaper: { paperColor: "warm-white", texture: 2, borderStyle: "none" } },
    NOW,
    0,
  );
  assert.equal(storeResult.ok, false);
  assert.equal(storeResult.reason, "HOST_ONLY");
});

test("Invalid frameId rejected with 400 INVALID_FRAME_ID", async () => {
  const { handler, store } = makeHandler();
  const room = await createRoom(handler);
  const hostToken = room.token;

  const res = createMockRes();
  await handler(
    { method: "POST", url: "/api/together/heartbeat", headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` }, body: { roomId: room.roomId, ready: true, frameId: "nonexistent-frame-id" } },
    res,
  );
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, "INVALID_FRAME_ID");

  const unchanged = await store.getRoom(room.roomId);
  assert.equal(unchanged.frameId, room.room.frameId);
});

test("Stale frame version rejected (Lua script STALE_FRAME_VERSION)", async () => {
  const { handler, store } = makeHandler();
  const room = await createRoom(handler);
  const hostToken = room.token;

  // First valid frame change bumps version from 1 -> 2 via handler
  const targetFrame = frames.find((f) => f.id !== room.room.frameId) || frames[0];
  const res1 = createMockRes();
  await handler(
    { method: "POST", url: "/api/together/heartbeat", headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` }, body: { roomId: room.roomId, ready: true, frameId: targetFrame.id } },
    res1,
  );
  assert.equal(res1.statusCode, 200);
  const afterFirst = await store.getRoom(room.roomId);
  assert.equal(afterFirst.frameVersion, 2);

  // Simulate a stale client: it read version 1, but server is at version 2.
  const staleResult = await store.updateParticipantState(
    room.roomId,
    "host",
    { frameId: frames[0].id },
    NOW,
    1,
  );
  assert.equal(staleResult.ok, false);
  assert.equal(staleResult.reason, "STALE_FRAME_VERSION");

  const unchanged = await store.getRoom(room.roomId);
  assert.equal(unchanged.frameVersion, 2, "frameVersion should remain 2 after stale rejection");
});

test("Reconnect preserves room-level frame config", async () => {
  const { handler, store } = makeHandler();
  const room = await createRoom(handler, "Host", 2);
  const hostToken = room.token;

  // Host changes frame before guest joins
  const targetFrame = frames.find((f) => f.id !== room.room.frameId) || frames[0];
  const changeRes = createMockRes();
  await handler(
    { method: "POST", url: "/api/together/heartbeat", headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` }, body: { roomId: room.roomId, ready: true, frameId: targetFrame.id } },
    changeRes,
  );
  assert.equal(changeRes.statusCode, 200);

  const guest = await joinRoom(handler, room.invitationCode);
  const guestState = await store.getRoom(room.roomId);
  assert.equal(guestState.frameId, targetFrame.id, "Guest should see host's frame choice");
  assert.equal(guestState.frameVersion, 2);
});

test("Frame config included in room state response", async () => {
  const { handler } = makeHandler();
  const room = await createRoom(handler);

  const stateRes = createMockRes();
  await handler(
    { method: "GET", url: `/api/together/state?roomId=${room.roomId}`, headers: { authorization: `Bearer ${room.token}` } },
    stateRes,
  );
  assert.equal(stateRes.statusCode, 200);
  assert.equal(stateRes.body.room.frameId, room.room.frameId);
  assert.ok(stateRes.body.room.framePaper);
  assert.equal(stateRes.body.room.frameVersion, 1);
});

test("FramePaper neutral default is valid", async () => {
  const { handler } = makeHandler();
  const room = await createRoom(handler);
  assert.equal(room.room.framePaper.paperColor, "palette");
  assert.equal(room.room.framePaper.texture, 35);
  assert.equal(room.room.framePaper.borderStyle, "classic");
});

test("Host can update framePaper and frameVersion increments", async () => {
  const { handler, store } = makeHandler();
  const room = await createRoom(handler);
  const hostToken = room.token;

  const res = createMockRes();
  await handler(
    { method: "POST", url: "/api/together/heartbeat", headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` }, body: { roomId: room.roomId, ready: true, framePaper: { paperColor: "warm-white", texture: 2, borderStyle: "none" } } },
    res,
  );
  assert.equal(res.statusCode, 200);

  const updated = await store.getRoom(room.roomId);
  assert.equal(updated.framePaper.paperColor, "warm-white");
  assert.equal(updated.frameVersion, 2);
});
