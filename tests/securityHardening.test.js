import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createEmailHandler } from "../api/email.js";
import { createWhatsAppHandler } from "../api/whatsapp.js";
import {
  DeliveryError,
  readPngBody,
} from "../src/server/delivery.js";
import {
  ApiError,
  assertSameOriginRequest,
  assertSameOriginWebSocket,
  enforceUpstashRateLimit,
  getTrustedClientIp,
  readJsonBody,
  timingSafeTokenEqual,
} from "../src/server/security.js";
import { normalizeEmailAddress } from "../src/lib/deliveryValidation.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function createMockResponse() {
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

test("vercel.json enforces CSP, HSTS, X-Frame-Options, Permissions-Policy, and API no-store", () => {
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
  assert.ok(Array.isArray(vercelConfig.headers) && vercelConfig.headers.length >= 2);
  const globalHeaders = Object.fromEntries(vercelConfig.headers[0].headers.map((h) => [h.key, h.value]));
  assert.match(globalHeaders["Content-Security-Policy"], /default-src 'self'/);
  assert.match(globalHeaders["Content-Security-Policy"], /object-src 'none'/);
  assert.match(globalHeaders["Content-Security-Policy"], /frame-ancestors 'none'/);
  assert.doesNotMatch(globalHeaders["Content-Security-Policy"], /unsafe-eval|unsafe-inline/);
  assert.match(globalHeaders["Strict-Transport-Security"], /max-age=63072000/);
  assert.equal(globalHeaders["X-Content-Type-Options"], "nosniff");
  assert.equal(globalHeaders["X-Frame-Options"], "DENY");
  assert.match(globalHeaders["Permissions-Policy"], /camera=\(self\)/);
  assert.match(globalHeaders["Permissions-Policy"], /microphone=\(self\)/);
  assert.match(globalHeaders["Content-Security-Policy"], /connect-src[^;]*wss:\/\/thephotos\.vercel\.app/);

  const apiHeaders = Object.fromEntries(vercelConfig.headers[1].headers.map((h) => [h.key, h.value]));
  assert.match(apiHeaders["Cache-Control"], /no-store/);
});

test("Upstash example environment contains names only, without credentials or frontend prefixes", () => {
  const example = fs.readFileSync(path.join(root, ".env.example"), "utf8");
  assert.match(example, /^UPSTASH_REDIS_REST_URL=$/m);
  assert.match(example, /^UPSTASH_REDIS_REST_TOKEN=$/m);
  assert.doesNotMatch(example, /^VITE_UPSTASH_REDIS_/m);
});

test("rate limiting rejects insecure Upstash endpoints before making Redis requests", async () => {
  await assert.rejects(
    enforceUpstashRateLimit({
      headers: { "x-vercel-forwarded-for": "203.0.113.12" },
    }, {
      env: {
        UPSTASH_REDIS_REST_URL: "http://redis.example",
        UPSTASH_REDIS_REST_TOKEN: "server-only-token",
      },
    }),
    (error) => error instanceof ApiError && error.code === "STORAGE_CONFIGURATION_INVALID",
  );
});

test("email validation rejects header injection, delimiters, and consecutive dots", () => {
  assert.equal(normalizeEmailAddress("user@example.com"), "user@example.com");
  assert.equal(normalizeEmailAddress("a@b.com,evil@attacker.com"), "");
  assert.equal(normalizeEmailAddress("a<script>@example.com"), "");
  assert.equal(normalizeEmailAddress("user..name@example.com"), "");
  assert.equal(normalizeEmailAddress("user@example.com\u0000"), "");
});

test("PNG validation rejects truncated or fake PNG payloads lacking IHDR", async () => {
  const fakeShortPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const fakeNoIhdr = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    Buffer.from("0000XXXXYYYYZZZZ", "ascii"),
  ]);
  const validMinimalPng = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    Buffer.from([0, 0, 0, 13]),
    Buffer.from("IHDR", "ascii"),
    Buffer.alloc(17),
  ]);

  await assert.rejects(
    readPngBody({ headers: { "content-type": "image/png" }, body: fakeShortPng }),
    (err) => err instanceof DeliveryError && err.status === 400,
  );
  await assert.rejects(
    readPngBody({ headers: { "content-type": "image/png" }, body: fakeNoIhdr }),
    (err) => err instanceof DeliveryError && err.status === 400,
  );
  const parsed = await readPngBody({ headers: { "content-type": "image/png" }, body: validMinimalPng });
  assert.equal(parsed.length, validMinimalPng.length);
});

test("API security helpers reject cross-origin CSRF, spoofed IPs, and oversized JSON", async () => {
  assert.throws(
    () => assertSameOriginRequest({
      method: "POST",
      headers: { host: "mephoto.vercel.app", origin: "https://evil.example" },
    }),
    (err) => err instanceof ApiError && err.status === 403,
  );
  assert.throws(
    () => assertSameOriginRequest({
      method: "POST",
      headers: { host: "mephoto.vercel.app", "sec-fetch-site": "cross-site" },
    }),
    (err) => err instanceof ApiError && err.status === 403,
  );
  assert.doesNotThrow(() => assertSameOriginRequest({
    method: "POST",
    headers: { host: "mephoto.vercel.app", origin: "https://mephoto.vercel.app", "sec-fetch-site": "same-origin" },
  }));
  assert.doesNotThrow(() => assertSameOriginWebSocket({
    headers: { host: "mephoto.vercel.app", origin: "https://mephoto.vercel.app" },
  }));
  assert.throws(
    () => assertSameOriginWebSocket({
      headers: { host: "mephoto.vercel.app", origin: "https://attacker.example" },
    }),
    (err) => err instanceof ApiError && err.status === 403,
  );
  assert.throws(
    () => assertSameOriginWebSocket({ headers: { host: "mephoto.vercel.app" } }),
    (err) => err instanceof ApiError && err.status === 403,
  );

  assert.equal(getTrustedClientIp({
    headers: {
      "x-vercel-forwarded-for": "203.0.113.9",
      "x-forwarded-for": "198.51.100.1",
    },
  }), "203.0.113.9");
  assert.equal(getTrustedClientIp({
    headers: { "x-forwarded-for": "not-an-ip, 198.51.100.42" },
  }), "198.51.100.42");
  assert.equal(getTrustedClientIp({
    headers: { "x-forwarded-for": "malicious-string" },
  }), "");

  assert.equal(timingSafeTokenEqual("secret-token-123", "secret-token-123"), true);
  assert.equal(timingSafeTokenEqual("secret-token-123", "secret-token-124"), false);

  await assert.rejects(
    readJsonBody({
      headers: { "content-type": "application/json", "content-length": "100000" },
      body: "{}",
    }, { maxBytes: 1024 }),
    (err) => err instanceof ApiError && err.status === 413,
  );
});

test("delivery endpoints apply security headers and block cross-origin POST requests", async () => {
  const emailHandler = createEmailHandler();
  const whatsappHandler = createWhatsAppHandler();
  const res1 = createMockResponse();
  await emailHandler({
    method: "POST",
    headers: { host: "mephoto.vercel.app", origin: "https://attacker.test" },
  }, res1);
  assert.equal(res1.statusCode, 403);
  assert.equal(res1.headers["x-content-type-options"], "nosniff");
  assert.match(res1.headers["cache-control"], /no-store/);

  const res2 = createMockResponse();
  await whatsappHandler({
    method: "POST",
    headers: { host: "mephoto.vercel.app", "sec-fetch-site": "cross-site" },
  }, res2);
  assert.equal(res2.statusCode, 403);
});
