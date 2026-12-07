import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { Redis } from "@upstash/redis";
import { ApiError, resolveUpstashRedisConfig } from "./security.js";

export { resolveUpstashRedisConfig };

export const ROOM_TTL_SECONDS = 30 * 60; // 30 minutes
export const DISCONNECT_TIMEOUT_MS = 15_000;

const JOIN_ROOM_LUA = `
local roomRaw = redis.call("GET", KEYS[1])
if not roomRaw then
  return {0, "NOT_FOUND"}
end
local room = cjson.decode(roomRaw)
local nowMs = tonumber(ARGV[1])
if room.expiresAt <= nowMs then
  redis.call("DEL", KEYS[1])
  return {0, "EXPIRED"}
end
if room.status == "closed" then
  return {0, "CLOSED"}
end
if room.guest ~= cjson.null and room.guest ~= nil then
  return {0, "ROOM_FULL"}
end
if room.invitationHash and room.invitationHash ~= "" then
  if ARGV[3] ~= room.invitationHash then
    return {0, "INVALID_INVITATION"}
  end
  if room.invitationClaimed then
    return {0, "INVITATION_USED"}
  end
end
room.guest = cjson.decode(ARGV[2])
if room.invitationHash and room.invitationHash ~= "" then
  room.invitationClaimed = true
  room.invitationSheetSyncPending = true
end
if room.status == "waiting" then
  room.status = "active"
end
local ttlSec = math.max(1, math.ceil((room.expiresAt - nowMs) / 1000))
redis.call("SET", KEYS[1], cjson.encode(room), "EX", ttlSec)
return {1, cjson.encode(room)}
`;

const COMPLETE_INVITATION_SYNC_LUA = `
local roomRaw = redis.call("GET", KEYS[1])
if not roomRaw then
  return {0, "NOT_FOUND"}
end
local room = cjson.decode(roomRaw)
if room.invitationSheetSyncPending then
  room.invitationSheetSyncPending = false
  local ttl = redis.call("TTL", KEYS[1])
  if ttl > 0 then
    redis.call("SET", KEYS[1], cjson.encode(room), "EX", ttl)
  end
end
return {1, cjson.encode(room)}
`;

const UPDATE_PARTICIPANT_LUA = `
local roomRaw = redis.call("GET", KEYS[1])
if not roomRaw then
  return {0, "NOT_FOUND"}
end
local room = cjson.decode(roomRaw)
local nowMs = tonumber(ARGV[1])
if room.expiresAt <= nowMs then
  redis.call("DEL", KEYS[1])
  return {0, "EXPIRED"}
end
if room.status == "closed" then
  return {0, "CLOSED"}
end
local role = ARGV[2]
local participant = room[role]
if not participant then
  return {0, "NOT_FOUND"}
end
local patch = cjson.decode(ARGV[3])
local expectedFrameVersion = tonumber(ARGV[4]) or 0
-- Room-level fields (host-only: frameId, framePaper)
local roomFields = { frameId = true, framePaper = true }
for key, value in pairs(patch) do
  if roomFields[key] then
    if role ~= "host" then
      return {0, "HOST_ONLY"}
    end
    if key == "frameId" or key == "framePaper" then
      if expectedFrameVersion > 0 and room.frameVersion and expectedFrameVersion ~= room.frameVersion then
        return {0, "STALE_FRAME_VERSION"}
      end
      room[key] = value
      room.frameVersion = (room.frameVersion or 0) + 1
    end
  else
    participant[key] = value
  end
end
participant.connected = true
participant.lastSeenAt = nowMs
if room.countdown ~= cjson.null and room.countdown ~= nil and room.countdown.status == "counting" and nowMs >= room.countdown.captureAt + 12000 then
  local slot = room.captures and room.captures[tostring(room.countdown.shotIndex)]
  room.countdown.status = slot and slot.host and slot.guest and "captured" or "incomplete"
end
local ttlSec = math.max(1, math.ceil((room.expiresAt - nowMs) / 1000))
redis.call("SET", KEYS[1], cjson.encode(room), "EX", ttlSec)
return {1, cjson.encode(room)}
`;

