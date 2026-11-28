import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

export class ApiError extends Error {
  constructor(status, message, code = "API_ERROR") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function resolveUpstashRedisConfig(env = process.env) {
  const urlValue = typeof env.UPSTASH_REDIS_REST_URL === "string"
    ? env.UPSTASH_REDIS_REST_URL.trim()
    : "";
  const token = typeof env.UPSTASH_REDIS_REST_TOKEN === "string"
    ? env.UPSTASH_REDIS_REST_TOKEN.trim()
    : "";

  if (!urlValue && !token) {
    throw new ApiError(
      503,
      "Together Mode requires UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.",
      "STORAGE_UNCONFIGURED",
    );
  }
  if (!urlValue || !token) {
    throw new ApiError(
      503,
      "Both Upstash Redis environment variables must be configured.",
      "STORAGE_CONFIGURATION_INVALID",
    );
  }

  let url;
  try {
    url = new URL(urlValue);
  } catch {
    throw new ApiError(
      503,
      "UPSTASH_REDIS_REST_URL must be a valid HTTPS URL.",
      "STORAGE_CONFIGURATION_INVALID",
    );
  }
  if (
    url.protocol !== "https:" ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new ApiError(
      503,
      "UPSTASH_REDIS_REST_URL must be a valid HTTPS endpoint without embedded credentials.",
      "STORAGE_CONFIGURATION_INVALID",
    );
  }

  return { url: url.toString().replace(/\/$/, ""), token };
}

export function applyApiSecurityHeaders(res) {
  if (!res?.setHeader) return;
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Cache-Control", "no-store, max-age=0");
}

export function sendApiJson(res, status, payload) {
  applyApiSecurityHeaders(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.status(status).json(payload);
}

export function timingSafeTokenEqual(expected, actual) {
  if (typeof expected !== "string" || typeof actual !== "string" || !expected || !actual) {
    return false;
  }
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(actual).digest();
  return timingSafeEqual(a, b);
}

function readSingleHeader(req, name) {
  const value = req?.headers?.[name];
  if (Array.isArray(value)) return value[0];
  return typeof value === "string" ? value : "";
}

function normalizeHost(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function assertSameOriginRequest(req, env = process.env) {
  const method = String(req?.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

  const secFetchSite = readSingleHeader(req, "sec-fetch-site").trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    throw new ApiError(403, "Cross-site requests are not allowed.", "FORBIDDEN_ORIGIN");
  }

  const origin = readSingleHeader(req, "origin").trim();
  if (!origin) return;

  let originHost;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Invalid scheme");
    }
    originHost = normalizeHost(parsed.host);
  } catch {
    throw new ApiError(403, "Invalid request origin.", "FORBIDDEN_ORIGIN");
  }

  const requestHost = normalizeHost(
    readSingleHeader(req, "x-forwarded-host") || readSingleHeader(req, "host"),
  );
  const allowedExtra = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => normalizeHost(item))
    .filter(Boolean);

  if (requestHost && originHost === requestHost) return;
  if (allowedExtra.includes(originHost)) return;

  throw new ApiError(403, "Cross-origin requests are not allowed.", "FORBIDDEN_ORIGIN");
}

export function assertSameOriginWebSocket(req, env = process.env) {
  const origin = readSingleHeader(req, "origin").trim();
  if (!origin) {
    throw new ApiError(403, "A same-origin WebSocket connection is required.", "FORBIDDEN_ORIGIN");
  }

  let originHost;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Invalid scheme");
    }
    originHost = normalizeHost(parsed.host);
  } catch {
    throw new ApiError(403, "Invalid WebSocket origin.", "FORBIDDEN_ORIGIN");
  }

  const requestHost = normalizeHost(
    readSingleHeader(req, "x-forwarded-host") || readSingleHeader(req, "host"),
  );
  const allowedExtra = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => normalizeHost(item))
    .filter(Boolean);

  if (requestHost && originHost === requestHost) return;
  if (allowedExtra.includes(originHost)) return;
  throw new ApiError(403, "Cross-origin WebSocket connections are not allowed.", "FORBIDDEN_ORIGIN");
}

function extractValidIp(candidate) {
  if (typeof candidate !== "string") return "";
  const trimmed = candidate.trim();
  if (!trimmed) return "";
  const unbracketed = trimmed.startsWith("[") && trimmed.includes("]")
    ? trimmed.slice(1, trimmed.indexOf("]"))
    : trimmed;
  return isIP(unbracketed) ? unbracketed : "";
}

export function getTrustedClientIp(req) {
  const vercelForwarded = readSingleHeader(req, "x-vercel-forwarded-for");
  if (vercelForwarded) {
    const firstValid = vercelForwarded
      .split(",")
      .map(extractValidIp)
      .find(Boolean);
    if (firstValid) return firstValid;
  }

  const forwardedFor = req?.headers?.["x-forwarded-for"];
  const forwardedValues = Array.isArray(forwardedFor)
    ? forwardedFor
    : typeof forwardedFor === "string"
      ? forwardedFor.split(",")
      : [];
  for (let index = forwardedValues.length - 1; index >= 0; index -= 1) {
    const valid = extractValidIp(forwardedValues[index]);
    if (valid) return valid;
  }

  const realIp = extractValidIp(readSingleHeader(req, "x-real-ip"));
  if (realIp) return realIp;

  return extractValidIp(req?.socket?.remoteAddress || "");
}

