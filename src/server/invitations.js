import { createHmac, createSign, randomBytes } from "node:crypto";
import { ApiError, timingSafeTokenEqual } from "./security.js";

const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const OAUTH_URL = "https://oauth2.googleapis.com/token";
const SHEETS_API_URL = "https://sheets.googleapis.com/v4/spreadsheets";
const INVITATIONS_RANGE = "'Invitations'!A:E";
const INVITATION_CODE_RE = /^[0-9A-F]{16}$/;

let cachedAccessToken = "";
let cachedAccessTokenExpiry = 0;
let cachedServiceEmail = "";
let cachedPrivateKey = "";

function logSheetsError(stage, details = {}) {
  const safeDetails = { stage, ...details };
  if (safeDetails.responseBody) {
    const { error, ...rest } = safeDetails.responseBody;
    safeDetails.responseBody = { error: error ? { code: error.code, message: error.message, status: error.status } : undefined, ...rest };
  }
  console.error("Google Sheets invitation error:", safeDetails);
}

export function resolveInvitationConfig(env = process.env) {
  const serviceEmail = String(env.GOOGLE_SERVICE_ACCOUNT_EMAIL || "").trim();
  const privateKey = String(env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || "")
    .replace(/\\n/g, "\n")
    .trim();
  const spreadsheetId = String(env.GOOGLE_SHEETS_SPREADSHEET_ID || "").trim();
  const hmacSecret = String(env.TOGETHER_INVITATION_HMAC_SECRET || "").trim();

  const checks = {
    serviceEmail: !!serviceEmail && serviceEmail.includes("@"),
    privateKey: privateKey.includes("PRIVATE KEY"),
    spreadsheetId: !!spreadsheetId,
    hmacSecret: hmacSecret.length >= 32,
  };

  if (!Object.values(checks).every(Boolean)) {
    console.error("Together invitation config validation failed:", {
      serviceEmail: checks.serviceEmail ? "valid" : "missing_or_invalid",
      privateKey: checks.privateKey ? "valid" : "missing_or_invalid",
      spreadsheetId: checks.spreadsheetId ? "valid" : "missing_or_invalid",
      hmacSecret: checks.hmacSecret ? "valid" : "too_short_min_32_chars",
    });
    throw new ApiError(
      503,
      "Together invitations are not configured yet. Please try again later.",
      "INVITATION_CONFIGURATION_UNAVAILABLE",
    );
  }

  return { serviceEmail, privateKey, spreadsheetId, hmacSecret };
}

export function normalizeInvitationCode(value) {
  if (typeof value !== "string") {
    throw new ApiError(400, "Enter a valid invitation code.", "INVALID_INVITATION_CODE");
  }
  const code = value.replace(/[\s-]/g, "").toUpperCase();
  if (!INVITATION_CODE_RE.test(code)) {
    throw new ApiError(400, "Enter a valid 16-character invitation code.", "INVALID_INVITATION_CODE");
  }
  return code;
}

export function generateInvitationCode() {
  return randomBytes(8).toString("hex").toUpperCase();
}

export function hashInvitationCode(code, secret) {
  return createHmac("sha256", secret).update(normalizeInvitationCode(code)).digest("hex");
}

function base64Url(value) {
  return Buffer.from(value).toString("base64url");
}