const LEAVE_ROOM_LUA = `
local roomRaw = redis.call("GET", KEYS[1])
if not roomRaw then
  return {0, "NOT_FOUND"}
end
local room = cjson.decode(roomRaw)
local nowMs = tonumber(ARGV[1])
if room.expiresAt <= nowMs then
  redis.call("DEL", KEYS[1])
  return {0, "EXPIRED"}
end
if room.status == "closed" then
  return {0, "CLOSED"}
end
local role = ARGV[2]
local participant = room[role]
if not participant then
  return {0, "NOT_FOUND"}
end
participant.connected = false
participant.ready = false
participant.callActive = false
if room.countdown ~= cjson.null and room.countdown ~= nil and room.countdown.status == "counting" then
  room.countdown = cjson.null
end
local ttlSec = math.max(1, math.ceil((room.expiresAt - nowMs) / 1000))
redis.call("SET", KEYS[1], cjson.encode(room), "EX", ttlSec)
return {1, cjson.encode(room)}
`;

const START_COUNTDOWN_LUA = `
local roomRaw = redis.call("GET", KEYS[1])
if not roomRaw then
  return {0, "NOT_FOUND"}
end
local room = cjson.decode(roomRaw)
local nowMs = tonumber(ARGV[1])
if room.expiresAt <= nowMs then
  redis.call("DEL", KEYS[1])
  return {0, "EXPIRED"}
end
if room.status == "closed" then
  return {0, "CLOSED"}
end
if not room.host or room.guest == cjson.null or room.guest == nil or
   not room.host.connected or not room.guest.connected or
   nowMs - room.host.lastSeenAt > 15000 or nowMs - room.guest.lastSeenAt > 15000 then
  return {0, "PARTNER_DISCONNECTED"}
end
if not room.host.ready or not room.guest.ready then
  return {0, "NOT_READY"}
end
if room.countdown ~= cjson.null and room.countdown ~= nil and room.countdown.status == "counting" and nowMs < room.countdown.captureAt + 2000 then
  return {0, "DUPLICATE_COUNTDOWN"}
end
local shotIndex = tonumber(ARGV[2])
if shotIndex < 0 or shotIndex >= room.photoCount then
  return {0, "INVALID_SHOT_INDEX"}
end
local shotKey = tostring(shotIndex)
room.captures = room.captures or {}
local slot = room.captures[shotKey] or {}
if slot.host and slot.guest and ARGV[4] ~= "1" then
  return {0, "SHOT_ALREADY_CAPTURED"}
end
local countdown = cjson.decode(ARGV[3])
room.countdown = countdown
if ARGV[4] == "1" then
  slot = { host = false, guest = false, hostFailed = false, guestFailed = false, sessionId = countdown.sessionId }
else
  slot.hostFailed = false
  slot.guestFailed = false
  slot.sessionId = countdown.sessionId
end
room.captures[shotKey] = slot
local ttlSec = math.max(1, math.ceil((room.expiresAt - nowMs) / 1000))
redis.call("SET", KEYS[1], cjson.encode(room), "EX", ttlSec)
return {1, cjson.encode(room)}
`;

