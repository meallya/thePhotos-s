import {
  normalizeEmailAddress,
  normalizeWhatsAppNumber,
} from "../lib/deliveryValidation.js";
import {
  ApiError,
  applyApiSecurityHeaders,
  assertSameOriginRequest,
  enforceUpstashRateLimit,
  sendApiJson,
} from "./security.js";

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MIN_PNG_BYTES = 24;

export class DeliveryError extends ApiError {
  constructor(status, message) {
    super(status, message, "DELIVERY_ERROR");
    this.name = "DeliveryError";
  }
}

export function sendJson(res, status, payload) {
  return sendApiJson(res, status, payload);
}

export function rejectPhotoDelivery() {
  throw new DeliveryError(410, "Photo delivery is disabled for this release.");
}

export function assertDeliveryOrigin(req, env = process.env) {
  try {
    assertSameOriginRequest(req, env);
  } catch (error) {
    throw new DeliveryError(error.status || 403, error.message);
  }
}

export function validateWhatsAppRecipient(value) {
  const recipient = normalizeWhatsAppNumber(value);
  if (!recipient) {
    throw new DeliveryError(400, "Enter a valid WhatsApp number with country code.");
  }
  return recipient;
}

export function validateEmailRecipient(value) {
  const recipient = normalizeEmailAddress(value);
  if (!recipient) {
    throw new DeliveryError(400, "Enter a valid email address.");
  }
  return recipient;
}

export async function enforceDeliveryRateLimit(req, env = process.env) {
  try {
    return await enforceUpstashRateLimit(req, {
      env,
      prefix: "thephotos:delivery",
      requests: 5,
      window: "1 m",
      failClosed: true,
    });
  } catch (error) {
    if (error instanceof ApiError) {
      throw new DeliveryError(
        error.status,
        error.status === 503
          ? "Secure photo delivery is not configured yet. Please try again later."
          : error.message,
      );
    }
    throw new DeliveryError(
      503,
      "Secure photo delivery is temporarily unavailable. Please try again later.",
    );
  }
}

export async function readPngBody(req) {
  const contentType = req.headers?.["content-type"];
  if (
    typeof contentType !== "string" ||
    contentType.split(";")[0].trim().toLowerCase() !== "image/png"
  ) {
    throw new DeliveryError(415, "The exported image must be a PNG.");
  }

  const contentLength = Number(req.headers?.["content-length"]);
  if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
    throw new DeliveryError(
      413,
      "This PNG is too large to send directly. Download it instead.",
    );
  }

  let image;
  if (Buffer.isBuffer(req.body)) {
    image = req.body;
  } else if (req.body instanceof Uint8Array) {
    image = Buffer.from(req.body);
  } else if (typeof req[Symbol.asyncIterator] === "function") {
    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.length;
      if (totalBytes > MAX_IMAGE_BYTES) {
        throw new DeliveryError(
          413,
          "This PNG is too large to send directly. Download it instead.",
        );
      }
      chunks.push(buffer);
    }
    image = Buffer.concat(chunks, totalBytes);
  } else {
    throw new DeliveryError(400, "The exported PNG could not be read.");
  }

  if (image.length > MAX_IMAGE_BYTES) {
    throw new DeliveryError(
      413,
      "This PNG is too large to send directly. Download it instead.",
    );
  }
  if (
    image.length < MIN_PNG_BYTES ||
    !image.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) ||
    image.subarray(12, 16).toString("ascii") !== "IHDR"
  ) {
    throw new DeliveryError(400, "The uploaded file is not a valid PNG.");
  }

  return image;
}

export function getRecipientHeader(req) {
  const recipient = req.headers?.["x-photo-recipient"];
  if (Array.isArray(recipient)) {
    throw new DeliveryError(400, "Enter a valid recipient.");
  }
  return recipient;
}

export function handleDeliveryError(res, error, providerName) {
  applyApiSecurityHeaders(res);
  if (error instanceof ApiError) {
    if (error.status === 429 && error.reset) {
      res.setHeader(
        "Retry-After",
        String(Math.max(1, Math.ceil((error.reset - Date.now()) / 1000))),
      );
    }
    return sendJson(res, error.status, { ok: false, error: error.message });
  }

  console.error(`${providerName} photo delivery failed.`);
  return sendJson(res, 502, {
    ok: false,
    error: `${providerName} could not confirm delivery. Please try again or download the photo.`,
  });
}