export function hashRateLimitKey(rawKey, salt = "") {
  return createHash("sha256").update(`${salt}:${rawKey}`).digest("hex");
}

const limiterCache = new Map();

export async function enforceUpstashRateLimit(
  req,
  {
    env = process.env,
    prefix = "thephotos:api",
    requests = 30,
    window = "1 m",
    keySuffix = "",
    failClosed = true,
  } = {},
) {
  const redisUrl = env.UPSTASH_REDIS_REST_URL;
  const redisToken = env.UPSTASH_REDIS_REST_TOKEN;
  if (!redisUrl || !redisToken) {
    if (failClosed) {
      throw new ApiError(503, "Rate limiting store is not configured.", "SERVICE_UNAVAILABLE");
    }
    return { success: true, remaining: requests, reset: Date.now() + 60_000 };
  }
  const redisConfig = resolveUpstashRedisConfig(env);

  const clientIp = getTrustedClientIp(req);
  if (!clientIp) {
    if (failClosed) {
      throw new ApiError(503, "Client identity could not be verified.", "SERVICE_UNAVAILABLE");
    }
    return { success: true, remaining: requests, reset: Date.now() + 60_000 };
  }

  const cacheKey = `${redisConfig.url}|${redisConfig.token}|${prefix}|${requests}|${window}`;
  let limiter = limiterCache.get(cacheKey);
  if (!limiter) {
    limiter = new Ratelimit({
      redis: new Redis(redisConfig),
      limiter: Ratelimit.slidingWindow(requests, window),
      analytics: false,
      prefix,
    });
    limiterCache.set(cacheKey, limiter);
  }

  const identifier = hashRateLimitKey(`${clientIp}:${keySuffix}`, env.RATE_LIMIT_SALT || prefix);
  try {
    return await limiter.limit(identifier);
  } catch {
    if (failClosed) {
      throw new ApiError(503, "Service temporarily unavailable. Please try again.", "SERVICE_UNAVAILABLE");
    }
    return { success: true, remaining: requests, reset: Date.now() + 60_000 };
  }
}

export async function readJsonBody(req, { maxBytes = 64 * 1024 } = {}) {
  const contentType = readSingleHeader(req, "content-type").split(";")[0].trim().toLowerCase();
  if (contentType && contentType !== "application/json") {
    throw new ApiError(415, "Request Content-Type must be application/json.", "UNSUPPORTED_MEDIA_TYPE");
  }

  const contentLength = Number(readSingleHeader(req, "content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new ApiError(413, "Request payload exceeds the maximum allowed size.", "PAYLOAD_TOO_LARGE");
  }

  if (req?.body && typeof req.body === "object" && !Buffer.isBuffer(req.body) && !(req.body instanceof Uint8Array)) {
    const serialized = JSON.stringify(req.body);
    if (Buffer.byteLength(serialized, "utf8") > maxBytes) {
      throw new ApiError(413, "Request payload exceeds the maximum allowed size.", "PAYLOAD_TOO_LARGE");
    }
    return req.body;
  }

  let rawText = "";
  if (typeof req?.body === "string") {
    if (Buffer.byteLength(req.body, "utf8") > maxBytes) {
      throw new ApiError(413, "Request payload exceeds the maximum allowed size.", "PAYLOAD_TOO_LARGE");
    }
    rawText = req.body;
  } else if (Buffer.isBuffer(req?.body) || req?.body instanceof Uint8Array) {
    if (req.body.length > maxBytes) {
      throw new ApiError(413, "Request payload exceeds the maximum allowed size.", "PAYLOAD_TOO_LARGE");
    }
    rawText = Buffer.from(req.body).toString("utf8");
  } else if (req && typeof req[Symbol.asyncIterator] === "function") {
    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.length;
      if (totalBytes > maxBytes) {
        throw new ApiError(413, "Request payload exceeds the maximum allowed size.", "PAYLOAD_TOO_LARGE");
      }
      chunks.push(buffer);
    }
    rawText = Buffer.concat(chunks, totalBytes).toString("utf8");
  }

  if (!rawText.trim()) return {};
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new ApiError(400, "Request body must be a JSON object.", "INVALID_JSON");
    }
    return parsed;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "Malformed JSON request body.", "INVALID_JSON");
  }
}

export function handleApiError(res, error, contextName = "API") {
  if (error instanceof ApiError) {
    applyApiSecurityHeaders(res);
    if (error.status === 429 && error.reset) {
      res.setHeader(
        "Retry-After",
        String(Math.max(1, Math.ceil((error.reset - Date.now()) / 1000))),
      );
    }
    return sendApiJson(res, error.status, {
      ok: false,
      error: error.message,
      code: error.code,
    });
  }

  console.error(`${contextName} error: ${error?.name || "UnexpectedError"}`);
  return sendApiJson(res, 500, {
    ok: false,
    error: "Internal server error. Please try again later.",
    code: "INTERNAL_ERROR",
  });
}