const RECORD_CAPTURE_LUA = `
local roomRaw = redis.call("GET", KEYS[1])
if not roomRaw then
  return {0, "NOT_FOUND"}
end
local room = cjson.decode(roomRaw)
local nowMs = tonumber(ARGV[1])
if room.expiresAt <= nowMs then
  redis.call("DEL", KEYS[1])
  return {0, "EXPIRED"}
end
if room.status == "closed" then
  return {0, "CLOSED"}
end
local shotIndex = tonumber(ARGV[2])
local shotKey = tostring(shotIndex)
local role = ARGV[3]
local sessionId = ARGV[4]
if room.countdown == cjson.null or room.countdown == nil or room.countdown.sessionId ~= sessionId or room.countdown.shotIndex ~= shotIndex then
  return {0, "SESSION_MISMATCH"}
end
room.captures = room.captures or {}
local slot = room.captures[shotKey] or {}
if slot[role] then
  return {0, "DUPLICATE_CAPTURE"}
end
local ttlSec = math.max(1, math.ceil((room.expiresAt - nowMs) / 1000))
if ARGV[5] == "1" then
  slot[role .. "Failed"] = true
  room.countdown.status = "incomplete"
else
  redis.call("SET", KEYS[2], ARGV[6], "EX", ttlSec)
  slot[role] = true
  slot[role .. "Failed"] = false
  if slot.host and slot.guest then
    room.countdown.status = "captured"
  end
end
slot.sessionId = sessionId
room.captures[shotKey] = slot
local allCompleted = true
for index = 0, room.photoCount - 1 do
  local capture = room.captures[tostring(index)]
  if not capture or not capture.host or not capture.guest then
    allCompleted = false
    break
  end
end
if allCompleted then
  room.status = "completed"
end
redis.call("SET", KEYS[1], cjson.encode(room), "EX", ttlSec)
return {1, cjson.encode(room)}
`;

async function redisRequest(request) {
  try {
    return await request();
  } catch {
    throw new ApiError(
      503,
      "Together Mode storage is temporarily unavailable. Please try again.",
      "STORAGE_UNAVAILABLE",
    );
  }
}

function parseRoomMutationResult(result) {
  const code = Array.isArray(result) ? Number(result[0]) : 0;
  const payload = Array.isArray(result) ? result[1] : "NOT_FOUND";
  if (code !== 1) return { ok: false, reason: payload };
  return { ok: true, room: typeof payload === "string" ? JSON.parse(payload) : payload };
}

export function hashSecretToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

export function generateRoomId() {
  return randomBytes(12).toString("base64url");
}

export function generateParticipantToken() {
  return randomBytes(32).toString("base64url");
}