async function getAccessToken(config, now = Date.now()) {
  if (
    cachedAccessToken &&
    cachedAccessTokenExpiry > now + 60_000 &&
    cachedServiceEmail === config.serviceEmail &&
    cachedPrivateKey === config.privateKey
  ) {
    return cachedAccessToken;
  }

  const issuedAt = Math.floor(now / 1000);
  const unsignedToken = [
    base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" })),
    base64Url(JSON.stringify({
      iss: config.serviceEmail,
      scope: SHEETS_SCOPE,
      aud: OAUTH_URL,
      iat: issuedAt,
      exp: issuedAt + 3600,
    })),
  ].join(".");
  const signer = createSign("RSA-SHA256");
  signer.update(unsignedToken);
  signer.end();
  const assertion = `${unsignedToken}.${signer.sign(config.privateKey).toString("base64url")}`;

  let response;
  try {
    response = await fetch(OAUTH_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    logSheetsError("oauth_token_request", { errorCode: error?.code, errorMessage: error?.message });
    throw new ApiError(503, "Invitation verification is temporarily unavailable.", "INVITATION_PROVIDER_UNAVAILABLE");
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    logSheetsError("oauth_token_response", { httpStatus: response.status, responseBody: errorBody });
    throw new ApiError(503, "Invitation verification is temporarily unavailable.", "INVITATION_PROVIDER_UNAVAILABLE");
  }
  const payload = await response.json().catch(() => null);
  if (
    typeof payload?.access_token !== "string" ||
    !Number.isFinite(Number(payload.expires_in))
  ) {
    logSheetsError("oauth_token_payload", { hasAccessToken: !!payload?.access_token, hasExpiresIn: !!payload?.expires_in });
    throw new ApiError(503, "Invitation verification is temporarily unavailable.", "INVITATION_PROVIDER_UNAVAILABLE");
  }

  cachedAccessToken = payload.access_token;
  cachedAccessTokenExpiry = now + Number(payload.expires_in) * 1000;
  cachedServiceEmail = config.serviceEmail;
  cachedPrivateKey = config.privateKey;
  return cachedAccessToken;
}

async function sheetsRequest(config, path, options = {}) {
  const accessToken = await getAccessToken(config);
  let response;
  try {
    response = await fetch(`${SHEETS_API_URL}/${encodeURIComponent(config.spreadsheetId)}${path}`, {
      ...options,
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        ...options.headers,
      },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    logSheetsError("sheets_request", { errorCode: error?.code, errorMessage: error?.message, path });
    throw new ApiError(503, "Invitation verification is temporarily unavailable.", "INVITATION_PROVIDER_UNAVAILABLE");
  }
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    logSheetsError("sheets_response", { httpStatus: response.status, responseBody: errorBody, path });
    throw new ApiError(503, "Invitation verification is temporarily unavailable.", "INVITATION_PROVIDER_UNAVAILABLE");
  }
  return response.json();
}

export class GoogleSheetsInvitationRegistry {
  constructor(config) {
    this.config = config;
  }

  async register({ invitationHash, roomId, createdAt, expiresAt }) {
    const range = encodeURIComponent(INVITATIONS_RANGE);
    await sheetsRequest(this.config, `/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: "POST",
      body: JSON.stringify({
        majorDimension: "ROWS",
        values: [[
          invitationHash,
          roomId,
          "active",
          new Date(createdAt).toISOString(),
          new Date(expiresAt).toISOString(),
        ]],
      }),
    });
  }

  async findByHash(invitationHash) {
    const range = encodeURIComponent(INVITATIONS_RANGE);
    const payload = await sheetsRequest(this.config, `/values/${range}`);
    const rows = Array.isArray(payload?.values) ? payload.values : [];
    for (let index = 1; index < rows.length; index += 1) {
      const row = rows[index];
      if (
        Array.isArray(row) &&
        typeof row[0] === "string" &&
        timingSafeTokenEqual(row[0], invitationHash)
      ) {
        return {
          invitationHash: row[0],
          roomId: typeof row[1] === "string" ? row[1] : "",
          status: typeof row[2] === "string" ? row[2] : "",
          createdAt: typeof row[3] === "string" ? row[3] : "",
          expiresAt: typeof row[4] === "string" ? row[4] : "",
          rowNumber: index + 1,
        };
      }
    }
    return null;
  }

  async updateStatus(invitationHash, status) {
    const invitation = await this.findByHash(invitationHash);
    if (!invitation) {
      throw new ApiError(503, "Invitation status could not be synchronized.", "INVITATION_SYNC_PENDING");
    }
    const range = encodeURIComponent(`'Invitations'!C${invitation.rowNumber}`);
    await sheetsRequest(this.config, `/values/${range}?valueInputOption=RAW`, {
      method: "PUT",
      body: JSON.stringify({
        majorDimension: "ROWS",
        values: [[status]],
      }),
    });
  }
}

export function resolveInvitationRegistry(env = process.env) {
  return new GoogleSheetsInvitationRegistry(resolveInvitationConfig(env));
}

export class MemoryInvitationRegistry {
  constructor() {
    this.invitations = new Map();
  }

  async register(invitation) {
    this.invitations.set(invitation.invitationHash, {
      ...invitation,
      createdAt: new Date(invitation.createdAt).toISOString(),
      expiresAt: new Date(invitation.expiresAt).toISOString(),
      status: "active",
    });
  }

  async findByHash(invitationHash) {
    return this.invitations.get(invitationHash) || null;
  }

  async updateStatus(invitationHash, status) {
    const invitation = this.invitations.get(invitationHash);
    if (!invitation) {
      throw new ApiError(404, "Invitation was not found.", "INVITATION_NOT_FOUND");
    }
    invitation.status = status;
  }
}