export function generateOpaqueId(prefix = "id") {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

export class UpstashTogetherStore {
  constructor(redis) {
    this.redis = redis;
  }

  roomKey(roomId) {
    return `thephotos:together:room:${roomId}`;
  }

  signalChannel(roomId) {
    return `thephotos:together:signal:${roomId}`;
  }

  photoKey(roomId, shotIndex, role) {
    return `thephotos:together:photo:${roomId}:${shotIndex}:${role}`;
  }

  remainingTtlSeconds(expiresAt, now = Date.now()) {
    return Math.max(1, Math.ceil((expiresAt - now) / 1000));
  }

  async createRoom(room) {
    const ttl = this.remainingTtlSeconds(room.expiresAt);
    const ok = await redisRequest(() =>
      this.redis.set(this.roomKey(room.roomId), JSON.stringify(room), {
        ex: ttl,
        nx: true,
      }),
    );
    if (!ok) {
      throw new ApiError(409, "Could not allocate a unique room identifier. Try again.", "ROOM_COLLISION");
    }
    return room;
  }

  async getRoom(roomId) {
    const raw = await redisRequest(() => this.redis.get(this.roomKey(roomId)));
    if (!raw) return null;
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  }

  async atomicJoinGuest(roomId, guestRecord, now = Date.now(), invitationHash = "") {
    const result = await redisRequest(() =>
      this.redis.eval(
        JOIN_ROOM_LUA,
        [this.roomKey(roomId)],
        [String(now), JSON.stringify(guestRecord), invitationHash],
      ),
    );
    const code = Array.isArray(result) ? Number(result[0]) : 0;
    const payload = Array.isArray(result) ? result[1] : "NOT_FOUND";
    if (code !== 1) {
      return { ok: false, reason: payload };
    }
    return { ok: true, room: typeof payload === "string" ? JSON.parse(payload) : payload };
  }

  async completeInvitationSync(roomId) {
    const result = await redisRequest(() =>
      this.redis.eval(
        COMPLETE_INVITATION_SYNC_LUA,
        [this.roomKey(roomId)],
        [],
      ),
    );
    return parseRoomMutationResult(result);
  }

  async updateParticipantState(roomId, role, patch, now = Date.now(), expectedFrameVersion = 0) {
    const result = await redisRequest(() =>
      this.redis.eval(
        UPDATE_PARTICIPANT_LUA,
        [this.roomKey(roomId)],
        [String(now), role, JSON.stringify(patch), String(expectedFrameVersion)],
      ),
    );
    return parseRoomMutationResult(result);
  }

  async leaveRoom(roomId, role, now = Date.now()) {
    const result = await redisRequest(() =>
      this.redis.eval(
        LEAVE_ROOM_LUA,
        [this.roomKey(roomId)],
        [String(now), role],
      ),
    );
    return parseRoomMutationResult(result);
  }

  async startCountdown(roomId, shotIndex, countdown, retake, now = Date.now()) {
    const result = await redisRequest(() =>
      this.redis.eval(
        START_COUNTDOWN_LUA,
        [this.roomKey(roomId)],
        [
          String(now),
          String(shotIndex),
          JSON.stringify(countdown),
          retake ? "1" : "0",
        ],
      ),
    );
    return parseRoomMutationResult(result);
  }

  async recordCapture({ roomId, shotIndex, role, sessionId, photo, failed, now = Date.now() }) {
    const result = await redisRequest(() =>
      this.redis.eval(
        RECORD_CAPTURE_LUA,
        [
          this.roomKey(roomId),
          this.photoKey(roomId, shotIndex, role),
        ],
        [
          String(now),
          String(shotIndex),
          role,
          sessionId,
          failed ? "1" : "0",
          photo ? JSON.stringify(photo) : "",
        ],
      ),
    );
    return parseRoomMutationResult(result);
  }

  async publishSignal(roomId, message) {
    return redisRequest(() =>
      this.redis.publish(this.signalChannel(roomId), JSON.stringify(message)),
    );
  }

  subscribeSignals(roomId) {
    return this.redis.subscribe(this.signalChannel(roomId));
  }

  async getPhoto(roomId, shotIndex, role) {
    const raw = await redisRequest(() =>
      this.redis.get(this.photoKey(roomId, shotIndex, role)),
    );
    if (!raw) return null;
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  }

  async deleteRoom(roomId, maxShots = 4) {
    const keys = [this.roomKey(roomId)];
    for (let index = 0; index < maxShots; index += 1) {
      keys.push(this.photoKey(roomId, index, "host"));
      keys.push(this.photoKey(roomId, index, "guest"));
    }
    await redisRequest(() => this.redis.del(...keys));
  }
}

export class MemoryTogetherStore {
  constructor(nowFn = () => Date.now()) {
    this.nowFn = nowFn;
    this.rooms = new Map();
    this.signals = new Map();
    this.photos = new Map();
  }

  purgeExpired(roomId, now = this.nowFn()) {
    const room = this.rooms.get(roomId);
    if (room && room.expiresAt <= now) {
      this.deleteRoomSync(roomId);
      return null;
    }
    return room || null;
  }

  deleteRoomSync(roomId) {
    this.rooms.delete(roomId);
    const subscribers = this.signals.get(roomId);
    subscribers?.forEach((subscriber) => subscriber.removeAllListeners());
    this.signals.delete(roomId);
    for (const key of Array.from(this.photos.keys())) {
      if (key.startsWith(`${roomId}:`)) this.photos.delete(key);
    }
  }

  async createRoom(room) {
    if (this.rooms.has(room.roomId)) {
      throw new ApiError(409, "Could not allocate a unique room identifier. Try again.", "ROOM_COLLISION");
    }
    const created = structuredClone(room);
    this.rooms.set(room.roomId, created);
    return structuredClone(created);
  }

  async getRoom(roomId) {
    const room = this.purgeExpired(roomId);
    return room ? structuredClone(room) : null;
  }

  async atomicJoinGuest(roomId, guestRecord, now = Date.now(), invitationHash = "") {
    const room = this.purgeExpired(roomId, now);
    if (!room) return { ok: false, reason: "NOT_FOUND" };
    if (room.status === "closed") return { ok: false, reason: "CLOSED" };
    if (room.guest) return { ok: false, reason: "ROOM_FULL" };
    if (room.invitationHash && room.invitationHash !== invitationHash) {
      return { ok: false, reason: "INVALID_INVITATION" };
    }
    if (room.invitationClaimed) return { ok: false, reason: "INVITATION_USED" };
    room.guest = structuredClone(guestRecord);
    if (room.invitationHash) {
      room.invitationClaimed = true;
      room.invitationSheetSyncPending = true;
    }
    if (room.status === "waiting") room.status = "active";
    this.rooms.set(roomId, room);
    return { ok: true, room: structuredClone(room) };
  }

  async completeInvitationSync(roomId) {
    const room = this.purgeExpired(roomId);
    if (!room) return { ok: false, reason: "NOT_FOUND" };
    room.invitationSheetSyncPending = false;
    this.rooms.set(roomId, room);
    return { ok: true, room: structuredClone(room) };
  }

  async updateParticipantState(roomId, role, patch, now = this.nowFn(), expectedFrameVersion = 0) {
    const room = this.purgeExpired(roomId, now);
    if (!room) return { ok: false, reason: "NOT_FOUND" };
    if (room.status === "closed") return { ok: false, reason: "CLOSED" };
    if (!room[role]) return { ok: false, reason: "NOT_FOUND" };
    const roomFields = new Set(["frameId", "framePaper"]);
    for (const [key, value] of Object.entries(patch)) {
      if (roomFields.has(key)) {
        if (role !== "host") {
          return { ok: false, reason: "HOST_ONLY" };
        }
        if (key === "frameId" || key === "framePaper") {
          if (expectedFrameVersion > 0 && room.frameVersion && expectedFrameVersion !== room.frameVersion) {
            return { ok: false, reason: "STALE_FRAME_VERSION" };
          }
          room[key] = value;
          room.frameVersion = (room.frameVersion || 0) + 1;
        }
      } else {
        room[role][key] = value;
      }
    }
    room[role].connected = true;
    room[role].lastSeenAt = now;
    if (
      room.countdown?.status === "counting" &&
      now >= room.countdown.captureAt + 12_000
    ) {
      const slot = room.captures?.[room.countdown.shotIndex];
      room.countdown.status = slot?.host && slot?.guest ? "captured" : "incomplete";
    }
    this.rooms.set(roomId, room);
    return { ok: true, room: structuredClone(room) };
  }

  async leaveRoom(roomId, role, now = this.nowFn()) {
    const room = this.purgeExpired(roomId, now);
    if (!room) return { ok: false, reason: "NOT_FOUND" };
    if (room.status === "closed") return { ok: false, reason: "CLOSED" };
    if (!room[role]) return { ok: false, reason: "NOT_FOUND" };
    room[role].connected = false;
    room[role].ready = false;
    room[role].callActive = false;
    if (room.countdown?.status === "counting") room.countdown = null;
    this.rooms.set(roomId, room);
    return { ok: true, room: structuredClone(room) };
  }

  async startCountdown(roomId, shotIndex, countdown, retake, now = this.nowFn()) {
    const room = this.purgeExpired(roomId, now);
    if (!room) return { ok: false, reason: "NOT_FOUND" };
    if (room.status === "closed") return { ok: false, reason: "CLOSED" };
    const connected = (participant) =>
      participant?.connected && now - participant.lastSeenAt <= DISCONNECT_TIMEOUT_MS;
    if (!connected(room.host) || !connected(room.guest)) {
      return { ok: false, reason: "PARTNER_DISCONNECTED" };
    }
    if (!room.host.ready || !room.guest.ready) return { ok: false, reason: "NOT_READY" };
    if (
      room.countdown?.status === "counting" &&
      now < room.countdown.captureAt + 2000
    ) {
      return { ok: false, reason: "DUPLICATE_COUNTDOWN" };
    }
    if (!Number.isInteger(shotIndex) || shotIndex < 0 || shotIndex >= room.photoCount) {
      return { ok: false, reason: "INVALID_SHOT_INDEX" };
    }
    const existingShot = room.captures?.[shotIndex];
    if (existingShot?.host && existingShot?.guest && !retake) {
      return { ok: false, reason: "SHOT_ALREADY_CAPTURED" };
    }

    room.countdown = structuredClone(countdown);
    room.captures = room.captures || {};
    if (retake) {
      room.captures[shotIndex] = {
        host: false,
        guest: false,
        hostFailed: false,
        guestFailed: false,
        sessionId: countdown.sessionId,
      };
    } else {
      room.captures[shotIndex] = {
        ...(room.captures[shotIndex] || {}),
        hostFailed: false,
        guestFailed: false,
        sessionId: countdown.sessionId,
      };
    }
    this.rooms.set(roomId, room);
    return { ok: true, room: structuredClone(room) };
  }

  async recordCapture({ roomId, shotIndex, role, sessionId, photo, failed, now = this.nowFn() }) {
    const room = this.purgeExpired(roomId, now);
    if (!room) return { ok: false, reason: "NOT_FOUND" };
    if (room.status === "closed") return { ok: false, reason: "CLOSED" };
    if (
      !room.countdown ||
      room.countdown.sessionId !== sessionId ||
      room.countdown.shotIndex !== shotIndex
    ) {
      return { ok: false, reason: "SESSION_MISMATCH" };
    }

    room.captures = room.captures || {};
    const slot = room.captures[shotIndex] || {};
    if (slot[role]) return { ok: false, reason: "DUPLICATE_CAPTURE" };

    if (failed) {
      slot[`${role}Failed`] = true;
      room.countdown.status = "incomplete";
    } else {
      this.photos.set(
        `${roomId}:${shotIndex}:${role}`,
        structuredClone(photo),
      );
      slot[role] = true;
      slot[`${role}Failed`] = false;
      if (slot.host && slot.guest) room.countdown.status = "captured";
    }
    slot.sessionId = sessionId;
    room.captures[shotIndex] = slot;

    const allCompleted = Array.from({ length: room.photoCount }, (_, index) => index)
      .every((index) => room.captures[index]?.host && room.captures[index]?.guest);
    if (allCompleted) room.status = "completed";

    this.rooms.set(roomId, room);
    return { ok: true, room: structuredClone(room) };
  }

  async publishSignal(roomId, message) {
    const subscribers = this.signals.get(roomId);
    subscribers?.forEach((subscriber) => {
      subscriber.emit("message", { channel: this.signalChannel(roomId), message });
    });
  }

  signalChannel(roomId) {
    return `thephotos:together:signal:${roomId}`;
  }

  subscribeSignals(roomId) {
    const subscriber = new EventEmitter();
    const subscribers = this.signals.get(roomId) || new Set();
    subscribers.add(subscriber);
    this.signals.set(roomId, subscribers);
    const unsubscribe = async () => {
      subscribers.delete(subscriber);
      if (!subscribers.size) this.signals.delete(roomId);
      subscriber.removeAllListeners();
    };
    subscriber.unsubscribe = unsubscribe;
    queueMicrotask(() => subscriber.emit("subscribe", 1));
    return subscriber;
  }

  async getPhoto(roomId, shotIndex, role) {
    const data = this.photos.get(`${roomId}:${shotIndex}:${role}`);
    return data ? structuredClone(data) : null;
  }

  async deleteRoom(roomId) {
    this.deleteRoomSync(roomId);
  }
}

let cachedRedisStore = null;
let cachedRedisConfig = "";

export function resolveTogetherStore(env = process.env) {
  const { url, token } = resolveUpstashRedisConfig(env);
  const configKey = `${url}|${token}`;
  if (!cachedRedisStore || cachedRedisConfig !== configKey) {
    cachedRedisConfig = configKey;
    cachedRedisStore = new UpstashTogetherStore(new Redis({ url, token }));
  }
  return cachedRedisStore;
}
